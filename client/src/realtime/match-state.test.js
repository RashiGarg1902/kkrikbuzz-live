import test from 'node:test'
import assert from 'node:assert/strict'

import {
  applyChatFrame,
  applyCommentaryFrame,
  applyCurrentScoreSnapshot,
  applyDeliveryFrame,
  applySnapshotFrame,
  applySnapshotForReplay,
  applySubscribedFrame,
  initialMatchState,
} from './match-state.js'

function delivery(eventId, ballSeq, runs) {
  return {
    protocolVersion: 1,
    type: 'delivery',
    eventId,
    matchId: 'demo',
    ballSeq,
    score: {
      runs,
      wickets: 0,
      legalBalls: ballSeq,
      target: null,
      status: 'LIVE',
    },
    delivery: {
      overNumber: 1,
      attemptNumber: ballSeq,
      strikerId: 'batter-1',
      nonStrikerId: 'batter-2',
      bowlerId: 'bowler-1',
      batterRuns: runs,
      extras: [],
      totalRuns: runs,
      isLegal: true,
    },
  }
}

function chat(eventId, chatSeq) {
  return {
    protocolVersion: 1,
    type: 'chat_message',
    eventId,
    matchId: 'demo',
    chatSeq,
    message: {
      userId: 'user-1',
      content: `message-${chatSeq}`,
    },
  }
}

function commentary(eventId, deliverySeq) {
  return {
    protocolVersion: 1,
    type: 'commentary',
    eventId,
    matchId: 'demo',
    deliverySeq,
    deliveryId: `delivery-${deliverySeq}`,
    content: `commentary-${deliverySeq}`,
  }
}

test('delivery state applies a committed frame once', () => {
  const first = applyDeliveryFrame(
    initialMatchState,
    delivery('event-1', 1, 4),
  )
  const duplicate = applyDeliveryFrame(first, delivery('event-1', 1, 4))
  const stale = applyDeliveryFrame(first, delivery('event-2', 1, 6))

  assert.equal(first.score.runs, 4)
  assert.equal(first.feed.length, 1)
  assert.equal(duplicate, first)
  assert.equal(stale, first)
})

test('a reused event ID at a new sequence requires recovery', () => {
  const first = applyDeliveryFrame(initialMatchState, delivery('event-1', 1, 4))
  const next = applyDeliveryFrame(first, delivery('event-1', 2, 6))
  assert.equal(next.resyncRequired, true)
  assert.equal(next.lastBallSeq, 1)
  assert.equal(next.score.runs, 4)
})

test('delivery state requests recovery for unidentifiable malformed frames', () => {
  const result = applyDeliveryFrame(initialMatchState, {
    protocolVersion: 99,
    type: 'delivery',
  })
  assert.equal(result.resyncRequired, true)
  assert.equal(result.lastBallSeq, 0)
})

test('delivery state detects a gap without advancing its cursor', () => {
  const state = {
    ...initialMatchState,
    matchId: 'demo',
    lastBallSeq: 20,
  }
  const gap = applyDeliveryFrame(state, delivery('event-23', 23, 6))

  assert.equal(gap.lastBallSeq, 20)
  assert.equal(gap.score, null)
  assert.equal(gap.resyncRequired, true)
  assert.deepEqual(gap.ballGap, {
    stream: 'ball',
    expected: 21,
    received: 23,
  })

  const blocked = applyDeliveryFrame(
    gap,
    delivery('event-22', 22, 4),
  )
  assert.equal(blocked, gap)

  const recovered = applyDeliveryFrame(
    gap,
    delivery('event-21', 21, 2),
  )
  assert.equal(recovered.lastBallSeq, 21)
  assert.equal(recovered.ballGap, null)
  assert.equal(recovered.resyncRequired, false)

  const later = applyDeliveryFrame(
    recovered,
    delivery('event-22', 22, 4),
  )
  assert.equal(later.lastBallSeq, 22)
  assert.equal(later.score.runs, 4)
})

test('chat and ball cursors are independent', () => {
  const subscribed = applySubscribedFrame({
    ...initialMatchState,
    lastBallSeq: 40,
    lastChatSeq: 8,
  }, {
    protocolVersion: 1,
    type: 'subscribed',
    matchId: 'demo',
    currentBallSeq: 40,
    currentChatSeq: 8,
  })
  const chatApplied = applyChatFrame(subscribed, chat('chat-9', 9))
  const deliveryApplied = applyDeliveryFrame(
    chatApplied,
    delivery('event-41', 41, 1),
  )

  assert.equal(chatApplied.lastChatSeq, 9)
  assert.equal(chatApplied.lastBallSeq, 40)
  assert.equal(deliveryApplied.lastBallSeq, 41)
  assert.equal(deliveryApplied.lastChatSeq, 9)
})

test('subscription retains applied cursors so replayed ball and chat frames are accepted once', () => {
  const subscribed = applySubscribedFrame({
    ...initialMatchState,
    lastBallSeq: 2,
    lastChatSeq: 4,
  }, {
    protocolVersion: 1,
    type: 'subscribed',
    matchId: 'demo',
    currentBallSeq: 4,
    currentChatSeq: 5,
  })
  const first = applyDeliveryFrame(subscribed, delivery('event-3', 3, 3))
  const second = applyDeliveryFrame(first, delivery('event-4', 4, 4))
  const replayed = applyChatFrame(second, chat('chat-5', 5))
  const duplicate = applyChatFrame(replayed, chat('chat-5', 5))

  assert.equal(replayed.score.runs, 4)
  assert.deepEqual(replayed.feed.map((frame) => frame.ballSeq), [4, 3])
  assert.equal(replayed.lastChatSeq, 5)
  assert.equal(duplicate, replayed)
})

test('malformed payload and reducer failure do not advance cursors', () => {
  const state = {
    ...initialMatchState,
    matchId: 'demo',
    lastBallSeq: 10,
  }
  const malformed = {
    ...delivery('event-11', 11, 4),
    score: { runs: 4 },
  }

  const result = applyDeliveryFrame(state, malformed)
  assert.equal(result.resyncRequired, true)
  assert.equal(result.lastBallSeq, 10)
  assert.equal(state.lastBallSeq, 10)
})

test('malformed chat frames require recovery without advancing the chat cursor', () => {
  const state = { ...initialMatchState, matchId: 'demo', lastChatSeq: 4 }
  const result = applyChatFrame(state, { ...chat('chat-5', 5), message: null })
  assert.equal(result.resyncRequired, true)
  assert.equal(result.lastChatSeq, 4)
  assert.equal(result.lastBallSeq, state.lastBallSeq)
})

test('subscription acknowledgement cannot switch the current match', () => {
  const state = { ...initialMatchState, matchId: 'demo' }
  assert.equal(applySubscribedFrame(state, {
    protocolVersion: 1,
    type: 'subscribed',
    matchId: 'other',
    currentBallSeq: 0,
    currentChatSeq: 0,
  }), state)
})

test('snapshot recovery replaces cursors and score', () => {
  const state = {
    ...initialMatchState,
    lastBallSeq: 99,
    lastChatSeq: 8,
    resyncRequired: true,
  }
  const recovered = applySnapshotFrame(state, {
    matchId: 'demo',
    currentBallSeq: 105,
    currentChatSeq: 9,
    score: {
      runs: 140,
      wickets: 2,
      legalBalls: 105,
      target: null,
      status: 'LIVE',
    },
  })

  assert.equal(recovered.lastBallSeq, 105)
  assert.equal(recovered.lastChatSeq, 9)
  assert.equal(recovered.score.runs, 140)
  assert.equal(recovered.resyncRequired, false)
})

test('snapshot recovery preserves chat history and cursor for WebSocket replay', () => {
  const existing = chat('chat-8', 8)
  const state = {
    ...initialMatchState,
    matchId: 'demo',
    lastChatSeq: 8,
    chat: [existing],
    appliedEventIds: new Set(['chat-8']),
    appliedChatEventIds: new Set(['chat-8']),
  }
  const recovered = applySnapshotForReplay(state, {
    matchId: 'demo',
    currentBallSeq: 105,
    currentChatSeq: 10,
    score: {
      runs: 140,
      wickets: 2,
      legalBalls: 105,
      target: null,
      status: 'LIVE',
    },
  })

  assert.equal(recovered.lastChatSeq, 8)
  assert.deepEqual(recovered.chat, [existing])
  const replayed = applyChatFrame(recovered, chat('chat-9', 9))
  assert.equal(replayed.lastChatSeq, 9)
  assert.equal(replayed.chat.length, 2)
})

test('snapshot recovery resets a chat cursor that is ahead of the server', () => {
  const state = {
    ...initialMatchState,
    matchId: 'demo',
    lastChatSeq: 12,
    chat: [chat('chat-12', 12)],
  }
  const recovered = applySnapshotForReplay(state, {
    matchId: 'demo',
    currentBallSeq: 105,
    currentChatSeq: 10,
    score: {
      runs: 140,
      wickets: 2,
      legalBalls: 105,
      target: null,
      status: 'LIVE',
    },
  })

  assert.equal(recovered.lastChatSeq, 10)
  assert.deepEqual(recovered.chat, [])
})

test('a fresh snapshot leaves chat replay starting at sequence zero', () => {
  const initialized = applySnapshotForReplay(initialMatchState, {
    matchId: 'demo',
    currentBallSeq: 105,
    currentChatSeq: 50,
    score: {
      runs: 140,
      wickets: 2,
      legalBalls: 105,
      target: null,
      status: 'LIVE',
    },
  })

  assert.equal(initialized.lastChatSeq, 0)
  const firstMessage = applyChatFrame(initialized, chat('chat-1', 1))
  assert.equal(firstMessage.lastChatSeq, 1)
})

test('snapshot recovery rejects malformed score payload', () => {
  const state = {
    ...initialMatchState,
    lastBallSeq: 99,
  }
  assert.equal(
    applySnapshotFrame(state, {
      matchId: 'demo',
      currentBallSeq: 105,
      currentChatSeq: 9,
      currentCommentarySeq: 121,
      score: { runs: 140 },
    }),
    state,
  )
})

test('refreshing a current snapshot updates the score without advancing stream cursors', () => {
  const state = {
    ...initialMatchState,
    matchId: 'demo',
    lastBallSeq: 10,
    lastChatSeq: 3,
    chat: [chat('chat-3', 3)],
  }
  const snapshot = {
    matchId: 'demo',
    currentBallSeq: 10,
    currentChatSeq: 8,
    score: { runs: 40, wickets: 2, legalBalls: 0, target: null, status: 'LIVE' },
  }
  const updated = applyCurrentScoreSnapshot(state, snapshot)
  assert.equal(updated.score.runs, 40)
  assert.equal(updated.lastChatSeq, 3)
  assert.equal(updated.chat.length, 1)
  assert.equal(applyCurrentScoreSnapshot(state, { ...snapshot, currentBallSeq: 11 }), state)
})

test('commentary applies once and advances only its delivery cursor', () => {
  const state = {
    ...initialMatchState,
    matchId: 'demo',
    lastBallSeq: 121,
    lastCommentarySeq: 120,
  }
  const first = applyCommentaryFrame(
    state,
    commentary('commentary-121', 121),
  )
  const duplicate = applyCommentaryFrame(
    first,
    commentary('commentary-121', 121),
  )

  assert.equal(first.commentary.length, 1)
  assert.equal(first.lastCommentarySeq, 121)
  assert.equal(first.lastBallSeq, 121)
  assert.equal(duplicate, first)
})

test('late commentary for an earlier delivery is retained without moving its cursor backwards', () => {
  const first = applyCommentaryFrame(initialMatchState, commentary('later', 10))
  const late = applyCommentaryFrame(first, commentary('late', 8))
  assert.deepEqual(late.commentary.map((item) => item.deliverySeq), [8, 10])
  assert.equal(late.lastCommentarySeq, 10)
  assert.equal(applyCommentaryFrame(late, commentary('late', 8)), late)
})

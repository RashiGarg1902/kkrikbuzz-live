export const SCORE_SEMANTICS = 'snapshot'

export const initialMatchState = {
  matchId: null,
  score: null,
  feed: [],
  chat: [],
  commentary: [],
  lastBallSeq: 0,
  lastChatSeq: 0,
  lastCommentarySeq: 0,
  appliedEventIds: new Set(),
  appliedBallEventIds: new Set(),
  appliedChatEventIds: new Set(),
  appliedCommentaryEventIds: new Set(),
  ballGap: null,
  chatGap: null,
  gap: null,
  resyncRequired: false,
  scoreSemantics: SCORE_SEMANTICS,
}

export function createInitialMatchState({
  lastBallSeq = 0,
  lastChatSeq = 0,
  lastCommentarySeq = 0,
} = {}) {
  return {
    ...initialMatchState,
    feed: [],
    chat: [],
    commentary: [],
    lastBallSeq,
    lastChatSeq,
    lastCommentarySeq,
    appliedEventIds: new Set(),
    appliedBallEventIds: new Set(),
    appliedChatEventIds: new Set(),
    appliedCommentaryEventIds: new Set(),
  }
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isNonNegativeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0
}

function isValidProtocolFrame(frame, type) {
  return (
    isObject(frame) &&
    frame.protocolVersion === 1 &&
    frame.type === type &&
    isNonEmptyString(frame.eventId)
  )
}

function isValidScore(score) {
  return (
    isObject(score) &&
    isNonNegativeInteger(score.runs) &&
    isNonNegativeInteger(score.wickets) &&
    isNonNegativeInteger(score.legalBalls) &&
    (score.target === null || isNonNegativeInteger(score.target)) &&
    isNonEmptyString(score.status)
  )
}

function isValidDelivery(delivery) {
  return (
    isObject(delivery) &&
    isNonNegativeInteger(delivery.overNumber) &&
    isNonNegativeInteger(delivery.attemptNumber) &&
    isNonEmptyString(delivery.strikerId) &&
    isNonEmptyString(delivery.nonStrikerId) &&
    isNonEmptyString(delivery.bowlerId) &&
    isNonNegativeInteger(delivery.batterRuns) &&
    Array.isArray(delivery.extras) &&
    isNonNegativeInteger(delivery.totalRuns) &&
    typeof delivery.isLegal === 'boolean'
  )
}

function isValidDeliveryFrame(frame) {
  return (
    isValidProtocolFrame(frame, 'delivery') &&
    isNonEmptyString(frame.matchId) &&
    isNonNegativeInteger(frame.ballSeq) &&
    frame.ballSeq > 0 &&
    isValidScore(frame.score) &&
    isValidDelivery(frame.delivery)
  )
}

function isValidChatFrame(frame) {
  return (
    (frame?.type === 'chat' || frame?.type === 'chat_message') &&
    frame?.protocolVersion === 1 &&
    isNonEmptyString(frame.matchId) &&
    isNonNegativeInteger(frame.chatSeq) &&
    frame.chatSeq > 0 &&
    isObject(frame.message) &&
    isNonEmptyString(frame.message.userId) &&
    isNonEmptyString(frame.message.content)
  )
}

function isValidCommentaryFrame(frame) {
  return (
    isValidProtocolFrame(frame, 'commentary') &&
    isNonEmptyString(frame.matchId) &&
    isNonNegativeInteger(frame.deliverySeq) &&
    frame.deliverySeq > 0 &&
    isNonEmptyString(frame.deliveryId) &&
    isNonEmptyString(frame.content)
  )
}

function isValidSubscribedFrame(frame) {
  return (
    isObject(frame) &&
    frame.protocolVersion === 1 &&
    frame.type === 'subscribed' &&
    isNonEmptyString(frame.matchId) &&
    isNonNegativeInteger(frame.currentBallSeq) &&
    isNonNegativeInteger(frame.currentChatSeq) &&
    (frame.currentCommentarySeq === undefined ||
      isNonNegativeInteger(frame.currentCommentarySeq))
  )
}

function createGap(stream, expected, received) {
  return { stream, expected, received }
}

function combineSets(state, stream, eventId) {
  const appliedEventIds = new Set(state.appliedEventIds ?? [])
  const streamEventIds = new Set(state[stream] ?? [])
  appliedEventIds.add(eventId)
  streamEventIds.add(eventId)
  return { appliedEventIds, streamEventIds }
}

function clearGap(state, stream) {
  const otherGap =
    (stream === 'ballGap' ? state.chatGap : state.ballGap) ?? null
  return {
    [stream]: null,
    gap: otherGap,
    resyncRequired: otherGap !== null,
  }
}

export function applySubscribedFrame(state, frame) {
  if (
    !isValidSubscribedFrame(frame) ||
    (state.matchId !== null && frame.matchId !== state.matchId)
  ) return state

  return {
    ...state,
    matchId: frame.matchId,
  }
}

export function applySnapshotFrame(state, snapshot, { preserveChat = false } = {}) {
  if (
    !isObject(snapshot) ||
    !isNonEmptyString(snapshot.matchId) ||
    !isNonNegativeInteger(snapshot.currentBallSeq) ||
    !isNonNegativeInteger(snapshot.currentChatSeq) ||
    (snapshot.currentCommentarySeq !== undefined &&
      !isNonNegativeInteger(snapshot.currentCommentarySeq)) ||
    (snapshot.score !== null && !isValidScore(snapshot.score))
  ) {
    return state
  }

  const keepChat =
    preserveChat &&
    state.matchId === snapshot.matchId &&
    state.lastChatSeq <= snapshot.currentChatSeq

  return {
    ...state,
    matchId: snapshot.matchId,
    score: snapshot.score,
    feed: [],
    chat: keepChat ? state.chat : [],
    commentary: [],
    appliedEventIds: keepChat
      ? new Set(state.appliedEventIds ?? [])
      : new Set(),
    appliedBallEventIds: new Set(),
    appliedChatEventIds: keepChat
      ? new Set(state.appliedChatEventIds ?? [])
      : new Set(),
    appliedCommentaryEventIds: new Set(),
    lastBallSeq: snapshot.currentBallSeq,
    lastChatSeq: keepChat ? state.lastChatSeq : snapshot.currentChatSeq,
    lastCommentarySeq:
      snapshot.currentCommentarySeq ?? state.lastCommentarySeq,
    ballGap: null,
    chatGap: null,
    gap: null,
    resyncRequired: false,
  }
}

export function applySnapshotForReplay(state, snapshot) {
  if (!isObject(snapshot)) return state
  const isSameMatch = state.matchId === snapshot.matchId
  if (
    isSameMatch &&
    isNonNegativeInteger(state.lastChatSeq) &&
    isNonNegativeInteger(snapshot.currentChatSeq) &&
    state.lastChatSeq <= snapshot.currentChatSeq
  ) {
    return applySnapshotFrame(state, {
      ...snapshot,
      currentChatSeq: state.lastChatSeq,
    }, { preserveChat: true })
  }
  return applySnapshotFrame(state, {
    ...snapshot,
    currentChatSeq: isSameMatch ? snapshot.currentChatSeq : 0,
  })
}

export function applyCurrentScoreSnapshot(state, snapshot) {
  if (
    snapshot?.matchId !== state.matchId ||
    snapshot.currentBallSeq !== state.lastBallSeq
  ) return state
  const validated = applySnapshotFrame(state, snapshot)
  return validated === state ? state : { ...state, score: validated.score }
}

export function applyDeliveryFrame(state, frame) {
  if (state.matchId !== null && isNonEmptyString(frame?.matchId) && frame.matchId !== state.matchId) {
    return state
  }
  if (!isValidDeliveryFrame(frame)) {
    if (isNonNegativeInteger(frame?.ballSeq) && frame.ballSeq <= state.lastBallSeq) return state
    const gap = createGap('ball', state.lastBallSeq + 1, frame.ballSeq)
    return { ...state, ballGap: gap, gap, resyncRequired: true }
  }

  const lastBallSeq = state.lastBallSeq ?? 0
  const appliedEventIds = state.appliedEventIds ?? new Set()
  const appliedBallEventIds = state.appliedBallEventIds ?? new Set()
  if (frame.ballSeq <= lastBallSeq) return state
  if (appliedEventIds.has(frame.eventId) || appliedBallEventIds.has(frame.eventId)) {
    const gap = createGap('ball', lastBallSeq + 1, frame.ballSeq)
    return { ...state, ballGap: gap, gap, resyncRequired: true }
  }

  const expected = lastBallSeq + 1
  const ballGap = state.ballGap ?? null
  if (ballGap !== null) {
    if (frame.ballSeq !== ballGap.expected) return state
  } else if (frame.ballSeq !== expected) {
    const gap = createGap('ball', expected, frame.ballSeq)
    return {
      ...state,
      ballGap: gap,
      gap,
      resyncRequired: true,
    }
  }

  const sets = combineSets(state, 'appliedBallEventIds', frame.eventId)
  const cleared = clearGap(state, 'ballGap')

  return {
    ...state,
    score: frame.score,
    feed: [frame, ...state.feed],
    lastBallSeq: frame.ballSeq,
    appliedEventIds: sets.appliedEventIds,
    appliedBallEventIds: sets.streamEventIds,
    ballGap: cleared.ballGap,
    gap: cleared.gap,
    resyncRequired: cleared.resyncRequired,
  }
}

export function applyChatFrame(state, frame) {
  if (state.matchId !== null && isNonEmptyString(frame?.matchId) && frame.matchId !== state.matchId) {
    return state
  }
  if (!isValidChatFrame(frame)) {
    if (isNonNegativeInteger(frame?.chatSeq) && frame.chatSeq <= state.lastChatSeq) return state
    const gap = createGap('chat', state.lastChatSeq + 1, frame.chatSeq)
    return { ...state, chatGap: gap, gap, resyncRequired: true }
  }

  const lastChatSeq = state.lastChatSeq ?? 0
  const appliedEventIds = state.appliedEventIds ?? new Set()
  const appliedChatEventIds = state.appliedChatEventIds ?? new Set()
  if (frame.chatSeq <= lastChatSeq) return state
  if (appliedEventIds.has(frame.eventId) || appliedChatEventIds.has(frame.eventId)) {
    const gap = createGap('chat', lastChatSeq + 1, frame.chatSeq)
    return { ...state, chatGap: gap, gap, resyncRequired: true }
  }

  const expected = lastChatSeq + 1
  const chatGap = state.chatGap ?? null
  if (chatGap !== null) {
    if (frame.chatSeq !== chatGap.expected) return state
  } else if (frame.chatSeq !== expected) {
    const gap = createGap('chat', expected, frame.chatSeq)
    return {
      ...state,
      chatGap: gap,
      gap,
      resyncRequired: true,
    }
  }

  const sets = combineSets(state, 'appliedChatEventIds', frame.eventId)
  const cleared = clearGap(state, 'chatGap')

  return {
    ...state,
    chat: [frame, ...state.chat],
    lastChatSeq: frame.chatSeq,
    appliedEventIds: sets.appliedEventIds,
    appliedChatEventIds: sets.streamEventIds,
    chatGap: cleared.chatGap,
    gap: cleared.gap,
    resyncRequired: cleared.resyncRequired,
  }
}

export function applyCommentaryFrame(state, frame) {
  if (
    !isValidCommentaryFrame(frame) ||
    (state.matchId !== null && frame.matchId !== state.matchId)
  ) {
    return state
  }

  const lastCommentarySeq = state.lastCommentarySeq ?? 0
  const appliedEventIds = state.appliedEventIds ?? new Set()
  const appliedCommentaryEventIds =
    state.appliedCommentaryEventIds ?? new Set()
  if (
    appliedEventIds.has(frame.eventId) ||
    appliedCommentaryEventIds.has(frame.eventId)
  ) {
    return state
  }

  const sets = combineSets(
    state,
    'appliedCommentaryEventIds',
    frame.eventId,
  )
  return {
    ...state,
    commentary: [frame, ...state.commentary],
    lastCommentarySeq: Math.max(lastCommentarySeq, frame.deliverySeq),
    appliedEventIds: sets.appliedEventIds,
    appliedCommentaryEventIds: sets.streamEventIds,
  }
}

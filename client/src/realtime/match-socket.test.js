import test from 'node:test'
import assert from 'node:assert/strict'

import {
  calculateReconnectDelay,
  createMatchSocket,
} from './match-socket.js'

class FakeWebSocket {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSED = 3
  static instances = []

  constructor(url) {
    this.url = url
    this.readyState = FakeWebSocket.CONNECTING
    this.listeners = new Map()
    this.sent = []
    FakeWebSocket.instances.push(this)
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) ?? []
    listeners.push(listener)
    this.listeners.set(type, listeners)
  }

  emit(type, event = {}) {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event)
    }
  }

  send(frame) {
    this.sent.push(JSON.parse(frame))
  }

  open() {
    this.readyState = FakeWebSocket.OPEN
    this.emit('open')
  }

  close() {
    this.readyState = FakeWebSocket.CLOSED
    this.emit('close')
  }

  unexpectedClose() {
    this.readyState = FakeWebSocket.CLOSED
    this.emit('close')
  }

  message(frame) {
    this.emit('message', { data: JSON.stringify(frame) })
  }

  static reset() {
    FakeWebSocket.instances = []
  }
}

function waitFor(predicate) {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + 500
    const check = () => {
      if (predicate()) {
        resolve()
      } else if (Date.now() >= deadline) {
        reject(new Error('Timed out waiting for socket state.'))
      } else {
        setTimeout(check, 5)
      }
    }
    check()
  })
}

test('reconnect sends the latest applied cursors', { concurrency: false }, async () => {
  FakeWebSocket.reset()
  let cursors = { lastBallSeq: 50, lastChatSeq: 9 }
  const states = []
  const socket = createMatchSocket({
    url: 'ws://example.test/ws',
    matchId: 'demo',
    getCursors: () => cursors,
    onState: (state) => states.push(state),
    baseDelayMs: 0,
    maxDelayMs: 0,
    rng: () => 0,
    WebSocketImpl: FakeWebSocket,
  })

  const first = FakeWebSocket.instances[0]
  first.open()
  assert.deepEqual(first.sent[0], {
    protocolVersion: 1,
    type: 'subscribe',
    matchId: 'demo',
    lastBallSeq: 50,
    lastChatSeq: 9,
    lastCommentarySeq: 0,
  })

  first.unexpectedClose()
  await waitFor(() => FakeWebSocket.instances.length === 2)
  const second = FakeWebSocket.instances[1]
  second.open()

  assert.deepEqual(second.sent[0], {
    protocolVersion: 1,
    type: 'subscribe',
    matchId: 'demo',
    lastBallSeq: 50,
    lastChatSeq: 9,
    lastCommentarySeq: 0,
  })
  assert.deepEqual(states, ['connecting', 'reconnecting', 'reconnecting'])

  cursors = { lastBallSeq: 51, lastChatSeq: 10 }
  second.message({
    protocolVersion: 1,
    type: 'subscribed',
    matchId: 'demo',
    currentBallSeq: 51,
    currentChatSeq: 10,
  })
  assert.equal(states.at(-1), 'connected')

  socket.close()
})

test(
  'intentional close cancels reconnect and manual retry restores the socket',
  { concurrency: false },
  async () => {
    FakeWebSocket.reset()
    const errors = []
    const socket = createMatchSocket({
      url: 'ws://example.test/ws',
      matchId: 'demo',
      onError: (frame) => errors.push(frame.code),
      baseDelayMs: 20,
      maxDelayMs: 20,
      maxRetries: 1,
      rng: () => 0,
      WebSocketImpl: FakeWebSocket,
    },
    )

    FakeWebSocket.instances[0].unexpectedClose()
    await waitFor(() => FakeWebSocket.instances.length === 2)
    FakeWebSocket.instances[1].unexpectedClose()
    await waitFor(() => errors.includes('RECONNECT_EXHAUSTED'))

    socket.retry()
    await waitFor(() => FakeWebSocket.instances.length === 3)
    assert.equal(FakeWebSocket.instances.length, 3)

    socket.close()
    await new Promise((resolve) => setTimeout(resolve, 30))
    assert.equal(FakeWebSocket.instances.length, 3)
  },
)

test('manual retry can use authoritative snapshot cursors', async () => {
  FakeWebSocket.reset()
  const socket = createMatchSocket({
    url: 'ws://example.test/ws',
    matchId: 'demo',
    getCursors: () => ({
      lastBallSeq: 50,
      lastChatSeq: 9,
      lastCommentarySeq: 120,
    }),
    WebSocketImpl: FakeWebSocket,
  })

  FakeWebSocket.instances[0].unexpectedClose()
  socket.retry({
    lastBallSeq: 105,
    lastChatSeq: 10,
    lastCommentarySeq: 121,
  })
  await waitFor(() => FakeWebSocket.instances.length === 2)
  FakeWebSocket.instances[1].open()

  assert.deepEqual(FakeWebSocket.instances[1].sent[0], {
    protocolVersion: 1,
    type: 'subscribe',
    matchId: 'demo',
    lastBallSeq: 105,
    lastChatSeq: 10,
    lastCommentarySeq: 121,
  })
  socket.close()
})

test('suspending an open socket prevents reconnect until recovery provides cursors', async () => {
  FakeWebSocket.reset()
  const socket = createMatchSocket({
    url: 'ws://example.test/ws',
    matchId: 'demo',
    baseDelayMs: 0,
    WebSocketImpl: FakeWebSocket,
  })
  FakeWebSocket.instances[0].open()
  socket.suspend()
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(FakeWebSocket.instances.length, 1)

  socket.retry({ lastBallSeq: 10, lastChatSeq: 3, lastCommentarySeq: 2 })
  FakeWebSocket.instances[1].open()
  assert.equal(FakeWebSocket.instances[1].sent[0].lastBallSeq, 10)
  assert.equal(FakeWebSocket.instances[1].sent[0].lastChatSeq, 3)
  socket.close()
})

test(
  'intentional unsubscribe closes without reconnecting',
  { concurrency: false },
  async () => {
    FakeWebSocket.reset()
    const socket = createMatchSocket({
      url: 'ws://example.test/ws',
      matchId: 'demo',
      baseDelayMs: 20,
      maxDelayMs: 20,
      rng: () => 0,
      WebSocketImpl: FakeWebSocket,
    })

    const first = FakeWebSocket.instances[0]
    first.open()
    socket.unsubscribe()

    assert.deepEqual(first.sent.at(-1), {
      protocolVersion: 1,
      type: 'unsubscribe',
    })
    await new Promise((resolve) => setTimeout(resolve, 30))
    assert.equal(FakeWebSocket.instances.length, 1)
  },
)

test(
  'close during backoff cancels the pending reconnect',
  { concurrency: false },
  async () => {
    FakeWebSocket.reset()
    const socket = createMatchSocket({
      url: 'ws://example.test/ws',
      matchId: 'demo',
      baseDelayMs: 20,
      maxDelayMs: 20,
      rng: () => 0,
      WebSocketImpl: FakeWebSocket,
    },
    )

    FakeWebSocket.instances[0].unexpectedClose()
    socket.close()
    await new Promise((resolve) => setTimeout(resolve, 30))

    assert.equal(FakeWebSocket.instances.length, 1)
  },
)

test('reconnect delay grows exponentially and stays bounded', () => {
  assert.equal(
    calculateReconnectDelay({
      attempt: 1,
      baseDelayMs: 100,
      maxDelayMs: 450,
      rng: () => 0,
    }),
    100,
  )
  assert.equal(
    calculateReconnectDelay({
      attempt: 3,
      baseDelayMs: 100,
      maxDelayMs: 450,
      rng: () => 0.5,
    }),
    450,
  )
})

test('resync frame reaches the recovery callback', () => {
  FakeWebSocket.reset()
  let resync = null
  const socket = createMatchSocket({
    url: 'ws://example.test/ws',
    matchId: 'demo',
    onResync: (frame) => {
      resync = frame
    },
    WebSocketImpl: FakeWebSocket,
  })

  const first = FakeWebSocket.instances[0]
  first.open()
  first.message({
    protocolVersion: 1,
    type: 'resync_required',
    matchId: 'demo',
    currentBallSeq: 105,
    currentChatSeq: 0,
    reason: 'CURSOR_EXPIRED',
  })

  assert.equal(resync.type, 'resync_required')
  assert.equal(resync.reason, 'CURSOR_EXPIRED')
  socket.close()
})

test('a rejected subscription acknowledgement is not reported as connected', () => {
  FakeWebSocket.reset()
  const states = []
  const socket = createMatchSocket({
    url: 'ws://example.test/ws',
    matchId: 'demo',
    onSubscribed: () => false,
    onState: (state) => states.push(state),
    WebSocketImpl: FakeWebSocket,
  })
  const first = FakeWebSocket.instances[0]
  first.open()
  first.message({ type: 'subscribed', matchId: 'other' })
  assert.equal(states.includes('connected'), false)
  socket.close()
})

test('commentary frame reaches the commentary callback', () => {
  FakeWebSocket.reset()
  let commentary = null
  const socket = createMatchSocket({
    url: 'ws://example.test/ws',
    matchId: 'demo',
    onCommentary: (frame) => {
      commentary = frame
    },
    WebSocketImpl: FakeWebSocket,
  })

  const first = FakeWebSocket.instances[0]
  first.open()
  first.message({
    protocolVersion: 1,
    type: 'commentary',
    eventId: 'commentary-121',
    matchId: 'demo',
    deliverySeq: 121,
    deliveryId: 'delivery-121',
    content: 'A boundary catch.',
  })

  assert.equal(commentary.type, 'commentary')
  assert.equal(commentary.deliverySeq, 121)
  socket.close()
})

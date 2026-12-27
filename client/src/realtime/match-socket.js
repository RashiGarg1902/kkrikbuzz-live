const DEFAULT_RECONNECT_BASE_MS = 500
const DEFAULT_RECONNECT_MAX_MS = 30_000
const DEFAULT_RECONNECT_MAX_RETRIES = 10

function isCursor(value) {
  return Number.isSafeInteger(value) && value >= 0
}

export function calculateReconnectDelay({
  attempt,
  baseDelayMs = DEFAULT_RECONNECT_BASE_MS,
  maxDelayMs = DEFAULT_RECONNECT_MAX_MS,
  rng = Math.random,
}) {
  const safeAttempt = Math.max(1, attempt)
  const exponential = Math.min(
    maxDelayMs,
    baseDelayMs * 2 ** (safeAttempt - 1),
  )
  const jitter = Math.floor(rng() * exponential * 0.25)
  return Math.min(maxDelayMs, exponential + jitter)
}

export function createMatchSocket({
  url,
  matchId,
  onSubscribed,
  onDelivery,
  onChat,
  onCommentary,
  onResync,
  onError,
  onClose,
  onState,
  getCursors,
  lastBallSeq = 0,
  lastChatSeq = 0,
  lastCommentarySeq = 0,
  baseDelayMs = DEFAULT_RECONNECT_BASE_MS,
  maxDelayMs = DEFAULT_RECONNECT_MAX_MS,
  maxRetries = DEFAULT_RECONNECT_MAX_RETRIES,
  rng = Math.random,
  WebSocketImpl = WebSocket,
}) {
  let activeSocket = null
  let retryTimer = null
  let retryAttempt = 0
  let intentionalClose = false
  let closed = false
  let suspended = false
  let cursorOverride = null

  function emitState(state) {
    onState?.(state)
  }

  function readCursors() {
    let cursors
    const override = cursorOverride
    cursorOverride = null
    try {
      cursors = override ?? getCursors?.()
    } catch {
      cursors = null
    }
    return {
      lastBallSeq: isCursor(cursors?.lastBallSeq)
        ? cursors.lastBallSeq
        : lastBallSeq,
      lastChatSeq: isCursor(cursors?.lastChatSeq)
        ? cursors.lastChatSeq
        : lastChatSeq,
      lastCommentarySeq: isCursor(cursors?.lastCommentarySeq)
        ? cursors.lastCommentarySeq
        : lastCommentarySeq,
    }
  }

  function scheduleReconnect() {
    if (intentionalClose || closed || suspended || retryTimer) return
    if (retryAttempt >= maxRetries) {
      emitState('disconnected')
      onError?.({
        code: 'RECONNECT_EXHAUSTED',
        message: 'Live match reconnect attempts were exhausted.',
      })
      return
    }

    retryAttempt += 1
    const delay = calculateReconnectDelay({
      attempt: retryAttempt,
      baseDelayMs,
      maxDelayMs,
      rng,
    })
    emitState('reconnecting')
    retryTimer = setTimeout(() => {
      retryTimer = null
      connect()
    }, delay)
  }

  function connect() {
    if (intentionalClose || closed || suspended) return
    if (
      activeSocket &&
      activeSocket.readyState !== WebSocketImpl.CLOSED
    ) {
      return
    }

    emitState(retryAttempt > 0 ? 'reconnecting' : 'connecting')
    const socket = new WebSocketImpl(url)
    activeSocket = socket

    socket.addEventListener('open', () => {
      if (activeSocket !== socket) return
      const cursors = readCursors()
      socket.send(
        JSON.stringify({
          protocolVersion: 1,
          type: 'subscribe',
          matchId,
          ...cursors,
        }),
      )
    })

    socket.addEventListener('message', (event) => {
      if (activeSocket !== socket) return
      try {
        const frame = JSON.parse(event.data)
        if (frame.type === 'subscribed') {
          if (onSubscribed?.(frame) !== false) {
            retryAttempt = 0
            emitState('connected')
          }
        }
        if (frame.type === 'delivery') onDelivery?.(frame)
        if (frame.type === 'chat' || frame.type === 'chat_message') onChat?.(frame)
        if (frame.type === 'commentary') onCommentary?.(frame)
        if (frame.type === 'resync_required') onResync?.(frame)
        if (frame.type === 'error') onError?.(frame)
      } catch {
        onError?.({
          code: 'INVALID_SERVER_FRAME',
          message: 'The server returned an invalid WebSocket frame.',
        })
      }
    })

    socket.addEventListener('error', () => {
      if (activeSocket !== socket) return
      onError?.({
        code: 'WEBSOCKET_ERROR',
        message: 'The live match connection failed.',
      })
    })

    socket.addEventListener('close', () => {
      if (activeSocket !== socket) return
      activeSocket = null
      onClose?.({ intentional: intentionalClose })
      if (intentionalClose) {
        emitState('disconnected')
      } else {
        scheduleReconnect()
      }
    })
  }

  function close() {
    intentionalClose = true
    closed = true
    if (retryTimer) {
      clearTimeout(retryTimer)
      retryTimer = null
    }
    if (activeSocket) {
      activeSocket.close()
    } else {
      emitState('disconnected')
    }
  }

  function retry(cursors) {
    if (closed) return
    if (retryTimer) {
      clearTimeout(retryTimer)
      retryTimer = null
    }
    retryAttempt = 0
    if (
      isCursor(cursors?.lastBallSeq) &&
      isCursor(cursors?.lastChatSeq) &&
      isCursor(cursors?.lastCommentarySeq)
    ) {
      cursorOverride = cursors
    }
    suspended = false
    if (activeSocket) {
      const previousSocket = activeSocket
      activeSocket = null
      previousSocket.close()
    }
    connect()
  }

  function suspend() {
    suspended = true
    if (retryTimer) {
      clearTimeout(retryTimer)
      retryTimer = null
    }
    if (activeSocket) {
      const previousSocket = activeSocket
      activeSocket = null
      previousSocket.close()
    }
  }

  function unsubscribe() {
    if (
      activeSocket &&
      activeSocket.readyState === WebSocketImpl.OPEN
    ) {
      activeSocket.send(
        JSON.stringify({
          protocolVersion: 1,
          type: 'unsubscribe',
        }),
      )
    }
    close()
  }

  connect()

  return {
    close,
    retry,
    suspend,
    unsubscribe,
  }
}

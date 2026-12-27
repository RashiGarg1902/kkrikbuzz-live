import { WebSocketServer, WebSocket } from "ws";
import { getMatchSubscriptionCursors } from "../match/services/match.service.js";
import { getDeliveryReplay } from "../match/services/deliveryReplay.service.js";
import { getChatReplay } from "../match/services/chatReplay.service.js";
import {
  getCommentaryReplay,
} from "../match/services/commentaryReplay.service.js";
import {
  WEBSOCKET_PROTOCOL_VERSION,
  WebSocketProtocolError,
  createProtocolErrorFrame,
  createDeliveryFrame,
  createChatFrame,
  createCommentaryFrame,
  createResyncRequiredFrame,
  parseWebSocketFrame,
} from "./websocket.protocol.js";
import {
  createOrderedDispatchQueue,
  OrderedDispatchOverflowError,
} from "./ordered-dispatch.js";

const DEFAULT_OPTIONS = {
  path: "/ws",
  maxPayloadBytes: 64 * 1024,
  maxConnections: 1000,
  maxSubscriptionsPerConnection: 1,
  maxOutboundBufferedBytes: 1024 * 1024,
  maxPendingDispatchesPerMatch: 1000,
  maxPendingDispatchBytesPerMatch: 4 * 1024 * 1024,
  maxReplayBufferEvents: 1000,
  maxReplayBufferBytes: 4 * 1024 * 1024,
  maxTrackedEventIds: 1000,
  heartbeatIntervalMs: 30 * 1000,
};

function safeCursor(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function createLogger(logger) {
  return (level, message, details = {}) => {
    const log = logger?.[level] ?? console[level] ?? console.log;
    log(message, details);
  };
}

export function createWebSocketGateway({
  server,
  matchLookup = getMatchSubscriptionCursors,
  replayLookup = getDeliveryReplay,
  chatReplayLookup = getChatReplay,
  commentaryReplayLookup = getCommentaryReplay,
  logger = console,
  ...options
}) {
  if (!server) {
    throw new TypeError("An HTTP server is required for the WebSocket gateway.");
  }

  const config = { ...DEFAULT_OPTIONS, ...options };
  if (
    !Number.isSafeInteger(config.maxTrackedEventIds) ||
    config.maxTrackedEventIds <= 0
  ) {
    throw new TypeError("maxTrackedEventIds must be a positive integer.");
  }
  const log = createLogger(logger);
  const registry = new Map();
  const wss = new WebSocketServer({
    server,
    path: config.path,
    maxPayload: config.maxPayloadBytes,
    perMessageDeflate: false,
    clientTracking: false,
    verifyClient: config.enforceOrigin
      ? (info, done) => {
          const origin = info?.origin;
          done(
            typeof origin === "string" &&
              config.allowedOrigins.includes(origin),
          );
        }
      : undefined,
  });

  function closeConnection(ws, code = 1000, reason = "Closing connection.") {
    const connection = registry.get(ws);
    if (connection) connection.state = "closing";
    if (ws.readyState === WebSocket.OPEN) {
      ws.close(code, reason);
    } else if (ws.readyState !== WebSocket.CLOSED) {
      ws.terminate();
    }
  }

  function resetSubscription(connection) {
    connection.state = "connected";
    connection.matchId = null;
    connection.subscriptionCount = 0;
    connection.buffer = [];
    connection.bufferBytes = 0;
  }

  function sendFrame(ws, frame) {
    if (config.sendFrameImpl) {
      return Promise.resolve(config.sendFrameImpl(ws, frame));
    }
    return new Promise((resolve, reject) => {
      if (ws.readyState !== WebSocket.OPEN) {
        reject(new Error("WebSocket is not open."));
        return;
      }

      if (ws.bufferedAmount > config.maxOutboundBufferedBytes) {
        closeConnection(ws, 1013, "Outbound buffer limit exceeded.");
        reject(new Error("Outbound buffer limit exceeded."));
        return;
      }

      try {
        ws.send(JSON.stringify(frame));
        resolve();
      } catch (error) {
        reject(error);
      }
    });
  }

  async function fanOutFrame(frame, event, stream) {
    const targets = [...registry.entries()].filter(
      ([, connection]) =>
        ["subscribed", "buffering", "replaying"].includes(
          connection.state,
        ) &&
        connection.matchId === frame.matchId &&
        !(
          connection.state === "subscribed" &&
          connection.deliveredEventIds?.has(frame.eventId)
        ),
    );

    const results = await Promise.allSettled(
      targets.map(([ws, connection]) => {
        if (connection.state === "subscribed") {
          if (connection.deliveredEventIds?.has(frame.eventId)) {
            return Promise.resolve();
          }
          rememberEventId(connection, frame.eventId);
          return sendFrame(ws, frame);
        }
        if (
          connection.state === "buffering" ||
          connection.state === "replaying"
        ) {
          bufferReplayFrame(ws, connection, frame);
          return Promise.resolve();
        }
        return Promise.resolve();
      }),
    );
    for (const result of results) {
      if (result.status === "rejected") {
        log("error", "Unable to dispatch delivery event.", {
          code: result.reason?.code,
        });
      }
    }
    const result = {
      eventId: frame.eventId,
      matchId: frame.matchId,
      deliveredTo: results.filter(
        (result) => result.status === "fulfilled",
      ).length,
    };
    if (stream === "ball") result.ballSeq = frame.ballSeq;
    if (stream === "chat") result.chatSeq = frame.chatSeq;
    if (stream === "commentary") result.deliverySeq = frame.deliverySeq;
    const dispatchCompletedAt = Date.now();
    const createdAtMs = Date.parse(event?.createdAt);
    log("info", "Delivery event dispatched.", {
      eventId: result.eventId,
      matchId: result.matchId,
      deliveredTo: result.deliveredTo,
      publicationLatencyMs:
        Number.isFinite(createdAtMs)
          ? dispatchCompletedAt - createdAtMs
          : null,
    });
    return result;
  }

  function sendDeliveryFrame(frame, event) {
    return fanOutFrame(frame, event, "ball");
  }

  function sendChatFrame(frame, event) {
    return fanOutFrame(frame, event, "chat");
  }

  function sendCommentaryFrame(frame, event) {
    return fanOutFrame(frame, event, "commentary");
  }

  function closeMatchSubscribers(matchId) {
    for (const [ws, connection] of registry) {
      if (
        ["subscribed", "buffering", "replaying"].includes(
          connection.state,
        ) &&
        connection.matchId === matchId
      ) {
        closeConnection(ws, 1013, "Ordered dispatch queue limit exceeded.");
      }

    }
  }

  function bufferReplayFrame(ws, connection, frame) {
    const payloadSize = Buffer.byteLength(JSON.stringify(frame), "utf8");
    if (
      connection.buffer.length >= config.maxReplayBufferEvents ||
      connection.bufferBytes + payloadSize > config.maxReplayBufferBytes
    ) {
      log("error", "Replay buffer limit exceeded.", {
        matchId: connection.matchId,
      });
      closeConnection(ws, 1013, "Replay buffer limit exceeded.");
      return;
    }
    connection.buffer.push(frame);
    connection.bufferBytes += payloadSize;
  }

  function rememberEventId(connection, eventId) {
    connection.deliveredEventIds.add(eventId);
    if (connection.deliveredEventIds.size > config.maxTrackedEventIds) {
      const oldestEventId = connection.deliveredEventIds.values().next().value;
      connection.deliveredEventIds.delete(oldestEventId);
    }
  }

  const orderedDispatch = createOrderedDispatchQueue({
    dispatch: ({ frame, event, send }) => send(frame, event),
    maxPendingPerMatch: config.maxPendingDispatchesPerMatch,
    maxPendingBytesPerMatch: config.maxPendingDispatchBytesPerMatch,
    onOverflow: (matchId) => {
      log("error", "Ordered dispatch queue limit exceeded.", {
        matchId,
      });
      closeMatchSubscribers(matchId);
    },
  });

  async function dispatch(event) {
    let frame;
    let send;
    if (event?.eventType === "DeliveryAccepted") {
      frame = createDeliveryFrame(event);
      send = sendDeliveryFrame;
    } else if (event?.eventType === "ChatMessageAccepted") {
      frame = createChatFrame(event);
      send = sendChatFrame;
    } else if (event?.eventType === "CommentaryAccepted") {
      frame = createCommentaryFrame(event);
      send = sendCommentaryFrame;
    } else {
      throw new WebSocketProtocolError(
        "INVALID_REALTIME_EVENT",
        "Unsupported committed realtime event.",
      );
    }
    const payloadSize = Buffer.byteLength(JSON.stringify(frame), "utf8");
    try {
      return await orderedDispatch.enqueue(
        frame.matchId,
        { frame, event, send },
        payloadSize,
      );
    } catch (error) {
      if (error instanceof OrderedDispatchOverflowError) {
        throw error;
      }
      throw error;
    }
  }

  async function sendError(ws, error) {
    try {
      await sendFrame(ws, createProtocolErrorFrame(error));
    } catch (sendError) {
      log("error", "Unable to send WebSocket protocol error.", {
        code: sendError?.code,
      });
      closeConnection(ws, 1013, "Unable to send protocol response.");
    }
  }

  async function handleSubscribe(ws, connection, frame) {
    if (
      connection.state !== "connected" ||
      connection.subscriptionCount >= config.maxSubscriptionsPerConnection
    ) {
      await sendError(
        ws,
        new WebSocketProtocolError(
          "SUBSCRIPTION_LIMIT",
          "The connection already has a subscription.",
        ),
      );
      return;
    }

    connection.state = "buffering";
    connection.matchId = frame.matchId;
    connection.subscriptionCount += 1;
    connection.buffer = [];
    connection.bufferBytes = 0;
    connection.deliveredBallSeq = frame.lastBallSeq;
    connection.deliveredChatSeq = frame.lastChatSeq;
    connection.deliveredCommentarySeq = frame.lastCommentarySeq;
    connection.deliveredEventIds = new Set();

    let match;
    try {
      match = await matchLookup(frame.matchId);
    } catch (error) {
      resetSubscription(connection);
      const code =
        error?.code === "MATCH_NOT_FOUND"
          ? "MATCH_NOT_FOUND"
          : "MATCH_LOOKUP_FAILED";
      await sendError(
        ws,
        new WebSocketProtocolError(code, "Unable to resolve the requested match."),
      );
      log("error", "WebSocket match lookup failed.", {
        code,
        errorCode: error?.code,
      });
      return;
    }

    if (!match) {
      resetSubscription(connection);
      await sendError(
        ws,
        new WebSocketProtocolError(
          "MATCH_NOT_FOUND",
          "The requested match does not exist.",
        ),
      );
      return;
    }

    const currentBallSeq = safeCursor(match.currentBallSeq);
    const currentChatSeq = safeCursor(match.currentChatSeq);
    const currentCommentarySeq = safeCursor(match.currentCommentarySeq);
    if (currentBallSeq === null || currentChatSeq === null) {
      resetSubscription(connection);
      await sendError(
        ws,
        new WebSocketProtocolError(
          "INVALID_MATCH_CURSORS",
          "The match returned invalid current cursors.",
        ),
      );
      return;
    }

    connection.state = "replaying";
    const subscribedFrame = {
      protocolVersion: WEBSOCKET_PROTOCOL_VERSION,
      type: "subscribed",
      matchId: frame.matchId,
      currentBallSeq,
      currentChatSeq,
    };
    if (currentCommentarySeq !== null) {
      subscribedFrame.currentCommentarySeq = currentCommentarySeq;
    }
    await sendFrame(ws, subscribedFrame);

    const sendResync = async (reason) => {
      await sendFrame(
        ws,
        createResyncRequiredFrame({
          matchId: frame.matchId,
          currentBallSeq,
          currentChatSeq,
          currentCommentarySeq,
          reason,
        }),
      );
      connection.state = "resync_required";
      closeConnection(ws, 1013, "Replay cursor requires resynchronization.");
    };

    const sendReplayFrame = async (replayFrame) => {
      const nextSeq = connection.deliveredBallSeq + 1;
      if (
        replayFrame.ballSeq <= connection.deliveredBallSeq ||
        connection.deliveredEventIds.has(replayFrame.eventId)
      ) {
        return true;
      }
      if (replayFrame.ballSeq !== nextSeq) {
        await sendResync("SEQUENCE_GAP");
        return false;
      }
      await sendFrame(ws, { ...replayFrame, replay: true });
      connection.deliveredBallSeq = replayFrame.ballSeq;
      rememberEventId(connection, replayFrame.eventId);
      return true;
    };

    const sendChatReplayFrame = async (replayFrame) => {
      const nextSeq = connection.deliveredChatSeq + 1;
      if (
        replayFrame.chatSeq <= connection.deliveredChatSeq ||
        connection.deliveredEventIds.has(replayFrame.eventId)
      ) {
        return true;
      }
      if (replayFrame.chatSeq !== nextSeq) {
        await sendResync("SEQUENCE_GAP");
        return false;
      }
      await sendFrame(ws, { ...replayFrame, replay: true });
      connection.deliveredChatSeq = replayFrame.chatSeq;
      rememberEventId(connection, replayFrame.eventId);
      return true;
    };

    const sendCommentaryReplayFrame = async (replayFrame) => {
      if (connection.deliveredEventIds.has(replayFrame.eventId)) return true;
      await sendFrame(ws, { ...replayFrame, replay: true });
      connection.deliveredCommentarySeq = Math.max(
        connection.deliveredCommentarySeq,
        replayFrame.deliverySeq,
      );
      rememberEventId(connection, replayFrame.eventId);
      return true;
    };

    if (
      frame.lastBallSeq > currentBallSeq ||
      frame.lastChatSeq > currentChatSeq ||
      (currentCommentarySeq !== null &&
        frame.lastCommentarySeq > currentCommentarySeq)
    ) {
      await sendResync("CURSOR_AHEAD");
      return;
    }

    if (frame.lastBallSeq < currentBallSeq) {
      let replay;
      try {
        replay = await replayLookup(frame.matchId, {
          afterSeq: frame.lastBallSeq,
          throughSeq: currentBallSeq,
        });
      } catch (error) {
        resetSubscription(connection);
        await sendError(
          ws,
          new WebSocketProtocolError(
            "REPLAY_LOOKUP_FAILED",
            "Unable to retrieve replay events.",
          ),
        );
        log("error", "Delivery replay lookup failed.", {
          code: error?.code,
        });
        return;
      }

      const oldestBallSeq = replay?.oldestBallSeq;
      if (
        Number.isSafeInteger(oldestBallSeq) &&
        frame.lastBallSeq + 1 < oldestBallSeq
      ) {
        await sendResync("CURSOR_EXPIRED");
        return;
      }

      let replayCompleted = true;
      for (const event of replay?.events ?? []) {
        const replayFrame = createDeliveryFrame(event, { replay: true });
        if (!(await sendReplayFrame(replayFrame))) {
          replayCompleted = false;
          break;
        }
      }

      if (!replayCompleted) return;

      if (connection.deliveredBallSeq < currentBallSeq) {
        await sendResync("SEQUENCE_GAP");
        return;
      }
    }

    if (frame.lastChatSeq < currentChatSeq) {
      let replay;
      try {
        replay = await chatReplayLookup(frame.matchId, {
          afterSeq: frame.lastChatSeq,
          throughSeq: currentChatSeq,
        });
      } catch (error) {
        resetSubscription(connection);
        log("error", "Chat replay lookup failed.", { code: error?.code });
        await sendError(
          ws,
          new WebSocketProtocolError(
            "CHAT_REPLAY_LOOKUP_FAILED",
            "Unable to retrieve chat replay events.",
          ),
        );
        return;
      }
      for (const event of replay?.events ?? []) {
        const replayFrame = createChatFrame(event, { replay: true });
        if (!(await sendChatReplayFrame(replayFrame))) return;
      }
      if (connection.deliveredChatSeq < currentChatSeq) {
        await sendResync("SEQUENCE_GAP");
        return;
      }
    }

    if (currentCommentarySeq !== null) {
      let replay;
      try {
        replay = await commentaryReplayLookup(frame.matchId, {
          afterSeq: 0,
          throughSeq: currentCommentarySeq,
        });
      } catch (error) {
        resetSubscription(connection);
        log("error", "Commentary replay lookup failed.", {
          code: error?.code,
        });
        await sendError(
          ws,
          new WebSocketProtocolError(
            "COMMENTARY_REPLAY_LOOKUP_FAILED",
            "Unable to retrieve commentary replay events.",
          ),
        );
        return;
      }
      for (const event of replay?.events ?? []) {
        const replayFrame = createCommentaryFrame(event, {
          replay: true,
        });
        if (!(await sendCommentaryReplayFrame(replayFrame))) return;
      }
      if (connection.deliveredCommentarySeq < currentCommentarySeq) {
        await sendResync("SEQUENCE_GAP");
        return;
      }
    }

    while (connection.state === "replaying" && connection.buffer.length > 0) {
      const buffered = connection.buffer;
      connection.buffer = [];
      connection.bufferBytes = 0;
      for (const bufferedFrame of buffered) {
        let sent;
        if (bufferedFrame.type === "delivery") {
          sent = await sendReplayFrame(bufferedFrame);
        } else if (
          bufferedFrame.type === "chat" ||
          bufferedFrame.type === "chat_message"
        ) {
          sent = await sendChatReplayFrame(bufferedFrame);
        } else {
          sent = await sendCommentaryReplayFrame(bufferedFrame);
        }
        if (!sent) return;
      }
    }

    if (connection.state === "replaying") connection.state = "subscribed";
  }

  async function handleUnsubscribe(ws, connection) {
    if (connection.state !== "subscribed") {
      await sendError(
        ws,
        new WebSocketProtocolError(
          "NOT_SUBSCRIBED",
          "The connection does not have an active subscription.",
        ),
      );
      return;
    }

    const matchId = connection.matchId;
    connection.state = "connected";
    connection.matchId = null;
    connection.subscriptionCount = 0;

    await sendFrame(ws, {
      protocolVersion: WEBSOCKET_PROTOCOL_VERSION,
      type: "unsubscribed",
      matchId,
    });
  }

  async function handleMessage(ws, connection, rawFrame) {
    try {
      const frame = parseWebSocketFrame(rawFrame);
      if (frame.type === "subscribe") {
        await handleSubscribe(ws, connection, frame);
      } else if (frame.type === "ping") {
        await sendFrame(ws, {
          protocolVersion: WEBSOCKET_PROTOCOL_VERSION,
          type: "pong",
          serverTime: new Date().toISOString(),
        });
      } else {
        await handleUnsubscribe(ws, connection);
      }
    } catch (error) {
      if (["buffering", "replaying"].includes(connection.state)) {
        resetSubscription(connection);
      }
      if (error instanceof WebSocketProtocolError) {
        await sendError(ws, error);
      } else {
        log("error", "WebSocket frame handling failed.", {
          code: error?.code,
        });
        await sendError(
          ws,
          new WebSocketProtocolError(
            "INTERNAL_ERROR",
            "Unable to process WebSocket frame.",
          ),
        );
      }
    }
  }

  wss.on("connection", (ws) => {
    if (registry.size >= config.maxConnections) {
      closeConnection(ws, 1013, "Connection limit exceeded.");
      return;
    }

    const connection = {
      state: "connected",
      matchId: null,
      subscriptionCount: 0,
      isAlive: true,
    };
    registry.set(ws, connection);

    ws.on("pong", () => {
      connection.isAlive = true;
    });
    ws.on("message", (rawFrame) => {
      handleMessage(ws, connection, rawFrame).catch((error) => {
        log("error", "Unhandled WebSocket message failure.", {
          code: error?.code,
        });
        closeConnection(ws, 1011, "WebSocket processing failed.");
      });
    });
    ws.on("error", (error) => {
      log("error", "WebSocket connection error.", {
        code: error?.code,
      });
    });
    ws.on("close", () => {
      connection.state = "closed";
      registry.delete(ws);
      log("info", "WebSocket connection closed.", {
        matchId: connection.matchId,
      });
    });

    log("info", "WebSocket connection established.", {});
  });

  wss.on("error", (error) => {
    log("error", "WebSocket server error.", {
      code: error?.code,
    });
  });

  const heartbeatTimer = setInterval(() => {
    for (const [ws, connection] of registry) {
      if (!connection.isAlive) {
        connection.state = "closing";
        ws.terminate();
        continue;
      }
      connection.isAlive = false;
      try {
        ws.ping();
      } catch (error) {
        log("error", "WebSocket heartbeat failed.", {
          code: error?.code,
        });
        closeConnection(ws, 1011, "Heartbeat failed.");
      }
    }
  }, config.heartbeatIntervalMs);
  heartbeatTimer.unref?.();

  function close() {
    clearInterval(heartbeatTimer);
    for (const [ws, connection] of registry) {
      connection.state = "closing";
      ws.terminate();
    }
    registry.clear();
    return new Promise((resolve, reject) => {
      wss.close((error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  }

  return {
    wss,
    registry,
    dispatch,
    close,
  };
}

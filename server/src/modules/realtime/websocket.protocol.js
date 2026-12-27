export const WEBSOCKET_PROTOCOL_VERSION = 1;

export class WebSocketProtocolError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "WebSocketProtocolError";
    this.code = code;
  }
}

function fail(code, message) {
  throw new WebSocketProtocolError(code, message);
}

function isNonNegativeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

export function parseWebSocketFrame(rawFrame) {
  let frame;

  try {
    frame = JSON.parse(rawFrame.toString("utf8"));
  } catch {
    fail("INVALID_JSON", "Frame must contain valid JSON.");
  }

  if (!frame || typeof frame !== "object" || Array.isArray(frame)) {
    fail("INVALID_FRAME", "Frame must be a JSON object.");
  }

  if (frame.protocolVersion !== WEBSOCKET_PROTOCOL_VERSION) {
    fail(
      "UNSUPPORTED_PROTOCOL_VERSION",
      `Supported protocolVersion is ${WEBSOCKET_PROTOCOL_VERSION}.`,
    );
  }

  if (frame.type === "subscribe") {
    const allowedFields = new Set([
      "protocolVersion",
      "type",
      "matchId",
      "lastBallSeq",
      "lastChatSeq",
      "lastCommentarySeq",
    ]);
    if (Object.keys(frame).some((field) => !allowedFields.has(field))) {
      fail("INVALID_FRAME", "subscribe contains unknown fields.");
    }
    if (
      typeof frame.matchId !== "string" ||
      frame.matchId.trim().length === 0
    ) {
      fail("INVALID_FRAME", "subscribe requires a non-empty matchId.");
    }
    if (
      !isNonNegativeInteger(frame.lastBallSeq) ||
      !isNonNegativeInteger(frame.lastChatSeq)
    ) {
      fail(
        "INVALID_FRAME",
        "subscribe requires non-negative integer cursor values.",
      );
    }
    if (
      frame.lastCommentarySeq !== undefined &&
      !isNonNegativeInteger(frame.lastCommentarySeq)
    ) {
      fail(
        "INVALID_FRAME",
        "subscribe lastCommentarySeq must be a non-negative integer.",
      );
    }
    return {
      type: "subscribe",
      protocolVersion: WEBSOCKET_PROTOCOL_VERSION,
      matchId: frame.matchId.trim(),
      lastBallSeq: frame.lastBallSeq,
      lastChatSeq: frame.lastChatSeq,
      lastCommentarySeq: frame.lastCommentarySeq ?? 0,
    };
  }

  if (frame.type === "unsubscribe") {
    const allowedFields = new Set(["protocolVersion", "type"]);
    if (Object.keys(frame).some((field) => !allowedFields.has(field))) {
      fail("INVALID_FRAME", "unsubscribe contains unknown fields.");
    }
    return {
      type: "unsubscribe",
      protocolVersion: WEBSOCKET_PROTOCOL_VERSION,
    };
  }

  if (frame.type === "ping") {
    const allowedFields = new Set(["protocolVersion", "type", "clientTime"]);
    if (Object.keys(frame).some((field) => !allowedFields.has(field))) {
      fail("INVALID_FRAME", "ping contains unknown fields.");
    }
    if (
      frame.clientTime !== undefined &&
      typeof frame.clientTime !== "string"
    ) {
      fail("INVALID_FRAME", "ping clientTime must be a string.");
    }
    return {
      type: "ping",
      protocolVersion: WEBSOCKET_PROTOCOL_VERSION,
      ...(frame.clientTime !== undefined
        ? { clientTime: frame.clientTime }
        : {}),
    };
  }

  fail("UNSUPPORTED_FRAME_TYPE", "Unsupported WebSocket frame type.");
}

export function createProtocolErrorFrame(error) {
  return {
    protocolVersion: WEBSOCKET_PROTOCOL_VERSION,
    type: "error",
    code: error?.code ?? "INTERNAL_ERROR",
    message: error?.message ?? "Unable to process WebSocket frame.",
  };
}

function requireObject(value, field) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new WebSocketProtocolError(
      "INVALID_DELIVERY_EVENT",
      `Delivery event ${field} is invalid.`,
    );
  }
}

function requireInteger(value, field) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new WebSocketProtocolError(
      "INVALID_DELIVERY_EVENT",
      `Delivery event ${field} is invalid.`,
    );
  }

}

function requirePositiveInteger(
  value,
  field,
  code = "INVALID_DELIVERY_EVENT",
) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new WebSocketProtocolError(
      code,
      `Delivery event ${field} is invalid.`,
    );
  }
}

export function createDeliveryFrame(event, { replay = false } = {}) {
  if (
    event?.eventType !== "DeliveryAccepted" ||
    event?.payload?.eventVersion !== 1
  ) {
    throw new WebSocketProtocolError(
      "INVALID_DELIVERY_EVENT",
      "Unsupported committed delivery event.",
    );
  }

  const payload = event.payload;
  requireObject(payload.delivery, "delivery");
  requireObject(payload.score, "score");
  requirePositiveInteger(payload.ballSeq, "ballSeq");

  for (const field of [
    "eventId",
    "publicMatchId",
    "deliveryId",
    "cycleId",
    "inningsId",
  ]) {
    if (typeof payload[field] !== "string" || payload[field].trim() === "") {
      throw new WebSocketProtocolError(
        "INVALID_DELIVERY_EVENT",
        `Delivery event ${field} is invalid.`,
      );
    }
  }

  const frame = {
    protocolVersion: WEBSOCKET_PROTOCOL_VERSION,
    type: "delivery",
    eventId: payload.eventId,
    eventVersion: payload.eventVersion,
    ...(typeof payload.committedAt === "string"
      ? { committedAt: payload.committedAt }
      : {}),
    seq: payload.ballSeq,
    ballSeq: payload.ballSeq,
    matchId: payload.publicMatchId,
    cycleId: payload.cycleId,
    inningsId: payload.inningsId,
    deliveryId: payload.deliveryId,
    delivery: payload.delivery,
    score: payload.score,
  };
  if (replay) frame.replay = true;
  return frame;
}

export function createChatFrame(event, { replay = false } = {}) {
  if (
    event?.eventType !== "ChatMessageAccepted" ||
    event?.payload?.eventVersion !== 1
  ) {
    throw new WebSocketProtocolError(
      "INVALID_CHAT_EVENT",
      "Unsupported committed chat event.",
    );
  }

  const payload = event.payload;
  requireObject(payload.message, "message");
  requirePositiveInteger(payload.chatSeq, "chatSeq", "INVALID_CHAT_EVENT");
  if (
    typeof payload.message.userId !== "string" ||
    payload.message.userId.trim() === "" ||
    typeof payload.message.content !== "string" ||
    payload.message.content.trim() === ""
  ) {
    throw new WebSocketProtocolError(
      "INVALID_CHAT_EVENT",
      "Chat event message is invalid.",
    );
  }
  for (const field of ["eventId", "publicMatchId", "chatMessageId"]) {
    if (typeof payload[field] !== "string" || payload[field].trim() === "") {
      throw new WebSocketProtocolError(
        "INVALID_CHAT_EVENT",
        `Chat event ${field} is invalid.`,
      );
    }
  }

  const frame = {
    protocolVersion: WEBSOCKET_PROTOCOL_VERSION,
    type: "chat_message",
    eventId: payload.eventId,
    eventVersion: payload.eventVersion,
    chatSeq: payload.chatSeq,
    matchId: payload.publicMatchId,
    chatMessageId: payload.chatMessageId,
    message: payload.message,
  };
  if (replay) frame.replay = true;
  return frame;
}

export function createCommentaryFrame(event, { replay = false } = {}) {
  if (
    event?.eventType !== "CommentaryAccepted" ||
    event?.payload?.eventVersion !== 1
  ) {
    throw new WebSocketProtocolError(
      "INVALID_COMMENTARY_EVENT",
      "Unsupported committed commentary event.",
    );
  }

  const payload = event.payload;
  requirePositiveInteger(
    payload.deliverySeq,
    "deliverySeq",
    "INVALID_COMMENTARY_EVENT",
  );
  for (const field of [
    "eventId",
    "publicMatchId",
    "commentaryId",
    "deliveryId",
    "content",
  ]) {
    if (typeof payload[field] !== "string" || payload[field].trim() === "") {
      throw new WebSocketProtocolError(
        "INVALID_COMMENTARY_EVENT",
        `Commentary event ${field} is invalid.`,
      );
    }
  }

  const frame = {
    protocolVersion: WEBSOCKET_PROTOCOL_VERSION,
    type: "commentary",
    eventId: payload.eventId,
    eventVersion: payload.eventVersion,
    deliverySeq: payload.deliverySeq,
    matchId: payload.publicMatchId,
    commentaryId: payload.commentaryId,
    deliveryId: payload.deliveryId,
    content: payload.content,
  };
  if (replay) frame.replay = true;
  return frame;
}

export function createResyncRequiredFrame({
  matchId,
  currentBallSeq,
  currentChatSeq,
  currentCommentarySeq,
  reason = "CURSOR_EXPIRED",
}) {
  const frame = {
    protocolVersion: WEBSOCKET_PROTOCOL_VERSION,
    type: "resync_required",
    matchId,
    currentBallSeq,
    currentChatSeq,
    reason,
  };
  if (Number.isSafeInteger(currentCommentarySeq)) {
    frame.currentCommentarySeq = currentCommentarySeq;
  }
  return frame;
}

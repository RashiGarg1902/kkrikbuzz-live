import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import { WebSocket } from "ws";

import {
  createDeliveryFrame,
  createWebSocketGateway,
} from "../../modules/realtime/index.js";

async function startGateway(matchLookup, options = {}) {
  const server = http.createServer();
  const gateway = createWebSocketGateway({
    server,
    matchLookup,
    logger: {
      info() {},
      error() {},
    },
    replayLookup: async (matchId, { afterSeq, throughSeq }) => ({
      events: Array.from(
        { length: Math.max(0, throughSeq - afterSeq) },
        (_, index) => deliveryEvent(afterSeq + index + 1),
      ),
      oldestBallSeq: afterSeq + 1,
    }),
    chatReplayLookup: async (matchId, { afterSeq, throughSeq }) => ({
      events: Array.from(
        { length: Math.max(0, throughSeq - afterSeq) },
        (_, index) => chatEvent(afterSeq + index + 1),
      ),
    }),
    heartbeatIntervalMs: 1000,
    ...options,
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  const address = server.address();
  return {
    gateway,
    server,
    url: `ws://127.0.0.1:${address.port}/ws`,
  };
}

function chatEvent(seq) {
  return {
    eventType: "ChatMessageAccepted",
    payload: {
      eventId: `chat-event-${seq}`,
      eventVersion: 1,
      publicMatchId: "demo",
      chatMessageId: `chat-${seq}`,
      chatSeq: seq,
      message: {
        userId: "user-1",
        content: `message-${seq}`,
        createdAt: "2026-12-27T00:00:00.000Z",
      },
    },
  };
}

async function connect(url) {
  const ws = new WebSocket(url);
  await once(ws, "open");
  return ws;
}

async function sendAndReceive(ws, frame) {
  ws.send(JSON.stringify(frame));
  const [message] = await once(ws, "message");
  return JSON.parse(message.toString("utf8"));
}

async function stopGateway(context) {
  await context.gateway.close();
  await new Promise((resolve, reject) => {
    context.server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

async function waitFor(predicate) {
  const deadline = Date.now() + 1000;
  while (!predicate()) {
    if (Date.now() >= deadline) {
      throw new Error("Timed out waiting for gateway state.");
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function deliveryEvent(seq) {
  return {
    eventType: "DeliveryAccepted",
    payload: {
      eventId: `event-${seq}`,
      eventVersion: 1,
      publicMatchId: "demo",
      deliveryId: `delivery-${seq}`,
      ballSeq: seq,
      cycleId: "cycle-1",
      inningsId: "innings-1",
      delivery: {
        overNumber: 1,
        attemptNumber: seq,
        strikerId: "batter-1",
        nonStrikerId: "batter-2",
        bowlerId: "bowler-1",
        batterRuns: 1,
        extras: [],
        totalRuns: 1,
        isLegal: true,
        dismissal: null,
        incident: null,
      },
      score: {
        runs: seq,
        wickets: 0,
        legalBalls: seq,
        target: null,
        status: "LIVE",
      },
    },
  };
}

test("subscribe returns current cursors and unsubscribe/disconnect cleans up", async () => {
  const lookups = [];
  const context = await startGateway(async (matchId) => {
    lookups.push(matchId);
    return {
      matchId,
      currentBallSeq: 8,
      currentChatSeq: 3,
    };
  });
  const ws = await connect(context.url);

  try {
    const subscribed = await sendAndReceive(ws, {
      protocolVersion: 1,
      type: "subscribe",
      matchId: "demo",
      lastBallSeq: 7,
      lastChatSeq: 2,
    });

    assert.deepEqual(subscribed, {
      protocolVersion: 1,
      type: "subscribed",
      matchId: "demo",
      currentBallSeq: 8,
      currentChatSeq: 3,
    });
    assert.deepEqual(lookups, ["demo"]);
    assert.equal(context.gateway.registry.size, 1);
    await waitFor(() => {
      const connection = [...context.gateway.registry.values()][0];
      return connection?.state === "subscribed";
    });
    assert.equal([...context.gateway.registry.values()][0].state, "subscribed");

    const unsubscribed = await sendAndReceive(ws, {
      protocolVersion: 1,
      type: "unsubscribe",
    });
    assert.deepEqual(unsubscribed, {
      protocolVersion: 1,
      type: "unsubscribed",
      matchId: "demo",
    });
    assert.equal([...context.gateway.registry.values()][0].state, "connected");

    ws.close();
    await once(ws, "close");
    await waitFor(() => context.gateway.registry.size === 0);
    assert.equal(context.gateway.registry.size, 0);
  } finally {
    ws.terminate();
    await stopGateway(context);
  }
});

test("malformed, unsupported and unknown-match frames return structured errors", async () => {
  const context = await startGateway(async (matchId) =>
    matchId === "demo"
      ? {
          matchId: "demo",
          currentBallSeq: 0,
          currentChatSeq: 0,
        }
      : null,
  );
  const ws = await connect(context.url);

  try {
    ws.send("{");
    let [message] = await once(ws, "message");
    assert.equal(JSON.parse(message.toString("utf8")).code, "INVALID_JSON");

    const unsupported = await sendAndReceive(ws, {
      protocolVersion: 99,
      type: "subscribe",
      matchId: "demo",
      lastBallSeq: 0,
      lastChatSeq: 0,
    });
    assert.equal(unsupported.code, "UNSUPPORTED_PROTOCOL_VERSION");

    const unknownField = await sendAndReceive(ws, {
      protocolVersion: 1,
      type: "subscribe",
      matchId: "demo",
      lastBallSeq: 0,
      lastChatSeq: 0,
      unexpected: true,
    });
    assert.equal(unknownField.code, "INVALID_FRAME");

    const unknown = await sendAndReceive(ws, {
      protocolVersion: 1,
      type: "subscribe",
      matchId: "missing",
      lastBallSeq: 0,
      lastChatSeq: 0,
    });
    assert.equal(unknown.code, "MATCH_NOT_FOUND");
  } finally {
    ws.terminate();
    await stopGateway(context);
  }
});

test("versioned ping frames receive a pong response", async () => {
  const context = await startGateway(async () => ({
    matchId: "demo",
    currentBallSeq: 0,
    currentChatSeq: 0,
  }));
  const client = await connect(context.url);

  try {
    const pong = await sendAndReceive(client, {
      protocolVersion: 1,
      type: "ping",
      clientTime: "2026-12-27T00:00:00.000Z",
    });

    assert.equal(pong.protocolVersion, 1);
    assert.equal(pong.type, "pong");
    assert.equal(Number.isNaN(Date.parse(pong.serverTime)), false);
  } finally {
    client.terminate();
    await stopGateway(context);
  }
});

test("connection and subscription limits are enforced", async () => {
  const context = await startGateway(
    async () => ({
      matchId: "demo",
      currentBallSeq: 0,
      currentChatSeq: 0,
    }),
    { maxConnections: 1 },
  );
  const first = await connect(context.url);

  try {
    const subscribed = await sendAndReceive(first, {
      protocolVersion: 1,
      type: "subscribe",
      matchId: "demo",
      lastBallSeq: 0,
      lastChatSeq: 0,
    });
    assert.equal(subscribed.type, "subscribed");

    const duplicate = await sendAndReceive(first, {
      protocolVersion: 1,
      type: "subscribe",
      matchId: "demo",
      lastBallSeq: 0,
      lastChatSeq: 0,
    });
    assert.equal(duplicate.code, "SUBSCRIPTION_LIMIT");

    const second = await connect(context.url);
    const [closeCode] = await once(second, "close");
    assert.equal(closeCode, 1013);
  } finally {
    first.terminate();
    await stopGateway(context);
  }
});

test("committed delivery dispatch reaches only matching subscribed clients", async () => {
  const context = await startGateway(async (matchId) => ({
    matchId,
    currentBallSeq: 0,
    currentChatSeq: 0,
  }));
  const demo = await connect(context.url);
  const other = await connect(context.url);
  const unsubscribed = await connect(context.url);

  try {
    await sendAndReceive(demo, {
      protocolVersion: 1,
      type: "subscribe",
      matchId: "demo",
      lastBallSeq: 0,
      lastChatSeq: 0,
    });
    await sendAndReceive(other, {
      protocolVersion: 1,
      type: "subscribe",
      matchId: "other",
      lastBallSeq: 0,
      lastChatSeq: 0,
    });

    const dispatch = context.gateway.dispatch({
      eventType: "DeliveryAccepted",
      payload: {
        eventId: "event-1",
        eventVersion: 1,
        publicMatchId: "demo",
        deliveryId: "delivery-1",
        ballSeq: 1,
        cycleId: "cycle-1",
        inningsId: "innings-1",
        delivery: {
          overNumber: 1,
          attemptNumber: 1,
          strikerId: "batter-1",
          nonStrikerId: "batter-2",
          bowlerId: "bowler-1",
          batterRuns: 4,
          extras: [],
          totalRuns: 4,
          isLegal: true,
          dismissal: null,
          incident: null,
        },
        score: {
          runs: 4,
          wickets: 0,
          legalBalls: 1,
          target: null,
          status: "LIVE",
          strikerId: "batter-1",
          nonStrikerId: "batter-2",
          bowlerId: "bowler-1",
        },
      },
    });

    const result = await dispatch;
    assert.equal(result.deliveredTo, 1);
    const [message] = await once(demo, "message");
    const frame = JSON.parse(message.toString("utf8"));
    assert.equal(frame.type, "delivery");
    assert.equal(frame.matchId, "demo");
    assert.equal(frame.ballSeq, 1);
    assert.equal(frame.score.runs, 4);

    const duplicateDispatch = await context.gateway.dispatch({
      eventType: "DeliveryAccepted",
      payload: {
        eventId: "event-1",
        eventVersion: 1,
        publicMatchId: "demo",
        deliveryId: "delivery-1",
        ballSeq: 1,
        cycleId: "cycle-1",
        inningsId: "innings-1",
        delivery: {
          overNumber: 1,
          attemptNumber: 1,
          strikerId: "batter-1",
          nonStrikerId: "batter-2",
          bowlerId: "bowler-1",
          batterRuns: 4,
          extras: [],
          totalRuns: 4,
          isLegal: true,
          dismissal: null,
          incident: null,
        },
        score: {
          runs: 4,
          wickets: 0,
          legalBalls: 1,
          target: null,
          status: "LIVE",
        },
      },
    });
    assert.equal(duplicateDispatch.deliveredTo, 0);
    const duplicateUnexpected = await Promise.race([
      once(demo, "message").then(() => true),
      new Promise((resolve) => setTimeout(() => resolve(false), 50)),
    ]);
    assert.equal(duplicateUnexpected, false);

    const unexpected = await Promise.race([
      once(other, "message").then(() => true),
      new Promise((resolve) => setTimeout(() => resolve(false), 50)),
    ]);
    assert.equal(unexpected, false);

    const unsubscribedUnexpected = await Promise.race([
      once(unsubscribed, "message").then(() => true),
      new Promise((resolve) => setTimeout(() => resolve(false), 50)),
    ]);
    assert.equal(unsubscribedUnexpected, false);
  } finally {
    demo.terminate();
    other.terminate();
    unsubscribed.terminate();
    await stopGateway(context);
  }
});

test("delivery frame exposes only canonical public fields", () => {
  const frame = createDeliveryFrame({
    eventType: "DeliveryAccepted",
    payload: {
      eventId: "event-1",
      eventVersion: 1,
      publicMatchId: "demo",
      deliveryId: "delivery-1",
      ballSeq: 1,
      cycleId: "cycle-1",
      inningsId: "innings-1",
      delivery: {
        overNumber: 1,
        attemptNumber: 1,
        strikerId: "batter-1",
        nonStrikerId: "batter-2",
        bowlerId: "bowler-1",
        batterRuns: 4,
        extras: [],
        totalRuns: 4,
        isLegal: true,
        dismissal: null,
        incident: null,
      },
      score: {
        runs: 4,
        wickets: 0,
        legalBalls: 1,
        target: null,
        status: "LIVE",
      },
      rawDatabaseRecord: "must not be exposed",
    },
  });

  assert.equal(frame.type, "delivery");
  assert.equal(frame.matchId, "demo");
  assert.equal(frame.seq, 1);
  assert.equal(frame.ballSeq, frame.seq);
  assert.equal(frame.score.runs, 4);
  assert.equal("rawDatabaseRecord" in frame, false);
  assert.equal("matchId" in frame.delivery, false);
});

test("concurrent same-match dispatches reach the client in sequence order", async () => {
  let delayed = false;
  const context = await startGateway(
    async (matchId) => ({
      matchId,
      currentBallSeq: 0,
      currentChatSeq: 0,
    }),
    {
      sendFrameImpl: async (ws, frame) => {
        if (frame.type === "delivery" && !delayed) {
          delayed = true;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        ws.send(JSON.stringify(frame));
      },
    },
  );
  const client = await connect(context.url);

  try {
    await sendAndReceive(client, {
      protocolVersion: 1,
      type: "subscribe",
      matchId: "demo",
      lastBallSeq: 0,
      lastChatSeq: 0,
    });

    const dispatches = [10, 11, 12].map((seq) =>
      context.gateway.dispatch(deliveryEvent(seq)),
    );
    const received = [];
    const onMessage = (message) =>
      received.push(JSON.parse(message.toString("utf8")));
    client.on("message", onMessage);
    await waitFor(() => received.length === 3);
    client.off("message", onMessage);
    await Promise.all(dispatches);

    assert.deepEqual(
      received.map((frame) => frame.ballSeq),
      [10, 11, 12],
    );
  } finally {
    client.terminate();
    await stopGateway(context);
  }
});

test("event deduplication memory is bounded for long-lived subscriptions", async () => {
  const context = await startGateway(
    async (matchId) => ({
      matchId,
      currentBallSeq: 0,
      currentChatSeq: 0,
    }),
    { maxTrackedEventIds: 2 },
  );
  const client = await connect(context.url);

  try {
    await sendAndReceive(client, {
      protocolVersion: 1,
      type: "subscribe",
      matchId: "demo",
      lastBallSeq: 0,
      lastChatSeq: 0,
    });

    await Promise.all([1, 2, 3].map((seq) =>
      context.gateway.dispatch(deliveryEvent(seq)),
    ));

    const connection = [...context.gateway.registry.values()][0];
    assert.equal(connection.deliveredEventIds.size, 2);
    assert.equal(connection.deliveredEventIds.has("event-1"), false);
    assert.equal(connection.deliveredEventIds.has("event-3"), true);
  } finally {
    client.terminate();
    await stopGateway(context);
  }
});


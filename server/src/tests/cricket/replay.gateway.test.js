import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import { WebSocket } from "ws";

import { createWebSocketGateway } from "../../modules/realtime/index.js";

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

async function startGateway({ matchLookup, replayLookup, ...options }) {
  const server = http.createServer();
  const gateway = createWebSocketGateway({
    server,
    matchLookup,
    replayLookup,
    logger: { info() {}, error() {} },
    ...options,
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    gateway,
    server,
    url: `ws://127.0.0.1:${server.address().port}/ws`,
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

async function stop(context) {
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
      throw new Error("Timed out waiting for replay frames.");
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

test("replay drains buffered live events before switching to live", async () => {
  const context = await startGateway({
    matchLookup: async () => ({
      matchId: "demo",
      currentBallSeq: 105,
      currentChatSeq: 0,
    }),
    replayLookup: async (matchId, { afterSeq, throughSeq }) => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return {
        events: Array.from(
          { length: throughSeq - afterSeq },
          (_, index) => deliveryEvent(afterSeq + index + 1),
        ),
        oldestBallSeq: afterSeq + 1,
      };
    },
  });

  const client = await connect(context.url);

  try {
    const subscribed = await sendAndReceive(client, {
      protocolVersion: 1,
      type: "subscribe",
      matchId: "demo",
      lastBallSeq: 100,
      lastChatSeq: 0,
    });

    assert.equal(subscribed.currentBallSeq, 105);

    const received = [];
    const onMessage = (message) =>
      received.push(JSON.parse(message.toString("utf8")));
    client.on("message", onMessage);

    const dispatches = [105, 106].map((seq) =>
      context.gateway.dispatch(deliveryEvent(seq)),
    );
    await waitFor(() => received.length === 6);
    await Promise.all(dispatches);
    client.off("message", onMessage);

    assert.deepEqual(
      received.map((frame) => frame.ballSeq),
      [101, 102, 103, 104, 105, 106],
    );
    assert.equal(received.every((frame) => frame.replay === true), true);
  } finally {
    client.terminate();
    await stop(context);
  }
});

test("replay drains events added while the buffered batch is being sent", async () => {
  let startReplay;
  let releaseReplay;
  const replayStarted = new Promise((resolve) => {
    startReplay = resolve;
  });
  const replayGate = new Promise((resolve) => {
    releaseReplay = resolve;
  });
  let startDrain;
  let releaseDrain;
  const drainStarted = new Promise((resolve) => {
    startDrain = resolve;
  });
  const drainGate = new Promise((resolve) => {
    releaseDrain = resolve;
  });

  const context = await startGateway({
    matchLookup: async () => ({
      matchId: "demo",
      currentBallSeq: 2,
      currentChatSeq: 0,
    }),
    replayLookup: async () => {
      startReplay();
      await replayGate;
      return {
        events: [deliveryEvent(1), deliveryEvent(2)],
        oldestBallSeq: 1,
      };
    },
    sendFrameImpl: async (ws, frame) => {
      if (frame.type === "delivery" && frame.ballSeq === 3) {
        startDrain();
        await drainGate;
      }
      ws.send(JSON.stringify(frame));
    },
  });
  const client = await connect(context.url);

  try {
    const received = [];
    client.on("message", (message) =>
      received.push(JSON.parse(message.toString("utf8"))),
    );
    client.send(JSON.stringify({
      protocolVersion: 1,
      type: "subscribe",
      matchId: "demo",
      lastBallSeq: 0,
      lastChatSeq: 0,
    }));
    await waitFor(() => received.length === 1);
    await replayStarted;

    const firstBufferedDispatch = context.gateway.dispatch(deliveryEvent(3));
    await firstBufferedDispatch;
    releaseReplay();
    await drainStarted;

    await context.gateway.dispatch(deliveryEvent(4));
    releaseDrain();
    await waitFor(() => received.filter((frame) => frame.type === "delivery").length === 4);

    assert.deepEqual(
      received
        .filter((frame) => frame.type === "delivery")
        .map((frame) => frame.ballSeq),
      [1, 2, 3, 4],
    );
  } finally {
    client.terminate();
    await stop(context);
  }
});

test("expired cursor receives resync_required", async () => {
  const context = await startGateway({
    matchLookup: async () => ({
      matchId: "demo",
      currentBallSeq: 105,
      currentChatSeq: 0,
    }),
    replayLookup: async () => ({
      events: [],
      oldestBallSeq: 101,
    }),
  });
  const client = await connect(context.url);

  try {
    const received = [];
    client.on("message", (message) =>
      received.push(JSON.parse(message.toString("utf8"))),
    );
    client.send(JSON.stringify({
      protocolVersion: 1,
      type: "subscribe",
      matchId: "demo",
      lastBallSeq: 99,
      lastChatSeq: 0,
    }));
    await waitFor(() => received.length === 2);
    const subscribed = received[0];
    assert.equal(subscribed.currentBallSeq, 105);

    const resync = received[1];
    assert.equal(resync.type, "resync_required");
    assert.equal(resync.reason, "CURSOR_EXPIRED");
  } finally {
    client.terminate();
    await stop(context);
  }
});

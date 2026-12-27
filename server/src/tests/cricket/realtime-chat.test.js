import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import { WebSocket } from "ws";

import {
  createChatFrame,
  createCommentaryFrame,
  createWebSocketGateway,
} from "../../modules/realtime/index.js";
import {
  persistChatMessage,
  persistAcceptedCommentary,
} from "../../modules/match/index.js";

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

function commentaryEvent(seq) {
  return {
    eventType: "CommentaryAccepted",
    payload: {
      eventId: `commentary-event-${seq}`,
      eventVersion: 1,
      publicMatchId: "demo",
      commentaryId: `commentary-${seq}`,
      deliveryId: `delivery-${seq}`,
      deliverySeq: seq,
      content: `commentary-${seq}`,
    },
  };
}

async function startGateway({
  matchLookup = async () => ({
    matchId: "demo",
    currentBallSeq: 0,
    currentChatSeq: 0,
  }),
  chatReplayLookup,
  commentaryReplayLookup,
} = {}) {
  const server = http.createServer();
  const gateway = createWebSocketGateway({
    server,
    matchLookup,
    chatReplayLookup,
    commentaryReplayLookup,
    logger: { info() {}, error() {} },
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

async function stop(context) {
  await context.gateway.close();
  await new Promise((resolve, reject) => {
    context.server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

test("chat and commentary frames expose canonical public fields", () => {
  const chat = createChatFrame(chatEvent(45));
  const commentary = createCommentaryFrame(commentaryEvent(121));

  assert.equal(chat.type, "chat_message");
  assert.equal(chat.chatSeq, 45);
  assert.equal(chat.matchId, "demo");
  assert.equal(commentary.type, "commentary");
  assert.equal(commentary.deliverySeq, 121);
  assert.equal(commentary.deliveryId, "delivery-121");
});

test("approved chat and persisted commentary reach matching subscribers", async () => {
  const context = await startGateway();
  const client = await connect(context.url);

  try {
    client.send(
      JSON.stringify({
        protocolVersion: 1,
        type: "subscribe",
        matchId: "demo",
        lastBallSeq: 0,
        lastChatSeq: 0,
        lastCommentarySeq: 0,
      }),
    );
    await once(client, "message");

    const received = [];
    client.on("message", (message) =>
      received.push(JSON.parse(message.toString("utf8"))),
    );
    await context.gateway.dispatch(chatEvent(1));
    await context.gateway.dispatch(commentaryEvent(121));
    await new Promise((resolve) => {
      const check = () => {
        if (received.length === 2) resolve();
        else setTimeout(check, 5);
      };
      check();
    });
    const chat = received[0];
    const commentary = received[1];

    assert.equal(chat.type, "chat_message");
    assert.equal(chat.chatSeq, 1);
    assert.equal(commentary.type, "commentary");
    assert.equal(commentary.deliverySeq, 121);
  } finally {
    client.terminate();
    await stop(context);
  }
});

test("chat events are delivered only to subscribers of the matching match", async () => {
  const context = await startGateway({
    matchLookup: async (matchId) => ({
      matchId,
      currentBallSeq: 0,
      currentChatSeq: 0,
    }),
  });
  const demo = await connect(context.url);
  const other = await connect(context.url);

  try {
    const demoMessages = [];
    const otherMessages = [];
    demo.on("message", (message) =>
      demoMessages.push(JSON.parse(message.toString("utf8"))),
    );
    other.on("message", (message) =>
      otherMessages.push(JSON.parse(message.toString("utf8"))),
    );
    const demoSubscribed = once(demo, "message");
    const otherSubscribed = once(other, "message");
    for (const [client, matchId] of [[demo, "demo"], [other, "other"]]) {
      client.send(JSON.stringify({
        protocolVersion: 1,
        type: "subscribe",
        matchId,
        lastBallSeq: 0,
        lastChatSeq: 0,
      }));
    }
    await Promise.all([demoSubscribed, otherSubscribed]);

    await context.gateway.dispatch(chatEvent(1));
    await new Promise((resolve, reject) => {
      const deadline = Date.now() + 1000;
      const check = () => {
        if (demoMessages.some((frame) => frame.type === "chat_message")) {
          resolve();
        } else if (Date.now() >= deadline) {
          reject(new Error("Timed out waiting for the matching chat subscriber."));
        } else {
          setTimeout(check, 5);
        }
      };
      check();
    });

    assert.equal(demoMessages.filter((frame) => frame.type === "chat_message").length, 1);
    assert.equal(otherMessages.some((frame) => frame.type === "chat_message"), false);
  } finally {
    demo.terminate();
    other.terminate();
    await stop(context);
  }
});

test("removed chat persists without publishing and generated commentary publishes", async () => {
  const outboxEvents = [];
  const chatDb = {
    $transaction: async (callback) =>
      callback({
        match: {
          findUnique: async () => ({ id: "match-1", publicId: "demo" }),
        },
        user: {
          findUnique: async () => ({ id: "user-1" }),
        },
        $executeRaw: async () => {},
        $queryRaw: async () => [{ seq: 45 }],
        chatMessage: {
          findMany: async () => [],
          create: async ({ data }) => ({
            id: "chat-1",
            ...data,
            createdAt: new Date("2026-12-27T00:00:00Z"),
          }),
        },
        outboxEvent: {
          create: async ({ data }) => {
            outboxEvents.push(data);
            return data;
          },
        },
      }),
  };

  const removed = await persistChatMessage(
    {
      matchId: "match-1",
      userId: "user-1",
      content: "removed",
      status: "REMOVED",
    },
    chatDb,
  );
  assert.equal(removed.eventPublished, false);
  assert.equal(outboxEvents.length, 0);

  let storedCommentary = null;
  const commentaryDb = {
    $transaction: async (callback) =>
      callback({
        delivery: {
          findUnique: async () => ({
            id: "delivery-121",
            matchId: "match-1",
            seq: 121,
            match: { publicId: "demo" },
          }),
        },
        commentary: {
          findUnique: async () => storedCommentary,
          upsert: async ({ create, update }) => {
            storedCommentary = storedCommentary
              ? { ...storedCommentary, ...update }
              : { id: "commentary-1", ...create };
            return storedCommentary;
          },
        },
        outboxEvent: {
          create: async ({ data }) => {
            outboxEvents.push(data);
            return data;
          },
        },
      }),
  };

  const commentary = await persistAcceptedCommentary(
    {
      deliveryId: "delivery-121",
      content: "A boundary catch.",
      status: "GENERATED",
    },
    commentaryDb,
  );
  assert.equal(commentary.eventPublished, true);
  assert.equal(outboxEvents[0].eventType, "CommentaryAccepted");
  assert.equal(outboxEvents[0].id, "commentary-1");
  assert.equal(outboxEvents[0].payload.eventId, "commentary-1");

  const retried = await persistAcceptedCommentary(
    {
      deliveryId: "delivery-121",
      content: "A revised retry result.",
      status: "GENERATED",
    },
    commentaryDb,
  );
  assert.equal(retried.eventPublished, false);
  assert.equal(retried.commentary.content, "A boundary catch.");
  assert.equal(outboxEvents.length, 1);

  const lateFailure = await persistAcceptedCommentary(
    {
      deliveryId: "delivery-121",
      status: "FAILED",
      errorMessage: "provider error",
    },
    commentaryDb,
  );
  assert.equal(lateFailure.commentary.status, "GENERATED");
  assert.equal(outboxEvents.length, 1);
});

test("chat and commentary replay use independent cursors", async () => {
  const context = await startGateway({
    matchLookup: async () => ({
      matchId: "demo",
      currentBallSeq: 0,
      currentChatSeq: 45,
      currentCommentarySeq: 121,
    }),
    chatReplayLookup: async (matchId, { afterSeq, throughSeq }) => ({
      events: Array.from(
        { length: throughSeq - afterSeq },
        (_, index) => chatEvent(afterSeq + index + 1),
      ),
    }),
    commentaryReplayLookup: async () => ({
      events: [commentaryEvent(121)],
    }),
  });

  const client = await connect(context.url);

  try {
    const received = [];
    client.on("message", (message) =>
      received.push(JSON.parse(message.toString("utf8"))),
    );
    client.send(
      JSON.stringify({
        protocolVersion: 1,
        type: "subscribe",
        matchId: "demo",
        lastBallSeq: 0,
        lastChatSeq: 0,
        lastCommentarySeq: 0,
      }),
    );

    await new Promise((resolve, reject) => {
      const deadline = Date.now() + 1000;
      const check = () => {
        if (received.length === 47) resolve();
        else if (received.length > 47) resolve();
        else if (Date.now() >= deadline) {
          reject(new Error(`Received ${received.length} frames.`));
        } else setTimeout(check, 5);
      };
      check();
    });

    assert.equal(received[0].type, "subscribed");
    assert.equal(received[0].currentCommentarySeq, 121);
    assert.equal(
      received.filter((frame) => frame.type === "chat_message").length,
      45,
    );
    assert.equal(
      received.filter((frame) => frame.type === "commentary").length,
      1,
    );
  } finally {
    client.terminate();
    await stop(context);
  }
});

test("commentary replay includes late commentary at an already-seen delivery cursor", async () => {
  const replayRanges = [];
  const context = await startGateway({
    matchLookup: async () => ({
      matchId: "demo",
      currentBallSeq: 0,
      currentChatSeq: 0,
      currentCommentarySeq: 10,
    }),
    commentaryReplayLookup: async (matchId, range) => {
      replayRanges.push(range);
      return {
        events: [commentaryEvent(8), commentaryEvent(10)],
      };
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
      lastCommentarySeq: 10,
    }));
    await new Promise((resolve, reject) => {
      const deadline = Date.now() + 1000;
      const check = () => {
        if (received.length === 3) resolve();
        else if (Date.now() >= deadline) reject(new Error("Timed out waiting for commentary replay."));
        else setTimeout(check, 5);
      };
      check();
    });

    assert.deepEqual(replayRanges, [{ afterSeq: 0, throughSeq: 10 }]);
    assert.deepEqual(
      received.slice(1).map((frame) => frame.deliverySeq),
      [8, 10],
    );
    assert.equal(received.slice(1).every((frame) => frame.replay), true);
  } finally {
    client.terminate();
    await stop(context);
  }
});

test("failed chat replay releases the subscription so it can be retried", async () => {
  let lookupCount = 0;
  const context = await startGateway({
    matchLookup: async () => ({
      matchId: "demo",
      currentBallSeq: 0,
      currentChatSeq: 1,
    }),
    chatReplayLookup: async () => {
      lookupCount += 1;
      if (lookupCount === 1) throw new Error("temporary database failure");
      return { events: [chatEvent(1)] };
    },
  });
  const client = await connect(context.url);

  try {
    const received = [];
    client.on("message", (message) =>
      received.push(JSON.parse(message.toString("utf8"))),
    );
    const subscribe = JSON.stringify({
      protocolVersion: 1,
      type: "subscribe",
      matchId: "demo",
      lastBallSeq: 0,
      lastChatSeq: 0,
    });

    client.send(subscribe);
    await new Promise((resolve, reject) => {
      const deadline = Date.now() + 1000;
      const check = () => {
        if (received.length >= 2) resolve();
        else if (Date.now() >= deadline) reject(new Error("Timed out waiting for failed replay response."));
        else setTimeout(check, 5);
      };
      check();
    });
    assert.equal(received[1].code, "CHAT_REPLAY_LOOKUP_FAILED");

    client.send(subscribe);
    await new Promise((resolve, reject) => {
      const deadline = Date.now() + 1000;
      const check = () => {
        if (received.length >= 4) resolve();
        else if (Date.now() >= deadline) reject(new Error("Timed out waiting for replay retry."));
        else setTimeout(check, 5);
      };
      check();
    });
    assert.deepEqual(received.slice(2).map((frame) => frame.type), ["subscribed", "chat_message"]);
    assert.equal(received[3].chatSeq, 1);
  } finally {
    client.terminate();
    await stop(context);
  }
});

test("chat cursor ahead triggers resync_required", async () => {
  const context = await startGateway({
    matchLookup: async () => ({
      matchId: "demo",
      currentBallSeq: 0,
      currentChatSeq: 45,
      currentCommentarySeq: 121,
    }),
  });
  const client = await connect(context.url);

  try {
    const received = [];
    client.on("message", (message) =>
      received.push(JSON.parse(message.toString("utf8"))),
    );
    client.send(
      JSON.stringify({
        protocolVersion: 1,
        type: "subscribe",
        matchId: "demo",
        lastBallSeq: 0,
        lastChatSeq: 46,
        lastCommentarySeq: 0,
      }),
    );

    await new Promise((resolve) => {
      const check = () => {
        if (received.length === 2) resolve();
        else setTimeout(check, 5);
      };
      check();
    });

    assert.equal(received[0].type, "subscribed");
    assert.equal(received[1].type, "resync_required");
    assert.equal(received[1].reason, "CURSOR_AHEAD");
  } finally {
    client.terminate();
    await stop(context);
  }
});

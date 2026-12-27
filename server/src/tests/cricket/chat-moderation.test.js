import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";

import { createApp } from "../../app.js";
import prisma from "../../lib/prisma.js";
import { chatController } from "../../modules/match/controllers/chat.controller.js";
import { signAccessToken } from "../../modules/auth/services/jwt.service.js";
import {
  ChatModerationUnavailableError,
  createChatModerator,
} from "../../modules/match/services/chatModeration.service.js";
import {
  consumeChatRateLimit,
  ChatRateLimitError,
  getChatHistory,
} from "../../modules/match/services/chat.service.js";

test("chat history is match-specific, ascending, approved-only and paginated", async () => {
  const calls = [];
  const db = {
    match: {
      findUnique: async ({ where }) => (
        where.publicId === "demo"
          ? { id: "match-1", publicId: "demo" }
          : null
      ),
    },
    chatMessage: {
      findMany: async (options) => {
        calls.push(options);
        return [
          {
            id: "chat-2",
            messageSeq: 2,
            userId: "user-1",
            content: "second",
            createdAt: new Date("2026-12-27T12:00:02.000Z"),
            user: { id: "user-1", name: "Fan" },
          },
          {
            id: "chat-3",
            messageSeq: 3,
            userId: "user-2",
            content: "third",
            createdAt: new Date("2026-12-27T12:00:03.000Z"),
            user: { id: "user-2", name: "Other Fan" },
          },
        ];
      },
    },
  };

  const history = await getChatHistory("demo", { since: 1, limit: 1 }, db);
  assert.equal(history.messages.length, 1);
  assert.equal(history.messages[0].chatSeq, 2);
  assert.equal(history.nextCursor, 2);
  assert.equal(history.hasMore, true);
  assert.equal(calls[0].where.matchId, "match-1");
  assert.deepEqual(calls[0].where.messageSeq, { gt: 1 });
  assert.deepEqual(calls[0].orderBy, { messageSeq: "asc" });
  assert.equal(calls[0].take, 2);

  await assert.rejects(
    () => getChatHistory("missing", { since: 0, limit: 50 }, db),
    (error) => error.code === "MATCH_NOT_FOUND",
  );
});

test("shared chat rate-limit state allows five attempts and blocks the sixth", async () => {
  const attempts = [];
  const now = new Date("2026-12-27T12:00:00.000Z");
  const db = {
    chatRateLimitAttempt: {},
    $transaction: async (callback) => callback({
      $executeRaw: async () => {},
      $queryRaw: async (strings) => {
        assert.match(strings.join(""), /clock_timestamp\(\)/);
        return [{ now }];
      },
      chatRateLimitAttempt: {
        deleteMany: async ({ where }) => {
          const cutoff = where.attemptedAt.lte.getTime();
          for (let index = attempts.length - 1; index >= 0; index -= 1) {
            if (attempts[index].userId === where.userId &&
                attempts[index].attemptedAt.getTime() <= cutoff) {
              attempts.splice(index, 1);
            }
          }
        },
        findMany: async ({ where }) => attempts
          .filter((attempt) => attempt.userId === where.userId)
          .map((attempt) => ({ attemptedAt: attempt.attemptedAt })),
        create: async ({ data }) => {
          attempts.push({ ...data, attemptedAt: data.attemptedAt });
          return data;
        },
      },
    }),
  };

  for (let index = 0; index < 5; index += 1) {
    await consumeChatRateLimit("user-a", db);
  }
  await assert.rejects(
    () => consumeChatRateLimit("user-a", db),
    (error) => error instanceof ChatRateLimitError &&
      error.code === "CHAT_RATE_LIMITED" &&
      error.status === 429 &&
      error.retryAfterSeconds > 0,
  );

  await consumeChatRateLimit("user-b", db);
  assert.equal(attempts.filter((attempt) => attempt.userId === "user-a").length, 5);
  assert.equal(attempts.filter((attempt) => attempt.userId === "user-b").length, 1);
});

test("moderator sends one message and accepts only a boolean decision", async () => {
  let request;
  const moderate = createChatModerator({
    apiKey: "test-key",
    fetchImpl: async (url, options) => {
      request = { url, options };
      return { ok: true, json: async () => ({ results: [{ flagged: false }] }) };
    },
  });
  assert.deepEqual(await moderate("hello"), { flagged: false });
  assert.equal(request.url, "https://api.openai.com/v1/moderations");
  assert.equal(request.options.headers.Authorization, "Bearer test-key");
  assert.deepEqual(JSON.parse(request.options.body), {
    model: "omni-moderation-latest",
    input: "hello",
  });
});

test("moderator fails closed for missing credentials, provider failures and malformed responses", async () => {
  const cases = [
    { apiKey: null, reason: "not_configured" },
    { fetchImpl: async () => ({ ok: false }), reason: "provider_error" },
    { fetchImpl: async () => { throw new Error("private provider details"); }, reason: "network_error" },
    { fetchImpl: async () => ({ ok: true, json: async () => { throw new Error("invalid JSON"); } }), reason: "invalid_response" },
    { fetchImpl: async () => ({ ok: true, json: async () => ({ results: [{ flagged: "false" }] }) }), reason: "invalid_response" },
    { fetchImpl: async () => ({ ok: true, json: async () => ({ results: [] }) }), reason: "invalid_response" },
  ];
  for (const { reason, ...options } of cases) {
    const moderate = createChatModerator({ apiKey: "test-key", ...options });
    await assert.rejects(() => moderate("private chat"), (error) => {
      assert.ok(error instanceof ChatModerationUnavailableError);
      assert.equal(error.reason, reason);
      assert.doesNotMatch(error.message, /private chat|private provider details|test-key/);
      return true;
    });
  }
});

test("moderator aborts timed-out requests", async () => {
  const moderate = createChatModerator({
    apiKey: "test-key",
    timeoutMs: 10,
    fetchImpl: async (_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    }),
  });
  await assert.rejects(
    () => moderate("hello"),
    (error) => error instanceof ChatModerationUnavailableError && error.reason === "timeout",
  );
});

function fakeDatabase() {
  const state = { messages: [], outbox: [], nextSeq: 1, locked: false, txRecent: null };
  const tx = {
    match: { findUnique: async () => ({ id: "match-1", publicId: "demo" }) },
    user: { findUnique: async () => ({ id: "user-1" }) },
    $executeRaw: async (strings, ...values) => {
      assert.match(strings.join("?"), /pg_advisory_xact_lock/);
      assert.equal(values[1], "user-1");
      state.locked = true;
    },
    $queryRaw: async () => {
      assert.equal(state.locked, true);
      return [{ seq: state.nextSeq++ }];
    },
    chatMessage: {
      findMany: async ({ where }) => {
        assert.equal(state.locked, true);
        assert.equal(where.userId, "user-1");
        assert.equal(where.matchId, undefined);
        return state.txRecent ?? state.messages;
      },
      create: async ({ data }) => {
        const message = { id: `chat-${state.nextSeq}`, ...data, createdAt: new Date() };
        state.messages.push(message);
        return message;
      },
    },
    outboxEvent: { create: async ({ data }) => state.outbox.push(data) },
  };
  return {
    state,
    match: { findUnique: async ({ where }) => where.publicId === "demo" ? { id: "match-1" } : null },
    chatMessage: { findMany: async () => state.messages },
    $transaction: async (callback) => {
      state.locked = false;
      return callback(tx);
    },
  };
}

test("chat history uses the default database when no database is injected", async (t) => {
  const originalMatchLookup = prisma.match.findUnique;
  const originalChatLookup = prisma.chatMessage.findMany;
  t.after(() => {
    prisma.match.findUnique = originalMatchLookup;
    prisma.chatMessage.findMany = originalChatLookup;
  });
  prisma.match.findUnique = async () => ({ id: "match-1" });
  prisma.chatMessage.findMany = async () => [{
    id: "chat-1",
    messageSeq: 1,
    userId: "user-1",
    content: "Hello",
    createdAt: new Date("2026-01-01T00:00:00Z"),
  }];
  let response;
  await chatController().get(
    { params: { publicId: "demo" } },
    { status: () => ({ json: (body) => { response = body; } }) },
    (error) => { throw error; },
  );
  assert.equal(response.data.messages[0].message.content, "Hello");
});

async function withChatServer(moderateChat, run) {
  const db = fakeDatabase();
  const records = [];
  const logger = {
    info: (message, data) => records.push({ message, data }),
    warn: (message, data) => records.push({ message, data }),
    error: (message, data) => records.push({ message, data }),
  };
  const server = createApp({ db, moderateChat, logger }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = `http://127.0.0.1:${server.address().port}/api/v1/matches/demo/chat`;
  const fan = signAccessToken({ id: "user-1", role: "FAN" });
  const admin = signAccessToken({ id: "user-1", role: "ADMIN" });
  const send = async (content, token = fan, target = url) => {
    const response = await fetch(target, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ content }),
    });
    return { status: response.status, body: await response.json() };
  };
  try {
    await run({ db, records, send, admin, url });
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

test("only approved chat is persisted and published", async () => {
  const decisions = [{ flagged: true }, { flagged: false }];
  const seen = [];
  const moderate = createChatModerator({
    apiKey: "test-key",
    fetchImpl: async (_url, options) => {
      seen.push(JSON.parse(options.body).input);
      return { ok: true, json: async () => ({ results: [decisions.shift()] }) };
    },
  });
  await withChatServer(moderate, async ({ db, send }) => {
    const rejected = await send("reject me");
    assert.equal(rejected.status, 422);
    assert.equal(rejected.body.error.code, "MODERATION_REJECTED");
    assert.equal(db.state.messages.length, 0);
    assert.equal(db.state.outbox.length, 0);
    assert.equal(db.state.nextSeq, 1);

    const accepted = await send("  hello  ");
    assert.equal(accepted.status, 201);
    assert.equal(accepted.body.data.chatSeq, 1);
    assert.equal(db.state.messages[0].content, "hello");
    assert.equal(db.state.outbox[0].eventType, "ChatMessageAccepted");
    assert.equal(accepted.body.data.chatMessageId, db.state.messages[0].id);
    assert.equal(accepted.body.data.message.id, db.state.messages[0].id);
    assert.ok(accepted.body.data.message.createdAt);
    assert.deepEqual(seen, ["reject me", "hello"]);
  });
});

test("chat submission accepts the text field from the epic contract", async () => {
  await withChatServer(async () => ({ flagged: false }), async ({ send, url }) => {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${signAccessToken({ id: "user-1", role: "FAN" })}`,
      },
      body: JSON.stringify({ text: "  hello from text  " }),
    });
    const body = await response.json();
    assert.equal(response.status, 201);
    assert.equal(body.data.chatSeq, 1);
    assert.equal(body.data.message.content, "hello from text");
  });
});

test("chat supports the SRS unversioned submission and history paths", async () => {
  await withChatServer(async () => ({ flagged: false }), async ({ url }) => {
    const endpoint = url.replace("/api/v1", "/api");
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${signAccessToken({ id: "user-1", role: "FAN" })}`,
      },
      body: JSON.stringify({ text: "  hello from the SRS route  " }),
    });
    const submitted = await response.json();
    assert.equal(response.status, 201);
    assert.equal(submitted.data.message.content, "hello from the SRS route");

    const historyResponse = await fetch(endpoint);
    const history = await historyResponse.json();
    assert.equal(historyResponse.status, 200);
    assert.equal(history.data.messages.length, 1);
    assert.equal(history.data.messages[0].message.content, "hello from the SRS route");
  });
});

test("moderation failures return 503 without saving, publishing or logging chat text", async () => {
  const cases = [
    { apiKey: null, reason: "not_configured" },
    { fetchImpl: async () => ({ ok: false }), reason: "provider_error" },
    { fetchImpl: async () => { throw new Error("private provider details"); }, reason: "network_error" },
    { fetchImpl: async () => ({ ok: true, json: async () => ({}) }), reason: "invalid_response" },
    {
      timeoutMs: 10,
      fetchImpl: async (_url, { signal }) => new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      }),
      reason: "timeout",
    },
  ];
  for (const { reason, ...options } of cases) {
    const moderate = createChatModerator({ apiKey: "test-key", ...options });
    await withChatServer(moderate, async ({ db, records, send }) => {
      const result = await send("private chat text");
      assert.equal(result.status, 503);
      assert.equal(result.body.error.code, "DEPENDENCY_UNAVAILABLE");
      assert.equal(db.state.messages.length, 0);
      assert.equal(db.state.outbox.length, 0);
      assert.equal(db.state.nextSeq, 1);
      assert.ok(records.some((entry) => entry.data?.reason === reason));
      assert.doesNotMatch(JSON.stringify(records), /private chat text|private provider details|test-key/);
    });
  }
});

test("authentication, validation and rate limits run before moderation", async () => {
  let calls = 0;
  await withChatServer(async () => { calls++; return { flagged: false }; }, async ({ db, send, admin, url }) => {
    assert.equal((await send("hello", null)).status, 401);
    assert.equal((await send(" ", null)).status, 401);
    assert.equal((await send(" ", undefined)).status, 400);
    assert.equal((await send("hello", admin)).status, 403);
    assert.equal((await send("hello", undefined, url.replace("/demo/", "/missing/"))).status, 404);
    db.state.messages = Array.from({ length: 5 }, (_, id) => ({ id }));
    const limited = await send("hello");
    assert.equal(limited.status, 429);
    assert.equal(limited.body.error.code, "CHAT_RATE_LIMITED");
    assert.equal(calls, 0);
    assert.equal(db.state.outbox.length, 0);
  });
});

test("rate limit is rechecked under the transaction lock after moderation", async () => {
  await withChatServer(async () => ({ flagged: false }), async ({ db, send }) => {
    db.state.txRecent = Array.from({ length: 5 }, (_, id) => ({ id }));
    const limited = await send("hello");
    assert.equal(limited.status, 429);
    assert.equal(limited.body.error.code, "CHAT_RATE_LIMITED");
    assert.equal(db.state.locked, true);
    assert.equal(db.state.messages.length, 0);
    assert.equal(db.state.outbox.length, 0);
    assert.equal(db.state.nextSeq, 1);
  });
});

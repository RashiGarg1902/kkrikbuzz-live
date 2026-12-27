import "dotenv/config";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../../generated/prisma/client.ts";
import { config } from "../../config/index.js";
import {
  CHAT_RATE_LIMIT_WINDOW_MS,
  ChatRateLimitError,
  consumeChatRateLimit,
  persistChatMessage,
} from "../../modules/match/services/chat.service.js";

test("Epic 8 PostgreSQL chat limits attempts, allocates sequences, and rolls back outbox failures", {
  timeout: 60000,
}, async () => {
  assert.ok(process.env.TEST_DATABASE_URL, "TEST_DATABASE_URL is required");
  const testUrl = new URL(process.env.TEST_DATABASE_URL);
  const developmentUrl = new URL(config.databaseUrl);
  assert.match(testUrl.pathname, /(^|[_/-])test($|[_/-])/i);
  assert.notEqual(
    testUrl.pathname,
    developmentUrl.pathname,
    "Test and development database names must differ",
  );

  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.TEST_DATABASE_URL }),
  });
  const matchId = randomUUID();
  const userIds = Array.from({ length: 11 }, () => randomUUID());
  const publicId = `epic8-${matchId}`;
  let matchCreated = false;
  let usersCreated = false;

  try {
    await db.$connect();
    await db.match.create({ data: { id: matchId, publicId } });
    matchCreated = true;
    await db.user.createMany({
      data: userIds.map((id) => ({
        id,
        name: `Fan ${id.slice(0, 8)}`,
        email: `${id}@example.test`,
        passwordHash: "integration-test-hash",
      })),
    });
    usersCreated = true;

    const attempts = await Promise.allSettled(
      Array.from({ length: 8 }, () => consumeChatRateLimit(userIds[0], db)),
    );
    assert.equal(attempts.filter((result) => result.status === "fulfilled").length, 5);
    const blocked = attempts.filter((result) => result.status === "rejected");
    assert.equal(blocked.length, 3);
    assert.ok(blocked.every((result) => result.reason instanceof ChatRateLimitError));
    assert.equal(await db.chatRateLimitAttempt.count({ where: { userId: userIds[0] } }), 5);

    await db.chatRateLimitAttempt.updateMany({
      where: { userId: userIds[0] },
      data: {
        attemptedAt: new Date(Date.now() - CHAT_RATE_LIMIT_WINDOW_MS - 1000),
      },
    });
    await consumeChatRateLimit(userIds[0], db);
    assert.equal(await db.chatRateLimitAttempt.count({ where: { userId: userIds[0] } }), 1);
    await consumeChatRateLimit(userIds[1], db);

    const messages = await Promise.all(
      userIds.slice(2, 10).map((userId, index) =>
        persistChatMessage({
          matchId,
          userId,
          content: `integration message ${index}`,
          status: "APPROVED",
        }, db),
      ),
    );
    assert.deepEqual(
      messages.map((result) => result.message.messageSeq).sort((a, b) => a - b),
      [1, 2, 3, 4, 5, 6, 7, 8],
    );
    assert.equal(await db.outboxEvent.count({ where: { matchId } }), 8);

    const expectedFailure = new Error("Simulated outbox insert failure.");
    const failingDb = {
      $transaction: (callback) => db.$transaction((tx) => callback(new Proxy(tx, {
        get(target, property) {
          if (property !== "outboxEvent") {
            return Reflect.get(target, property, target);
          }
          return new Proxy(Reflect.get(target, property, target), {
            get(model, method) {
              if (method === "create") {
                return async () => {
                  throw expectedFailure;
                };
              }
              return Reflect.get(model, method, model);
            },
          });
        },
      }))),
    };
    const countsBeforeFailure = {
      messages: await db.chatMessage.count({ where: { matchId } }),
      events: await db.outboxEvent.count({ where: { matchId } }),
      nextChatSeq: (await db.match.findUnique({
        where: { id: matchId },
        select: { nextChatSeq: true },
      })).nextChatSeq,
    };

    await assert.rejects(
      () => persistChatMessage({
        matchId,
        userId: userIds[10],
        content: "this transaction must roll back",
        status: "APPROVED",
      }, failingDb),
      (error) => error === expectedFailure,
    );
    assert.equal(await db.chatMessage.count({ where: { matchId } }), countsBeforeFailure.messages);
    assert.equal(await db.outboxEvent.count({ where: { matchId } }), countsBeforeFailure.events);
    assert.equal(
      (await db.match.findUnique({
        where: { id: matchId },
        select: { nextChatSeq: true },
      })).nextChatSeq,
      countsBeforeFailure.nextChatSeq,
    );
  } finally {
    if (matchCreated) {
      await db.outboxEvent.deleteMany({ where: { matchId } });
      await db.chatMessage.deleteMany({ where: { matchId } });
      await db.match.deleteMany({ where: { id: matchId } });
    }
    if (usersCreated) {
      await db.chatRateLimitAttempt.deleteMany({ where: { userId: { in: userIds } } });
      await db.user.deleteMany({ where: { id: { in: userIds } } });
    }
    await db.$disconnect();
  }
});

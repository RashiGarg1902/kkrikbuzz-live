import test from "node:test";
import assert from "node:assert/strict";

import {
  calculateOutboxRetryDelay,
  claimPendingOutboxEvent,
  createOutboxPublisher,
  markOutboxFailed,
  markOutboxPublished,
  scheduleOutboxRetry,
} from "../../modules/outbox/index.js";
import { startOutboxDispatchLoop } from "../../modules/realtime/outbox-dispatch.service.js";

test("outbox claim preserves independent stream order with per-match locking", async () => {
  let sql = "";
  const db = {
    $queryRaw: async (strings) => {
      sql = strings.join("?");
      return [{
        id: "event-1",
        matchId: "match-1",
        eventType: "DeliveryAccepted",
        payload: { eventId: "event-1", seq: 1 },
        attempts: 1,
      }];
    },
  };

  const event = await claimPendingOutboxEvent({
    matchId: "match-1",
    workerId: "worker-1",
    claimDurationMs: 30000,
    db,
  });

  assert.equal(event.id, "event-1");
  assert.match(sql, /FOR UPDATE OF event SKIP LOCKED/);
  assert.match(sql, /"status" <> 'PUBLISHED'/);
  assert.match(sql, /event\."payload" \? 'ballSeq'/);
  assert.match(sql, /event\."payload" \? 'chatSeq'/);
  assert.match(sql, /event\."payload" \? 'deliverySeq'/);
  assert.match(sql, /NOT EXISTS/);
  assert.match(sql, /ORDER BY event\."createdAt", event\."id"/);
  assert.doesNotMatch(sql, /COALESCE/);
  assert.match(sql, /"availableAt" <= NOW\(\)/);
  assert.match(sql, /"lockedAt" \+ \(\? \* interval '1 millisecond'\)/);
});

test("outbox completion operations are owner checked", async () => {
  const queries = [];
  const db = {
    $queryRaw: async (strings) => {
      const sql = strings.join("?");
      queries.push(sql);
      return [{ id: "event-1", status: "PUBLISHED" }];
    },
  };

  await markOutboxPublished({
    eventId: "event-1",
    workerId: "worker-1",
    db,
  });
  await scheduleOutboxRetry({
    eventId: "event-1",
    workerId: "worker-1",
    retryDelayMs: 1000,
    errorMessage: "temporary",
    db,
  });
  await markOutboxFailed({
    eventId: "event-1",
    workerId: "worker-1",
    errorMessage: "poison",
    db,
  });

  for (const sql of queries) {
    assert.match(sql, /"lockedBy" = \?/);
  }
  assert.match(queries[0], /"status" = 'PUBLISHED'/);
  assert.match(queries[1], /"status" = 'PENDING'/);
  assert.match(queries[2], /"status" = 'FAILED'/);
});

test("publisher marks successful event published with stable event identity", async () => {
  const published = [];
  const publisher = createOutboxPublisher({
    db: {},
    workerId: "worker-1",
    claimEvent: async () => ({
      id: "event-1",
      matchId: "match-1",
      eventType: "DeliveryAccepted",
      aggregateId: "delivery-1",
      payload: { eventId: "event-1", seq: 101 },
      attempts: 1,
    }),
    publish: async (event) => published.push(event.payload.eventId),
    markPublished: async ({ eventId }) => ({ id: eventId }),
    retryEvent: async () => {
      throw new Error("must not retry");
    },
    failEvent: async () => {
      throw new Error("must not fail");
    },
    logger: { info() {}, warn() {}, error() {} },
  });

  const result = await publisher.publishOnce("match-1");
  assert.equal(result.published, true);
  assert.deepEqual(published, ["event-1"]);
});

test("dispatch loop acknowledges lifecycle events without sending realtime frames", async () => {
  const dispatched = [];
  const acknowledged = [];
  const dispatchLoop = await startOutboxDispatchLoop({
    gateway: {
      dispatch: async (event) => dispatched.push(event.eventType),
    },
    db: {
      match: { findMany: async () => [{ id: "match-1" }] },
    },
    publisherFactory: ({ publish }) => ({
      publishOnce: async () => {
        await publish({
          id: "event-1",
          matchId: "match-1",
          eventType: "InningsCompleted",
        });
        await publish({
          id: "event-2",
          matchId: "match-1",
          eventType: "DeliveryAccepted",
        });
      },
    }),
    logger: {
      info: (message, details) => acknowledged.push({ message, details }),
      error() {},
    },
  });

  assert.deepEqual(dispatched, ["DeliveryAccepted"]);
  assert.equal(acknowledged[0].message, "Lifecycle outbox event acknowledged.");
  assert.equal(acknowledged[0].details.eventType, "InningsCompleted");
  await dispatchLoop.stop();
});

test("publisher retries transient failures and terminally fails poison events", async () => {
  let attempts = 0;
  let retryCount = 0;
  let failCount = 0;
  const publisher = createOutboxPublisher({
    db: {},
    workerId: "worker-1",
    maxAttempts: 2,
    baseDelayMs: 10,
    maxDelayMs: 100,
    rng: () => 0,
    claimEvent: async () => ({
      id: "event-1",
      matchId: "match-1",
      eventType: "DeliveryAccepted",
      aggregateId: "delivery-1",
      payload: { eventId: "event-1" },
      attempts: ++attempts,
    }),
    publish: async () => {
      throw new Error("provider unavailable");
    },
    markPublished: async () => null,
    retryEvent: async () => {
      retryCount += 1;
    },
    failEvent: async () => {
      failCount += 1;
    },
    logger: { info() {}, warn() {}, error() {} },
  });

  const first = await publisher.publishOnce("match-1");
  const second = await publisher.publishOnce("match-1");
  assert.equal(first.retried, true);
  assert.equal(second.failed, true);
  assert.equal(retryCount, 1);
  assert.equal(failCount, 1);
});

test("duplicate outbox delivery preserves stable event identity and permits retry recovery", async () => {
  let publishAttempts = 0;
  const stableEventId = "delivery-event-stable";
  const published = [];
  const publisher = createOutboxPublisher({
    db: {},
    workerId: "worker-1",
    claimEvent: async () => ({
      id: "event-row-1",
      matchId: "match-1",
      eventType: "DeliveryAccepted",
      aggregateId: "delivery-1",
      payload: { eventId: stableEventId, ballSeq: 7 },
      attempts: ++publishAttempts,
    }),
    publish: async (event) => {
      published.push(event.payload.eventId);
      if (publishAttempts === 1) throw new Error("crash before acknowledgement");
    },
    markPublished: async ({ eventId }) => ({ id: eventId }),
    retryEvent: async () => {},
    failEvent: async () => {
      throw new Error("must not fail");
    },
    logger: { info() {}, warn() {}, error() {} },
  });

  const first = await publisher.publishOnce("match-1");
  const recovered = await publisher.publishOnce("match-1");
  assert.equal(first.retried, true);
  assert.equal(recovered.published, true);
  assert.deepEqual(published, [stableEventId, stableEventId]);
});

test("retry delay is bounded and jittered", () => {
  assert.equal(
    calculateOutboxRetryDelay({
      attempts: 1,
      baseDelayMs: 100,
      maxDelayMs: 1000,
      rng: () => 0,
    }),
    100,
  );
  assert.equal(
    calculateOutboxRetryDelay({
      attempts: 20,
      baseDelayMs: 100,
      maxDelayMs: 1000,
      rng: () => 0.99,
    }),
    1000,
  );
});

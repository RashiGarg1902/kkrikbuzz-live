import test from "node:test";
import assert from "node:assert/strict";

import {
  getLivenessSnapshot,
  getReadinessSnapshot,
  getSimulatorSnapshot,
  getWorkerSnapshot,
} from "../../api/health.service.js";

test("liveness reports process and event-loop health", async () => {
  const snapshot = await getLivenessSnapshot();
  assert.equal(snapshot.status, "ok");
  assert.equal(typeof snapshot.uptimeSeconds, "number");
  assert.equal(typeof snapshot.eventLoopLagMs, "number");
  assert.equal(typeof snapshot.memory.rssBytes, "number");
});

test("readiness distinguishes available and unavailable PostgreSQL", async () => {
  const ready = await getReadinessSnapshot({
    $queryRaw: async () => [{ ready: 1 }],
  });
  assert.deepEqual(ready, { status: "ready", database: "available" });

  const unavailable = await getReadinessSnapshot({
    $queryRaw: async () => {
      throw new Error("database unavailable");
    },
  });
  assert.deepEqual(unavailable, {
    status: "unavailable",
    database: "unavailable",
  });
});

test("worker health exposes job and outbox backlog without payloads", async () => {
  let call = 0;
  const snapshot = await getWorkerSnapshot({
    $queryRaw: async () => {
      call += 1;
      if (call === 1) {
        return [
          { status: "PENDING", count: 3, oldestAgeMs: 2500n },
          { status: "FAILED", count: 2, oldestAgeMs: 9000n },
        ];
      }
      return [
        { status: "PENDING", count: 4, oldestAgeMs: 3000n },
        { status: "FAILED", count: 1, oldestAgeMs: 7000n },
      ];
    },
  });

  assert.equal(snapshot.status, "ok");
  assert.equal(snapshot.jobs.pending, 3);
  assert.equal(snapshot.jobs.failed, 2);
  assert.equal(snapshot.jobs.pendingAgeMs, 2500);
  assert.equal(snapshot.outbox.pending, 4);
  assert.equal(snapshot.outbox.oldestPendingAgeMs, 3000);
  assert.equal("payload" in snapshot, false);
});

test("simulator health exposes active lease and last committed delivery", async () => {
  let call = 0;
  const future = new Date(Date.now() + 30000);
  const snapshot = await getSimulatorSnapshot({
    $queryRaw: async () => {
      call += 1;
      if (call === 1) {
        return [{ ownerId: "simulator-1", heartbeatAt: new Date(), expiresAt: future }];
      }
      return [{
        matchId: "match-1",
        cycleId: "cycle-1",
        inningsId: "innings-1",
        seq: 42,
        createdAt: new Date(),
      }];
    },
  });

  assert.equal(snapshot.status, "ok");
  assert.equal(snapshot.lease.ownerId, "simulator-1");
  assert.equal(snapshot.lastDelivery.deliverySeq, 42);
  assert.equal(typeof snapshot.metrics.acquired, "number");
  assert.equal(typeof snapshot.metrics.takenOver, "number");
  assert.equal(typeof snapshot.metrics.renewed, "number");
  assert.equal(typeof snapshot.metrics.released, "number");
});

import "dotenv/config";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../../generated/prisma/client.ts";
import { config } from "../../config/index.js";
import {
  claimPendingJob,
  enqueueJob,
} from "../../modules/jobs/job.repository.js";
import {
  acquireSimulatorLease,
  releaseSimulatorLease,
  renewSimulatorLease,
} from "../../modules/simulator/lease/simulator-lease.repository.js";
import {
  claimPendingOutboxEvent,
  markOutboxPublished,
} from "../../modules/outbox/outbox.repository.js";

test("Epic 4 PostgreSQL claims are exclusive, recoverable, and stream ordered", {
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
  const publicId = `epic4-${matchId}`;
  const ownerIds = [randomUUID(), randomUUID()];
  const eventIds = [randomUUID(), randomUUID(), randomUUID()];
  let matchCreated = false;

  try {
    await db.$connect();
    await db.match.create({ data: { id: matchId, publicId } });
    matchCreated = true;

    const acquisitions = await Promise.all(
      ownerIds.map((ownerId) =>
        acquireSimulatorLease({
          matchId,
          ownerId,
          leaseDurationMs: 30000,
          db,
        }),
      ),
    );
    assert.equal(acquisitions.filter(Boolean).length, 1);
    const acquiredLease = acquisitions.find(Boolean);
    assert.equal(acquiredLease.created, true);
    const leaseOwner = acquiredLease.ownerId;
    const otherOwner = ownerIds.find((ownerId) => ownerId !== leaseOwner);
    assert.ok(await renewSimulatorLease({
      matchId,
      ownerId: leaseOwner,
      leaseDurationMs: 30000,
      db,
    }));
    assert.equal(await renewSimulatorLease({
      matchId,
      ownerId: otherOwner,
      leaseDurationMs: 30000,
      db,
    }), null);

    await db.simulatorLease.update({
      where: { matchId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const takeover = await acquireSimulatorLease({
      matchId,
      ownerId: otherOwner,
      leaseDurationMs: 30000,
      db,
    });
    assert.equal(takeover.created, false);
    assert.equal(await releaseSimulatorLease({
      matchId,
      ownerId: leaseOwner,
      db,
    }), null);

    const createdAt = new Date();
    await db.outboxEvent.createMany({
      data: [
        {
          id: eventIds[0],
          matchId,
          aggregateType: "Delivery",
          aggregateId: randomUUID(),
          eventType: "DeliveryAccepted",
          payload: { eventId: eventIds[0], ballSeq: 1 },
          createdAt,
        },
        {
          id: eventIds[1],
          matchId,
          aggregateType: "Delivery",
          aggregateId: randomUUID(),
          eventType: "DeliveryAccepted",
          payload: { eventId: eventIds[1], ballSeq: 2 },
          createdAt: new Date(createdAt.getTime() + 1),
        },
        {
          id: eventIds[2],
          matchId,
          aggregateType: "ChatMessage",
          aggregateId: randomUUID(),
          eventType: "ChatMessageAccepted",
          payload: { eventId: eventIds[2], chatSeq: 1 },
          createdAt: new Date(createdAt.getTime() + 2),
        },
      ],
    });

    const [firstClaim, secondClaim] = await Promise.all([
      claimPendingOutboxEvent({
        matchId,
        workerId: "outbox-worker-one",
        claimDurationMs: 30000,
        db,
      }),
      claimPendingOutboxEvent({
        matchId,
        workerId: "outbox-worker-two",
        claimDurationMs: 30000,
        db,
      }),
    ]);
    const firstClaims = [firstClaim, secondClaim];
    assert.deepEqual(
      firstClaims.map((event) => event.id).sort(),
      [eventIds[0], eventIds[2]].sort(),
    );

    for (const [index, event] of firstClaims.entries()) {
      await markOutboxPublished({
        eventId: event.id,
        workerId: `outbox-worker-${index === 0 ? "one" : "two"}`,
        db,
      });
    }
    const secondBall = await claimPendingOutboxEvent({
      matchId,
      workerId: "outbox-worker-one",
      claimDurationMs: 30000,
      db,
    });
    assert.equal(secondBall.id, eventIds[1]);
  } finally {
    if (matchCreated) {
      await db.outboxEvent.deleteMany({ where: { matchId } });
      await db.simulatorLease.deleteMany({ where: { matchId } });
      await db.match.deleteMany({ where: { id: matchId } });
    }
    await db.$disconnect();
  }
});

test("Epic 4 job claims respect worker types and exhaust crashed final attempts", {
  timeout: 60000,
}, async (t) => {
  assert.ok(process.env.TEST_DATABASE_URL, "TEST_DATABASE_URL is required");
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.TEST_DATABASE_URL }),
  });
  try {
    await db.$connect();
    const existingAskJobs = await db.aIJob.count({
      where: { type: "ASK_MATCH", status: { in: ["PENDING", "PROCESSING"] } },
    });
    if (existingAskJobs > 0) {
      t.skip("The shared test database already contains Ask the Match jobs.");
      return;
    }

    const rollback = new Error("Rollback Epic 4 job claim fixture.");
    await assert.rejects(
      db.$transaction(async (tx) => {
        const job = await enqueueJob({
          type: "ASK_MATCH",
          payload: { matchId: "integration-match", question: "Who won?" },
          dedupeKey: `epic4-job:${randomUUID()}`,
          maxAttempts: 1,
          availableAt: new Date(0),
          db: tx,
        });
        const claim = await claimPendingJob({
          workerId: "epic4-integration-worker",
          claimDurationMs: 30000,
          jobTypes: ["ASK_MATCH"],
          db: tx,
        });
        assert.equal(claim.id, job.id);

        await tx.aIJob.update({
          where: { id: job.id },
          data: { lockedAt: new Date(Date.now() - 60000) },
        });
        assert.equal(await claimPendingJob({
          workerId: "epic4-recovery-worker",
          claimDurationMs: 30000,
          jobTypes: ["ASK_MATCH"],
          db: tx,
        }), null);
        const failed = await tx.aIJob.findUniqueOrThrow({
          where: { id: job.id },
        });
        assert.equal(failed.status, "FAILED");
        assert.equal(failed.attempts, 1);
        throw rollback;
      }, { timeout: 15000 }),
      (error) => error === rollback,
    );
  } finally {
    await db.$disconnect();
  }
});

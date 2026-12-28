import test from "node:test";
import assert from "node:assert/strict";

import {
  DeliveryRepositoryError,
  allocateNextBallSequence,
  createDelivery,
  getDeliveryBySequence,
  getDeliveriesAfterSequence,
  persistAcceptedDelivery,
} from "../../modules/match/index.js";
import { createInnings } from "../../modules/cricket/index.js";
import { config } from "../../config/index.js";

function sequenceDb() {
  let nextSeq = 1;
  return {
    $queryRaw: async () => [{ seq: nextSeq++ }],
  };
}

test("delivery sequence allocation is monotonically increasing", async () => {
  const tx = sequenceDb();
  assert.equal(await allocateNextBallSequence(tx, "match-1"), 1);
  assert.equal(await allocateNextBallSequence(tx, "match-1"), 2);
});

test("sequence allocation rejects a missing match", async () => {
  const tx = { $queryRaw: async () => [] };
  await assert.rejects(
    () => allocateNextBallSequence(tx, "missing"),
    (error) => error.code === "MATCH_NOT_FOUND",
  );
});

test("delivery repository stores extras and dismissal facts", async () => {
  let createdExtraCount = 0;
  let dismissalData = null;
  let deliveryData = null;
  const tx = {
    delivery: {
      create: async ({ data }) => {
        deliveryData = data;
        return { id: "delivery-1", ...data };
      },
    },
    deliveryExtra: {
      createMany: async ({ data }) => { createdExtraCount = data.length; },
    },
    dismissal: {
      create: async ({ data }) => { dismissalData = data; return { id: "dismissal-1", ...data }; },
    },
  };

  const delivery = await createDelivery(tx, {
    matchId: "match-1",
    cycleId: "cycle-1",
    inningsId: "innings-1",
    seq: 101,
    overNumber: 1,
    attemptNumber: 1,
    strikerId: "batter-1",
    nonStrikerId: "batter-2",
    bowlerId: "bowler-1",
    batterRuns: 4,
    totalRuns: 4,
    isLegal: true,
    isFreeHit: true,
    extras: [{ type: "WIDE", runs: 1 }],
    dismissal: {
      dismissedPlayerId: "batter-1",
      type: "CAUGHT",
      primaryFielderId: "fielder-1",
      isBowlerCredited: true,
    },
    incident: { boundary: "caught-at-long-on" },
  });

  assert.equal(delivery.seq, 101);
  assert.equal(deliveryData.isFreeHit, true);
  assert.equal(createdExtraCount, 1);
  assert.equal(dismissalData.incidentContext.boundary, "caught-at-long-on");
});

test("duplicate delivery attempts are reported as conflicts", async () => {
  const tx = {
    delivery: {
      create: async () => { const error = new Error("unique"); error.code = "P2002"; throw error; },
    },
  };

  await assert.rejects(
    () => createDelivery(tx, { seq: 1, overNumber: 1, attemptNumber: 1 }),
    (error) => error instanceof DeliveryRepositoryError && error.code === "DELIVERY_CONFLICT",
  );
});

test("historical delivery lookup uses sequence filtering", async () => {
  const db = {
    delivery: {
      findUnique: async ({ where }) => ({ seq: where.matchId_seq.seq, matchId: where.matchId_seq.matchId }),
      findMany: async ({ where }) => [101, 102].filter((seq) => seq > where.seq.gt).map((seq) => ({ seq })),
    },
  };

  assert.equal((await getDeliveryBySequence("match-1", 101, db)).seq, 101);
  assert.deepEqual(await getDeliveriesAfterSequence("match-1", 100, 20, db), [{ seq: 101 }, { seq: 102 }]);
});

test("persistAcceptedDelivery commits a legal engine result atomically", async () => {
  let inningsUpdate = null;
  let outboxPayload = null;
  let commentaryUpsert = null;
  let commentaryJobValues = null;
  let seq = 1;

  const inningsState = createInnings({
    inningsNumber: 1,
    battingTeamId: "team-a",
    bowlingTeamId: "team-b",
    strikerId: "batter-1",
    nonStrikerId: "batter-2",
    participatingPlayers: [
      { id: "batter-1", playerId: "batter-1", teamId: "team-a" },
      { id: "batter-2", playerId: "batter-2", teamId: "team-a" },
      { id: "bowler-1", playerId: "bowler-1", teamId: "team-b" },
    ],
  });
  inningsState.id = "innings-1";
  inningsState.cycleId = "cycle-1";
  inningsState.version = 0;

  const tx = {
    $queryRaw: async (strings, ...values) => {
      if (strings.join("?").includes('INSERT INTO "AIJob"')) {
        commentaryJobValues = values;
        return [{ id: "job-1" }];
      }
      return [{ seq }];
    },
    match: { findUnique: async () => ({ id: "match-1", publicId: "demo" }) },
    matchCycle: { findUnique: async () => ({ id: "cycle-1", matchId: "match-1", status: "LIVE", homeTeamId: "team-a", awayTeamId: "team-b" }) },
    innings: {
      findUnique: async () => ({
        id: "innings-1", cycleId: "cycle-1", inningsNumber: 1,
        battingTeamId: "team-a", bowlingTeamId: "team-b", status: "NOT_STARTED",
        runs: 0, wickets: 0, legalBalls: 0, target: null,
        currentStrikerId: "batter-1", currentNonStrikerId: "batter-2",
        currentBowlerId: null, freeHitPending: false, version: 0, startedAt: null,
      }),
      updateMany: async ({ data }) => { inningsUpdate = data; return { count: 1 }; },
    },
    delivery: {
      create: async ({ data, include }) => {
        assert.deepEqual(include.striker, { select: { id: true, name: true } });
        assert.deepEqual(include.bowler, { select: { id: true, name: true } });
        return {
          id: "delivery-1",
          ...data,
          striker: { id: data.strikerId, name: "Batter One" },
          bowler: { id: data.bowlerId, name: "Bowler One" },
        };
      },
    },
    deliveryExtra: { createMany: async () => ({ count: 0 }) },
    dismissal: { create: async () => ({ id: "dismissal-1" }) },
    battingStats: { upsert: async ({ create }) => create },
    bowlingStats: { upsert: async ({ create }) => create },
    fieldingStats: { upsert: async ({ create }) => create },
    overRecord: { upsert: async ({ create }) => create },
    outboxEvent: { create: async ({ data }) => { outboxPayload = data.payload; return { id: "event-1", ...data }; } },
    commentary: {
      upsert: async ({ where, create }) => {
        commentaryUpsert = { where, create };
        return { id: "commentary-1", ...create };
      },
    },
  };
  const db = { $transaction: async (callback) => callback(tx) };

  const result = await persistAcceptedDelivery({
    matchId: "match-1",
    cycleId: "cycle-1",
    inningsId: "innings-1",
    inningsState,
    command: {
      strikerId: "batter-1",
      nonStrikerId: "batter-2",
      bowlerId: "bowler-1",
      batterRuns: 4,
      extras: [],
      dismissal: null,
    },
  }, db);

  assert.equal(result.seq, 1);
  assert.equal(result.delivery.totalRuns, 4);
  assert.equal(result.delivery.isFreeHit, false);
  assert.equal(inningsUpdate.freeHitPending, false);
  assert.equal(result.version, 1);
  assert.equal(result.committedInnings.version, 1);
  assert.equal(result.committedInnings.currentBowlerId, "bowler-1");
  assert.equal(inningsUpdate.runs, 4);
  assert.equal(outboxPayload.seq, 1);
  assert.equal(typeof outboxPayload.eventId, "string");
  assert.equal(outboxPayload.eventId.length > 0, true);
  assert.equal(outboxPayload.eventVersion, 1);
  assert.equal(outboxPayload.publicMatchId, "demo");
  assert.equal(outboxPayload.ballSeq, 1);
  assert.deepEqual(outboxPayload.delivery.striker, { id: "batter-1", name: "Batter One" });
  assert.deepEqual(outboxPayload.delivery.bowler, { id: "bowler-1", name: "Bowler One" });
  assert.equal(outboxPayload.delivery.totalRuns, 4);
  assert.equal(outboxPayload.score.runs, 4);
  assert.equal(outboxPayload.score.legalBalls, 1);
  assert.equal(commentaryUpsert.where.deliveryId, "delivery-1");
  assert.equal(commentaryUpsert.create.status, "PENDING");
  assert.equal(commentaryJobValues[3], config.ai.maxRetries + 1);
});

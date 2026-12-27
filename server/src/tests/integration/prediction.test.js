import "dotenv/config";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../../generated/prisma/client.ts";
import { createApp } from "../../app.js";
import { config } from "../../config/index.js";
import { signAccessToken } from "../../modules/auth/services/jwt.service.js";
import { createInnings } from "../../modules/cricket/index.js";
import { persistAcceptedDelivery } from "../../modules/match/services/delivery.service.js";
import {
  evaluateOverPredictions,
  submitPrediction,
} from "../../modules/match/services/prediction.service.js";

test("prediction API and first-delivery races use PostgreSQL transactions", { timeout: 60000 }, async () => {
  assert.ok(process.env.TEST_DATABASE_URL, "TEST_DATABASE_URL is required");
  const testUrl = new URL(process.env.TEST_DATABASE_URL);
  const developmentUrl = new URL(config.databaseUrl);
  assert.match(testUrl.pathname, /(^|[_/-])test($|[_/-])/i);
  assert.notEqual(testUrl.pathname, developmentUrl.pathname, "Test and development database names must differ");

  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.TEST_DATABASE_URL }),
  });
  const id = () => randomUUID();
  const ids = {
    user: id(), teamA: id(), teamB: id(), batterA: id(), batterB: id(),
    bowler: id(), matches: [id(), id(), id()], cycles: [id(), id(), id()],
    innings: [id(), id(), id()],
  };
  const publicIds = ids.matches.map((matchId) => `integration-${matchId}`);
  const players = [
    { id: ids.batterA, teamId: ids.teamA },
    { id: ids.batterB, teamId: ids.teamA },
    { id: ids.bowler, teamId: ids.teamB },
  ];
  const inningsState = () => createInnings({
    inningsNumber: 1,
    battingTeamId: ids.teamA,
    bowlingTeamId: ids.teamB,
    strikerId: ids.batterA,
    nonStrikerId: ids.batterB,
    participatingPlayers: players,
  });
  const delivery = (index) => ({
    matchId: ids.matches[index],
    cycleId: ids.cycles[index],
    inningsId: ids.innings[index],
    inningsState: inningsState(),
    command: {
      strikerId: ids.batterA,
      nonStrikerId: ids.batterB,
      bowlerId: ids.bowler,
      batterRuns: 0,
      extras: [],
    },
  });
  async function waitForLock(pidPromise) {
    const pid = await pidPromise;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const [row] = await db.$queryRaw`
        SELECT cardinality(pg_blocking_pids(${pid}::int)) > 0 AS blocked
      `;
      if (row.blocked) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.fail("PostgreSQL did not report the transaction waiting on a lock");
  }
  let server;
  try {
    await db.user.create({ data: {
      id: ids.user, name: "Integration Fan", email: `${ids.user}@example.com`,
      passwordHash: "unused", role: "FAN",
    } });
    await db.team.createMany({ data: [
      { id: ids.teamA, name: ids.teamA, shortName: ids.teamA },
      { id: ids.teamB, name: ids.teamB, shortName: ids.teamB },
    ] });
    await db.player.createMany({ data: [
      { id: ids.batterA, name: "Batter A", role: "BATTER", teamId: ids.teamA },
      { id: ids.batterB, name: "Batter B", role: "BATTER", teamId: ids.teamA },
      { id: ids.bowler, name: "Bowler", role: "BOWLER", teamId: ids.teamB },
    ] });
    for (let index = 0; index < ids.matches.length; index += 1) {
      await db.match.create({ data: { id: ids.matches[index], publicId: publicIds[index] } });
      await db.matchCycle.create({ data: {
        id: ids.cycles[index], matchId: ids.matches[index], cycleNumber: 1,
        homeTeamId: ids.teamA, awayTeamId: ids.teamB, status: "LIVE", rulesVersion: "test",
      } });
      await db.innings.create({ data: {
        id: ids.innings[index], cycleId: ids.cycles[index], inningsNumber: 1,
        battingTeamId: ids.teamA, bowlingTeamId: ids.teamB, status: "LIVE",
        currentStrikerId: ids.batterA, currentNonStrikerId: ids.batterB,
      } });
    }

    server = createApp({ db }).listen(0, "127.0.0.1");
    await new Promise((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    const token = signAccessToken({ id: ids.user, role: "FAN" });
    const url = `http://127.0.0.1:${server.address().port}/api/v1/matches/${publicIds[0]}/predictions`;
    const legacyUrl = `http://127.0.0.1:${server.address().port}/api/matches/${publicIds[0]}/predictions`;
    const post = (body, auth = token, endpoint = url) => fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", ...(auth ? { authorization: `Bearer ${auth}` } : {}) },
      body: JSON.stringify(body),
    });

    assert.equal((await post({ bucket: "ZERO_TO_FIVE" }, null)).status, 401);
    assert.equal((await post({ bucket: "unknown" })).status, 400);
    assert.equal((await post({ bucket: "ZERO_TO_FIVE", userId: "other-user" })).status, 400);
    const results = await Promise.all([
      post({ bucket: "ZERO_TO_FIVE" }),
      post({ bucket: "ELEVEN_PLUS" }, token, legacyUrl),
    ]);
    assert.deepEqual(results.map((result) => result.status).sort(), [201, 409]);
    const success = await results.find((result) => result.status === 201).json();
    const conflict = await results.find((result) => result.status === 409).json();
    assert.equal(conflict.error.code, "PREDICTION_DUPLICATE");
    const stored = await db.prediction.findMany({ where: { inningsId: ids.innings[0] } });
    assert.equal(stored.length, 1);
    assert.equal(stored[0].userId, ids.user);
    assert.equal(stored[0].bucket, success.data.prediction.bucket);
    await assert.rejects(db.prediction.create({ data: {
      userId: ids.user,
      cycleId: ids.cycles[0],
      inningsId: ids.innings[0],
      overNumber: 1,
      bucket: "SIX_TO_TEN",
    } }), (error) => error.code === "P2002");
    assert.equal((await db.innings.findUniqueOrThrow({ where: { id: ids.innings[0] } })).runs, 0);
    assert.equal(await db.delivery.count({ where: { matchId: ids.matches[0] } }), 0);
    const leaderboardResponse = await fetch(
      `http://127.0.0.1:${server.address().port}/api/matches/${publicIds[0]}/leaderboard?cycleId=${ids.cycles[0]}`,
    );
    assert.equal(leaderboardResponse.status, 200);
    const leaderboard = await leaderboardResponse.json();
    assert.equal(leaderboard.data.cycle.cycleId, ids.cycles[0]);

    const rollbackDelivery = new Error("Rollback test delivery");
    let deliverySettled = false;
    let waitingDelivery;
    let deliveryPid;
    const deliveryPidReady = new Promise((resolve) => { deliveryPid = resolve; });
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Innings" WHERE "id" = ${ids.innings[1]} FOR UPDATE`;
      await submitPrediction(publicIds[1], ids.user, "ZERO_TO_FIVE", {
        $transaction: (callback) => callback(tx),
      });
      waitingDelivery = db.$transaction(async (deliveryTx) => {
        const [row] = await deliveryTx.$queryRaw`SELECT pg_backend_pid() AS pid`;
        deliveryPid(row.pid);
        await persistAcceptedDelivery(delivery(1), { $transaction: (callback) => callback(deliveryTx) });
        throw rollbackDelivery;
      }, { timeout: 15000 }).then(
        () => null,
        (error) => error,
      ).finally(() => { deliverySettled = true; });
      await waitForLock(deliveryPidReady);
      assert.equal(deliverySettled, false, "delivery must wait for the prediction transaction");
    }, { timeout: 15000 });
    assert.equal(await waitingDelivery, rollbackDelivery);
    assert.equal(await db.prediction.count({ where: { inningsId: ids.innings[1] } }), 1);
    assert.equal(
      await db.outboxEvent.count({ where: { matchId: ids.matches[1] } }),
      0,
      "rolled-back deliveries must not leave outbox events",
    );

    let predictionSettled = false;
    let waitingPrediction;
    let predictionPid;
    const predictionPidReady = new Promise((resolve) => { predictionPid = resolve; });
    const trackedDb = {
      $transaction: (callback) => db.$transaction(async (tx) => {
        const [row] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
        predictionPid(row.pid);
        return callback(tx);
      }, { timeout: 15000 }),
    };
    await assert.rejects(db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Innings" WHERE "id" = ${ids.innings[2]} FOR UPDATE`;
      await persistAcceptedDelivery(delivery(2), { $transaction: (callback) => callback(tx) });
      await assert.rejects(
        submitPrediction(publicIds[2], ids.user, "ZERO_TO_FIVE", {
          $transaction: (callback) => callback(tx),
        }),
        (error) => error.code === "PREDICTION_LOCKED",
      );
      waitingPrediction = submitPrediction(publicIds[2], ids.user, "ZERO_TO_FIVE", trackedDb)
        .then(() => ({ accepted: true }), (error) => ({ error }))
        .finally(() => { predictionSettled = true; });
      await waitForLock(predictionPidReady);
      assert.equal(predictionSettled, false, "prediction must wait for the delivery transaction");
      throw rollbackDelivery;
    }, { timeout: 15000 }), (error) => error === rollbackDelivery);
    const outcome = await waitingPrediction;
    assert.equal(outcome.accepted, true, "prediction may proceed when the delivery rolls back");
    assert.equal(await db.prediction.count({ where: { inningsId: ids.innings[2] } }), 1);

    await assert.rejects(db.$transaction(async (tx) => {
      await tx.innings.update({
        where: { id: ids.innings[2] },
        data: { inningsNumber: 2, target: 5 },
      });
      const partialDelivery = delivery(2);
      partialDelivery.inningsState = createInnings({
        inningsNumber: 2,
        battingTeamId: ids.teamA,
        bowlingTeamId: ids.teamB,
        strikerId: ids.batterA,
        nonStrikerId: ids.batterB,
        participatingPlayers: players,
        target: 5,
      });
      partialDelivery.command.extras = [{ type: "PENALTY", runs: 5 }];
      const accepted = await persistAcceptedDelivery(partialDelivery, {
        $transaction: (callback) => callback(tx),
      });
      assert.equal(accepted.engineResult.inningsTransition.completed, true);
      assert.equal(accepted.engineResult.innings.runs, 5);
      const over = await tx.overRecord.findUniqueOrThrow({
        where: { inningsId_overNumber: { inningsId: ids.innings[2], overNumber: 1 } },
      });
      assert.equal(over.teamRuns, 5);
      const record = await tx.prediction.findFirstOrThrow({ where: { inningsId: ids.innings[2] } });
      assert.equal(record.points, 10);
      assert.ok(record.evaluatedAt);
      const repeated = await evaluateOverPredictions({
        cycleId: ids.cycles[2],
        inningsId: ids.innings[2],
        overNumber: 1,
        inningsStatus: "COMPLETED",
        db: tx,
      });
      assert.equal(repeated.evaluated, 0);
      const afterRetry = await tx.prediction.findUniqueOrThrow({ where: { id: record.id } });
      assert.equal(afterRetry.points, record.points);
      assert.equal(afterRetry.evaluatedAt.getTime(), record.evaluatedAt.getTime());
      throw rollbackDelivery;
    }, { timeout: 15000 }), (error) => error === rollbackDelivery);
  } finally {
    if (server) {
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
    await db.outboxEvent.deleteMany({ where: { matchId: { in: ids.matches } } });
    await db.prediction.deleteMany({ where: { inningsId: { in: ids.innings } } });
    await db.innings.deleteMany({ where: { id: { in: ids.innings } } });
    await db.matchCycle.deleteMany({ where: { id: { in: ids.cycles } } });
    await db.match.deleteMany({ where: { id: { in: ids.matches } } });
    await db.player.deleteMany({ where: { id: { in: [ids.batterA, ids.batterB, ids.bowler] } } });
    await db.team.deleteMany({ where: { id: { in: [ids.teamA, ids.teamB] } } });
    await db.user.deleteMany({ where: { id: ids.user } });
    await db.$disconnect();
  }
});

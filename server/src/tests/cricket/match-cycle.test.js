import test from "node:test";
import assert from "node:assert/strict";

import {
  CYCLE_STATUSES,
  CycleRepositoryError,
  createMatchCycle,
  startMatchCycle,
  completeMatchCycle,
  abandonMatchCycle,
  getHistoricalCycles,
  getCompletedCycle,
  getHistoricalScorecard,
} from "../../modules/match/index.js";

function readyCycleData(cycle) {
  const players = [cycle.homeTeamId, cycle.awayTeamId].flatMap((teamId) =>
    Array.from({ length: 11 }, (_, index) => ({
      playerId: `${cycle.id}-${teamId}-player-${index + 1}`,
      teamId,
      isPlaying: true,
      isCaptain: index === 0,
      isWicketKeeper: index === 1,
      battingPosition: index + 1,
    })),
  );
  return {
    players,
    innings: [{
      cycleId: cycle.id,
      inningsNumber: 1,
      battingTeamId: cycle.homeTeamId,
      bowlingTeamId: cycle.awayTeamId,
      status: "NOT_STARTED",
    }],
  };
}

function cycleDb(overrides = {}) {
  const cycleStore = new Map();

  const db = {
    $transaction: async (callback) => callback(db),
    $queryRaw: async () => [],
    match: {
      findUnique: async ({ where }) => overrides.match ?? (where.id === "match-1" ? { id: "match-1", publicId: "demo" } : null),
    },
    team: {
      findUnique: async ({ where }) =>
        ["team-a", "team-b"].includes(where.id) ? { id: where.id, name: where.id } : null,
    },
    matchCycle: {
      findFirst: async ({ where, orderBy }) => {
        if (where?.matchId && orderBy?.cycleNumber === "desc") {
          const cycles = [...cycleStore.values()].filter((cycle) => cycle.matchId === where.matchId);
          return cycles.sort((a, b) => b.cycleNumber - a.cycleNumber)[0] ?? null;
        }
        if (where?.matchId && where.status?.in) {
          return [...cycleStore.values()].find((cycle) =>
            cycle.matchId === where.matchId &&
            where.status.in.includes(cycle.status),
          ) ?? null;
        }
        if (where?.id) return cycleStore.get(where.id) ?? null;
        if (where?.matchId && where.status === CYCLE_STATUSES.LIVE) {
          return [...cycleStore.values()].find((cycle) => cycle.matchId === where.matchId && cycle.status === CYCLE_STATUSES.LIVE) ?? null;
        }
        return null;
      },
      findUnique: async ({ where }) => {
        const cycle = cycleStore.get(where.id);
        return cycle ? { ...cycle, ...readyCycleData(cycle) } : null;
      },
      create: async ({ data }) => {
        const cycle = {
          id: `cycle-${data.cycleNumber}`,
          ...data,
          players: [],
          startedAt: null,
          completedAt: null,
        };
        cycleStore.set(cycle.id, cycle);
        return cycle;
      },
      update: async ({ where, data }) => {
        const cycle = { ...cycleStore.get(where.id), ...data };
        cycleStore.set(where.id, cycle);
        return cycle;
      },
      findMany: async () => [...cycleStore.values()],
    },
    innings: {
      findMany: async () => overrides.innings ?? [
        { inningsNumber: 1, status: "COMPLETED", battingTeamId: "team-a", runs: 150, wickets: 8 },
        { inningsNumber: 2, status: "COMPLETED", battingTeamId: "team-b", runs: 149, wickets: 9 },
      ],
    },
    outboxEvent: {
      create: async ({ data }) => {
        db.outboxPayload = data.payload;
        return data;
      },
    },
    cycleStore,
  };

  return db;
}

test("a new cycle belongs to the match and receives sequential numbering", async () => {
  const db = cycleDb();
  const first = await createMatchCycle({
    matchId: "match-1",
    homeTeamId: "team-a",
    awayTeamId: "team-b",
    ruleset: "ICC_T20I",
    rulesVersion: "1.0",
  }, db);

  assert.equal(first.cycleNumber, 1);
  assert.equal(first.status, CYCLE_STATUSES.SCHEDULED);

  const second = await startMatchCycle(first.id, db);
  assert.equal(second.status, CYCLE_STATUSES.LIVE);
  await completeMatchCycle(second.id, null, db);

  const third = await createMatchCycle({
    matchId: "match-1",
    homeTeamId: "team-b",
    awayTeamId: "team-a",
    ruleset: "ICC_T20I",
    rulesVersion: "1.0",
  }, db);
  assert.equal(third.cycleNumber, 2);
});

test("cycle creation rejects invalid teams and active cycles", async () => {
  await assert.rejects(
    () => createMatchCycle({ matchId: "match-1", homeTeamId: "team-a", awayTeamId: "team-a", ruleset: "ICC_T20I", rulesVersion: "1.0" }, cycleDb()),
    (error) => error instanceof CycleRepositoryError && error.code === "INVALID_CYCLE_TEAMS",
  );

  const db = cycleDb();
  const first = await createMatchCycle({ matchId: "match-1", homeTeamId: "team-a", awayTeamId: "team-b", ruleset: "ICC_T20I", rulesVersion: "1.0" }, db);
  await assert.rejects(
    () => createMatchCycle({ matchId: "match-1", homeTeamId: "team-b", awayTeamId: "team-a", ruleset: "ICC_T20I", rulesVersion: "1.0" }, db),
    (error) => error instanceof CycleRepositoryError && error.code === "ACTIVE_CYCLE_EXISTS",
  );
  assert.equal(first.cycleNumber, 1);
});

test("a cycle cannot start before both squads and the first innings exist", async () => {
  const db = {
    matchCycle: {
      findUnique: async () => ({
        id: "cycle-1",
        matchId: "match-1",
        homeTeamId: "team-a",
        awayTeamId: "team-b",
        status: CYCLE_STATUSES.SCHEDULED,
        players: [],
        innings: [],
      }),
    },
  };

  await assert.rejects(
    () => startMatchCycle("cycle-1", db),
    (error) =>
      error instanceof CycleRepositoryError &&
      error.code === "INVALID_CYCLE_SQUAD",
  );
});

test("cycle transition key returns the existing cycle after duplicate creation", async () => {
  const existing = {
    id: "cycle-2",
    matchId: "match-1",
    cycleNumber: 2,
    transitionKey: "next-cycle:match-1:cycle-1",
  };
  const db = {
    $transaction: async (callback) => callback(db),
    $queryRaw: async () => [],
    match: { findUnique: async () => ({ id: "match-1" }) },
    team: { findUnique: async ({ where }) => ({ id: where.id }) },
    matchCycle: {
      findFirst: async () => null,
      findUnique: async ({ where }) =>
        where.transitionKey === existing.transitionKey ? existing : null,
      create: async () => {
        const error = new Error("duplicate transition key");
        error.code = "P2002";
        throw error;
      },
    },
  };

  const cycle = await createMatchCycle({
    matchId: "match-1",
    homeTeamId: "team-a",
    awayTeamId: "team-b",
    ruleset: "ICC_T20I",
    rulesVersion: "1.0",
    transitionKey: existing.transitionKey,
  }, db);

  assert.equal(cycle, existing);
});

test("cycle transitions set lifecycle timestamps and preserve completed state", async () => {
  const db = cycleDb();
  const cycle = await createMatchCycle({ matchId: "match-1", homeTeamId: "team-a", awayTeamId: "team-b", ruleset: "ICC_T20I", rulesVersion: "1.0" }, db);
  const live = await startMatchCycle(cycle.id, db);

  assert.equal(live.status, CYCLE_STATUSES.LIVE);
  assert.ok(live.startedAt instanceof Date);

  const completed = await completeMatchCycle(cycle.id, "team-a", db);
  assert.equal(completed.status, CYCLE_STATUSES.COMPLETED);
  assert.equal(completed.winnerTeamId, "team-a");
  assert.ok(completed.completedAt instanceof Date);
  assert.equal(completed.finalResult.outcome, "FIRST_INNINGS_WIN");
  assert.equal(completed.finalResult.scores.firstInnings.runs, 150);
  assert.equal(completed.finalResult.scores.secondInnings.runs, 149);
  assert.equal(typeof db.outboxPayload.eventId, "string");
  assert.equal(db.outboxPayload.cycleId, cycle.id);
  assert.equal(db.outboxPayload.status, CYCLE_STATUSES.COMPLETED);

  await assert.rejects(
    () => startMatchCycle(cycle.id, db),
    (error) => error instanceof CycleRepositoryError && error.code === "INVALID_CYCLE_TRANSITION",
  );
});

test("completion rejects incomplete innings", async () => {
  const db = cycleDb({ innings: [{ inningsNumber: 1, status: "COMPLETED", battingTeamId: "team-a", runs: 150, wickets: 8 }] });
  const cycle = await createMatchCycle({ matchId: "match-1", homeTeamId: "team-a", awayTeamId: "team-b", ruleset: "ICC_T20I", rulesVersion: "1.0" }, db);
  await startMatchCycle(cycle.id, db);

  await assert.rejects(
    () => completeMatchCycle(cycle.id, null, db),
    (error) => error instanceof CycleRepositoryError && error.code === "INCOMPLETE_MATCH_INNINGS",
  );
});

test("winner must be a participating team and abandoned cycles cannot restart", async () => {
  const db = cycleDb();
  const cycle = await createMatchCycle({ matchId: "match-1", homeTeamId: "team-a", awayTeamId: "team-b", ruleset: "ICC_T20I", rulesVersion: "1.0" }, db);
  await startMatchCycle(cycle.id, db);

  await assert.rejects(
    () => completeMatchCycle(cycle.id, "team-x", db),
    (error) => error instanceof CycleRepositoryError && error.code === "INVALID_WINNER_TEAM",
  );

  const abandoned = await abandonMatchCycle(cycle.id, db);
  assert.equal(abandoned.status, CYCLE_STATUSES.ABANDONED);
  await assert.rejects(
    () => startMatchCycle(cycle.id, db),
    (error) => error instanceof CycleRepositoryError && error.code === "INVALID_CYCLE_TRANSITION",
  );
});

test("completed cycle and historical scorecard retrieval preserve final facts", async () => {
  const completedCycle = {
    id: "cycle-1",
    matchId: "match-1",
    match: { publicId: "demo" },
    cycleNumber: 1,
    status: CYCLE_STATUSES.COMPLETED,
    completedAt: new Date("2026-12-27T00:00:00Z"),
    finalResult: { outcome: "FIRST_INNINGS_WIN", winnerTeamId: "team-a" },
    winnerTeamId: "team-a",
    homeTeam: { id: "team-a", name: "Team A" },
    awayTeam: { id: "team-b", name: "Team B" },
    winnerTeam: { id: "team-a", name: "Team A" },
    innings: [{ inningsNumber: 1, runs: 150 }, { inningsNumber: 2, runs: 149 }],
    players: [{ playerId: "player-1", teamId: "team-a", battingPosition: 1 }],
    deliveries: [{ seq: 1, batterRuns: 1 }],
  };
  const db = {
    matchCycle: {
      findUnique: async () => completedCycle,
    },
  };

  const cycle = await getCompletedCycle("cycle-1", db);
  assert.equal(cycle.finalResult.outcome, "FIRST_INNINGS_WIN");

  const scorecard = await getHistoricalScorecard("cycle-1", db);
  assert.equal(scorecard.publicId, "demo");
  assert.equal(scorecard.innings.length, 2);
  assert.equal(scorecard.squad.length, 1);
  assert.equal(scorecard.deliveries[0].seq, 1);
});

test("historical cycle retrieval exposes completed and abandoned cycles", async () => {
  const db = cycleDb();
  db.matchCycle.findMany = async ({ where }) => {
    const statuses = where.status.in;
    return [...db.cycleStore.values()].filter((cycle) => statuses.includes(cycle.status)).sort((a, b) => b.cycleNumber - a.cycleNumber);
  };

  const cycle = await createMatchCycle({ matchId: "match-1", homeTeamId: "team-a", awayTeamId: "team-b", ruleset: "ICC_T20I", rulesVersion: "1.0" }, db);
  await startMatchCycle(cycle.id, db);
  await completeMatchCycle(cycle.id, null, db);

  const history = await getHistoricalCycles("match-1", db);
  assert.equal(history.length, 1);
  assert.equal(history[0].status, CYCLE_STATUSES.COMPLETED);
});

test("a scheduled cycle cannot be completed without becoming live", async () => {
  const db = cycleDb();
  const cycle = await createMatchCycle({ matchId: "match-1", homeTeamId: "team-a", awayTeamId: "team-b", ruleset: "ICC_T20I", rulesVersion: "1.0" }, db);

  await assert.rejects(
    () => completeMatchCycle(cycle.id, null, db),
    (error) => error instanceof CycleRepositoryError && error.code === "INVALID_CYCLE_TRANSITION",
  );
});

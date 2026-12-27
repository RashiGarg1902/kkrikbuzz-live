import test from "node:test";
import assert from "node:assert/strict";

import {
  InningsRepositoryError,
  initializeInnings,
} from "../../modules/match/index.js";

function inningsDb(firstInnings = null) {
  const inningsStore = new Map();
  if (firstInnings) inningsStore.set("1", firstInnings);

  const squad = [
    ...Array.from({ length: 11 }, (_, index) => ({
      cycleId: "cycle-1",
      playerId: `batter-${index + 1}`,
      teamId: "team-a",
      isPlaying: true,
      battingPosition: index + 1,
    })),
    ...Array.from({ length: 11 }, (_, index) => ({
      cycleId: "cycle-1",
      playerId: `chaser-${index + 1}`,
      teamId: "team-b",
      isPlaying: true,
      battingPosition: index + 1,
    })),
  ];

  const db = {
    $transaction: async (callback) => callback(db),
    $queryRaw: async () => [],
    matchCycle: {
      findUnique: async () => ({
        id: "cycle-1",
        matchId: "match-1",
        homeTeamId: "team-a",
        awayTeamId: "team-b",
        status: "LIVE",
        players: squad,
      }),
    },
    innings: {
      findUnique: async ({ where }) => {
        if (where.cycleId_inningsNumber) {
          return inningsStore.get(String(where.cycleId_inningsNumber.inningsNumber)) ?? null;
        }
        return null;
      },
      create: async ({ data }) => {
        const innings = { id: `innings-${data.inningsNumber}`, ...data };
        inningsStore.set(String(data.inningsNumber), innings);
        return innings;
      },
    },
    player: {
      findUnique: async ({ where }) =>
        squad.find((entry) => entry.playerId === where.id)
          ? { id: where.id, teamId: squad.find((entry) => entry.playerId === where.id).teamId }
          : null,
    },
    inningsStore,
  };
  return db;
}

test("first innings initializes with no target and opening batters", async () => {
  const db = inningsDb();
  const innings = await initializeInnings({
    cycleId: "cycle-1",
    inningsNumber: 1,
    battingTeamId: "team-a",
    bowlingTeamId: "team-b",
  }, db);

  assert.equal(innings.target, null);
  assert.equal(innings.runs, 0);
  assert.equal(innings.version, 0);
  assert.equal(innings.currentStrikerId, "batter-1");
  assert.equal(innings.currentNonStrikerId, "batter-2");
});

test("second innings uses the completed first innings score plus one", async () => {
  const db = inningsDb({
    id: "innings-1",
    inningsNumber: 1,
    status: "COMPLETED",
    runs: 150,
    battingTeamId: "team-a",
    bowlingTeamId: "team-b",
  });

  const innings = await initializeInnings({
    cycleId: "cycle-1",
    inningsNumber: 2,
    battingTeamId: "team-b",
    bowlingTeamId: "team-a",
    strikerId: "chaser-1",
    nonStrikerId: "chaser-2",
  }, db);

  assert.equal(innings.target, 151);
});

test("second innings is rejected before first innings completion", async () => {
  const db = inningsDb({
    id: "innings-1",
    inningsNumber: 1,
    status: "LIVE",
    runs: 150,
    battingTeamId: "team-a",
    bowlingTeamId: "team-b",
  });

  await assert.rejects(
    () => initializeInnings({ cycleId: "cycle-1", inningsNumber: 2, battingTeamId: "team-b", bowlingTeamId: "team-a" }, db),
    (error) => error instanceof InningsRepositoryError && error.code === "FIRST_INNINGS_NOT_COMPLETED",
  );
});

test("duplicate innings initialization is rejected", async () => {
  const db = inningsDb();
  const first = await initializeInnings({ cycleId: "cycle-1", inningsNumber: 1, battingTeamId: "team-a", bowlingTeamId: "team-b" }, db);

  await assert.rejects(
    () => initializeInnings({ cycleId: "cycle-1", inningsNumber: 1, battingTeamId: "team-a", bowlingTeamId: "team-b" }, db),
    (error) => error instanceof InningsRepositoryError && error.code === "INNINGS_ALREADY_INITIALIZED",
  );
  assert.equal(first.inningsNumber, 1);
});

test("invalid batting teams and opening batters are rejected", async () => {
  await assert.rejects(
    () => initializeInnings({ cycleId: "cycle-1", inningsNumber: 1, battingTeamId: "team-a", bowlingTeamId: "team-a" }, inningsDb()),
    (error) => error instanceof InningsRepositoryError && error.code === "INVALID_INNINGS_TEAMS",
  );

  await assert.rejects(
    () => initializeInnings({ cycleId: "cycle-1", inningsNumber: 1, battingTeamId: "team-a", bowlingTeamId: "team-b", strikerId: "missing", nonStrikerId: "batter-2" }, inningsDb()),
    (error) => error instanceof InningsRepositoryError && error.code === "INVALID_OPENING_BATTERS",
  );
});

test("second innings initializes with batting-team players as opening pair", async () => {
  const db = inningsDb({
    id: "innings-1",
    inningsNumber: 1,
    status: "COMPLETED",
    runs: 150,
    battingTeamId: "team-a",
    bowlingTeamId: "team-b",
  });

  const innings = await initializeInnings({
    cycleId: "cycle-1",
    inningsNumber: 2,
    battingTeamId: "team-b",
    bowlingTeamId: "team-a",
    strikerId: "chaser-1",
    nonStrikerId: "chaser-2",
  }, db);

  assert.equal(innings.currentStrikerId, "chaser-1");
  assert.equal(innings.currentNonStrikerId, "chaser-2");
});

test("second innings requires teams reversed from the first innings", async () => {
  const db = inningsDb({
    id: "innings-1",
    inningsNumber: 1,
    status: "COMPLETED",
    runs: 150,
    battingTeamId: "team-a",
    bowlingTeamId: "team-b",
  });

  await assert.rejects(
    () => initializeInnings({
      cycleId: "cycle-1",
      inningsNumber: 2,
      battingTeamId: "team-a",
      bowlingTeamId: "team-b",
    }, db),
    (error) =>
      error instanceof InningsRepositoryError &&
      error.code === "INVALID_INNINGS_TEAMS",
  );
});

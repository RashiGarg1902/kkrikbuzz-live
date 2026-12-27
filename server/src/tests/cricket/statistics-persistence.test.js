import test from "node:test";
import assert from "node:assert/strict";

import {
  applyStatisticsDeltas,
  rebuildInningsStatistics,
} from "../../modules/statistics/index.js";
import { createInnings } from "../../modules/cricket/index.js";

test("batting, bowling, fielding and over projections are persisted from engine state", async () => {
  const persisted = { batting: [], bowling: [], fielding: [], overs: [] };
  const tx = {
    battingStats: { upsert: async ({ create }) => { persisted.batting.push(create); return create; } },
    bowlingStats: { upsert: async ({ create }) => { persisted.bowling.push(create); return create; } },
    fieldingStats: { upsert: async ({ create }) => { persisted.fielding.push(create); return create; } },
    overRecord: { upsert: async ({ create }) => { persisted.overs.push(create); return create; } },
  };

  const innings = createInnings({
    inningsNumber: 1,
    battingTeamId: "team-a",
    bowlingTeamId: "team-b",
    strikerId: "batter-1",
    nonStrikerId: "batter-2",
  });
  innings.battingStats["batter-1"] = {
    ...innings.battingStats["batter-1"],
    runs: 4,
    ballsFaced: 1,
    fours: 1,
  };
  innings.bowlingStats["bowler-1"] = {
    legalBalls: 1,
    runsConceded: 4,
    wickets: 0,
    wides: 0,
    noBalls: 0,
    maidens: 0,
  };
  innings.fieldingStats["fielder-1"] = { catches: 1, runOuts: 0, stumpings: 0 };
  innings.overRecords[1] = {
    bowlerId: "bowler-1",
    legalBalls: 1,
    teamRuns: 4,
    bowlerRuns: 4,
    completed: false,
    isMaiden: false,
  };

  await applyStatisticsDeltas(tx, "innings-1", innings);

  assert.equal(persisted.batting[0].runs, 4);
  assert.equal(persisted.bowling[0].runsConceded, 4);
  assert.equal(persisted.fielding[0].catches, 1);
  assert.equal(persisted.overs[0].teamRuns, 4);
});

test("statistics projection failure stops the transaction", async () => {
  const tx = {
    battingStats: { upsert: async () => { throw new Error("projection failed"); } },
  };
  const innings = createInnings({
    inningsNumber: 1,
    battingTeamId: "team-a",
    bowlingTeamId: "team-b",
    strikerId: "batter-1",
    nonStrikerId: "batter-2",
  });

  await assert.rejects(
    () => applyStatisticsDeltas(tx, "innings-1", innings),
    /projection failed/,
  );
});

test("a ledger replay rebuild creates projections and reports replay count", async () => {
  const staleProjectionFilters = [];
  const db = {
    $transaction: async (callback) => callback(db),
    innings: {
      findUnique: async () => ({
        id: "innings-1", inningsNumber: 1, battingTeamId: "team-a", bowlingTeamId: "team-b",
        target: null, cycle: { players: [
          { playerId: "batter-1", teamId: "team-a", isPlaying: true, battingPosition: 1 },
          { playerId: "batter-2", teamId: "team-a", isPlaying: true, battingPosition: 2 },
          { playerId: "bowler-1", teamId: "team-b", isPlaying: true, battingPosition: 1 },
        ] },
      }),
    },
    delivery: { findMany: async () => [{
      seq: 1, strikerId: "batter-1", nonStrikerId: "batter-2", bowlerId: "bowler-1",
      batterRuns: 4, extras: [], dismissals: [],
    }] },
    ...Object.fromEntries(
      ["battingStats", "bowlingStats", "fieldingStats", "overRecord"].map(
        (model) => [
          model,
          {
            upsert: async ({ create }) => create,
            deleteMany: async ({ where }) => {
              staleProjectionFilters.push({ model, where });
              return { count: 0 };
            },
          },
        ],
      ),
    ),
  };

  const result = await rebuildInningsStatistics("innings-1", db);
  assert.equal(result.deliveriesReplayed, 1);
  assert.equal(result.projectionsUpdated, true);
  assert.equal(staleProjectionFilters.length, 4);
  assert.ok(
    staleProjectionFilters.every(({ where }) => where.inningsId === "innings-1"),
  );
  const filters = Object.fromEntries(
    staleProjectionFilters.map(({ model, where }) => [model, where]),
  );
  assert.deepEqual(
    filters.battingStats.playerId.notIn.sort(),
    ["batter-1", "batter-2"],
  );
  assert.deepEqual(filters.bowlingStats.playerId.notIn, ["bowler-1"]);
  assert.deepEqual(filters.fieldingStats, { inningsId: "innings-1" });
  assert.deepEqual(filters.overRecord.overNumber.notIn, [1]);
});

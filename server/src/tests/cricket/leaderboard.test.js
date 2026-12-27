import test from "node:test";
import assert from "node:assert/strict";

import {
  LeaderboardError,
  getLeaderboard,
  leaderboardQuerySchema,
  LEADERBOARD_TIE_POLICY,
} from "../../modules/match/index.js";

test("leaderboard ranks evaluated prediction points in descending order", async () => {
  const db = {
    match: {
      findUnique: async ({ where }) =>
        where.publicId
          ? { id: "match-1", publicId: "demo" }
          : { id: "match-1", publicId: "demo" },
    },
    matchCycle: {
      findFirst: async () => ({
        id: "cycle-1",
        cycleNumber: 1,
        status: "LIVE",
      }),
    },
    prediction: {
      findMany: async () => [
        {
          userId: "user-a",
          user: { id: "user-a", name: "A Fan" },
          points: 10,
          evaluatedAt: new Date("2026-01-01T00:00:00Z"),
        },
        {
          userId: "user-a",
          user: { id: "user-a", name: "A Fan" },
          points: 3,
          evaluatedAt: new Date("2026-01-01T00:01:00Z"),
        },
        {
          userId: "user-b",
          user: { id: "user-b", name: "B Fan" },
          points: 10,
          evaluatedAt: new Date("2026-01-01T00:02:00Z"),
        },
        {
          userId: "user-c",
          user: { id: "user-c", name: "C Fan" },
          points: 0,
          evaluatedAt: null,
        },
      ],
    },
  };

  const leaderboard = await getLeaderboard(
    "demo",
    { limit: 50, currentUserId: "user-b" },
    db,
  );

  assert.equal(leaderboard.entries.length, 2);
  assert.equal(leaderboard.entries[0].name, "A Fan");
  assert.equal(leaderboard.entries[0].points, 13);
  assert.equal(leaderboard.entries[0].rank, 1);
  assert.equal(leaderboard.entries[1].name, "B Fan");
  assert.equal(leaderboard.currentUserRank, 2);
});

test("unknown match returns a leaderboard not-found error", async () => {
  const db = {
    match: { findUnique: async () => null },
  };

  await assert.rejects(
    () => getLeaderboard("missing", {}, db),
    (error) =>
      error instanceof LeaderboardError &&
      error.code === "MATCH_NOT_FOUND" &&
      error.status === 404,
  );
});

test("no active cycle returns an empty leaderboard", async () => {
  const db = {
    match: {
      findUnique: async ({ where }) =>
        where.publicId ? { id: "match-1", publicId: "demo" } : null,
    },
    matchCycle: { findFirst: async () => null },
  };

  const leaderboard = await getLeaderboard("demo", {}, db);
  assert.equal(leaderboard.cycle, null);
  assert.deepEqual(leaderboard.entries, []);
});

test("leaderboard can select a requested cycle belonging to the match", async () => {
  let selectedCycleId;
  let selectedPredictionCycleId;
  const db = {
    match: {
      findUnique: async ({ where }) =>
        where.publicId ? { id: "match-1", publicId: "demo" } : null,
    },
    matchCycle: {
      findFirst: async ({ where }) => {
        selectedCycleId = where;
        return {
          id: "cycle-requested",
          cycleNumber: 1,
          status: "COMPLETED",
        };
      },
    },
    prediction: {
      findMany: async ({ where }) => {
        selectedPredictionCycleId = where.cycleId;
        return [];
      },
    },
  };

  const leaderboard = await getLeaderboard(
    "demo",
    { cycleId: "cycle-requested" },
    db,
  );

  assert.deepEqual(selectedCycleId, {
    id: "cycle-requested",
    matchId: "match-1",
  });
  assert.equal(selectedPredictionCycleId, "cycle-requested");
  assert.equal(leaderboard.cycle.cycleId, "cycle-requested");
});

test("leaderboard rejects a requested cycle that does not belong to the match", async () => {
  const db = {
    match: {
      findUnique: async ({ where }) =>
        where.publicId ? { id: "match-1", publicId: "demo" } : null,
    },
    matchCycle: { findFirst: async () => null },
  };

  await assert.rejects(
    () => getLeaderboard("demo", { cycleId: "other-match-cycle" }, db),
    (error) =>
      error instanceof LeaderboardError &&
      error.code === "CYCLE_NOT_FOUND" &&
      error.status === 404,
  );
});

test("equal totals share rank and use documented deterministic ordering", async () => {
  const db = {
    match: {
      findUnique: async () => ({ id: "match-1", publicId: "demo" }),
    },
    matchCycle: {
      findFirst: async () => ({
        id: "cycle-1",
        cycleNumber: 3,
        status: "LIVE",
      }),
    },
    prediction: {
      findMany: async () => [
        {
          userId: "user-b",
          user: { id: "user-b", name: "Beta" },
          points: 10,
          evaluatedAt: new Date("2026-01-01T00:00:00Z"),
        },
        {
          userId: "user-a",
          user: { id: "user-a", name: "Alpha" },
          points: 10,
          evaluatedAt: new Date("2026-01-01T00:01:00Z"),
        },
      ],
    },
  };

  const leaderboard = await getLeaderboard(
    "demo",
    { limit: 1, currentUserId: "user-b" },
    db,
  );

  assert.equal(LEADERBOARD_TIE_POLICY.length > 0, true);
  assert.equal(leaderboard.entries.length, 1);
  assert.equal(leaderboard.entries[0].name, "Alpha");
  assert.equal(leaderboard.entries[0].rank, 1);
  assert.equal(leaderboard.currentUserRank, 1);
});

test("leaderboard display ordering is locale-independent for tied names", async () => {
  const db = {
    match: {
      findUnique: async () => ({ id: "match-1", publicId: "demo" }),
    },
    matchCycle: {
      findFirst: async () => ({
        id: "cycle-1",
        cycleNumber: 1,
        status: "LIVE",
      }),
    },
    prediction: {
      findMany: async () => [
        {
          userId: "user-a",
          user: { id: "user-a", name: "Åke" },
          points: 10,
          evaluatedAt: new Date(),
        },
        {
          userId: "user-z",
          user: { id: "user-z", name: "Zed" },
          points: 10,
          evaluatedAt: new Date(),
        },
      ],
    },
  };

  const leaderboard = await getLeaderboard("demo", {}, db);
  assert.deepEqual(
    leaderboard.entries.map((entry) => entry.name),
    ["Zed", "Åke"],
  );
  assert.deepEqual(leaderboard.entries.map((entry) => entry.rank), [1, 1]);
});

test("leaderboard excludes unevaluated and cross-cycle predictions", async () => {
  const db = {
    match: {
      findUnique: async () => ({ id: "match-1", publicId: "demo" }),
    },
    matchCycle: {
      findFirst: async ({ where }) => {
        assert.equal(where.matchId, "match-1");
        return { id: "cycle-current", cycleNumber: 2, status: "LIVE" };
      },
    },
    prediction: {
      findMany: async ({ where }) => {
        assert.equal(where.cycleId, "cycle-current");
        return [
          {
            userId: "user-a",
            user: {
              id: "user-a",
              name: "A Fan",
              email: "private@example.com",
              passwordHash: "secret",
            },
            points: 13,
            evaluatedAt: new Date("2026-01-01T00:00:00Z"),
          },
          {
            userId: "user-b",
            user: { id: "user-b", name: "B Fan" },
            points: 10,
            evaluatedAt: null,
          },
        ];
      },
    },
  };

  const leaderboard = await getLeaderboard("demo", { limit: 50 }, db);
  assert.equal(leaderboard.entries.length, 1);
  assert.equal(leaderboard.entries[0].name, "A Fan");
  assert.equal(leaderboard.entries[0].points, 13);
  assert.equal("email" in leaderboard.entries[0], false);
  assert.equal("passwordHash" in leaderboard.entries[0], false);
});

test("leaderboard query validates stable pagination limits", () => {
  assert.equal(leaderboardQuerySchema.safeParse({}).success, true);
  assert.equal(leaderboardQuerySchema.safeParse({ limit: "50" }).success, true);
  assert.equal(leaderboardQuerySchema.safeParse({ cycleId: "cycle-1" }).success, true);
  assert.equal(leaderboardQuerySchema.safeParse({ cycleId: "" }).success, false);
  assert.equal(leaderboardQuerySchema.safeParse({ limit: "0" }).success, false);
  assert.equal(leaderboardQuerySchema.safeParse({ limit: "101" }).success, false);
  assert.equal(leaderboardQuerySchema.safeParse({ limit: "abc" }).success, false);
});

test("competition ranking skips tied ranks and uses no tie-breaker for rank", async () => {
  const db = {
    match: {
      findUnique: async () => ({ id: "match-1", publicId: "demo" }),
    },
    matchCycle: {
      findFirst: async () => ({
        id: "cycle-1",
        cycleNumber: 1,
        status: "LIVE",
      }),
    },
    prediction: {
      findMany: async () => [
        { userId: "user-a", user: { id: "user-a", name: "Alpha" }, points: 20, evaluatedAt: new Date() },
        { userId: "user-b", user: { id: "user-b", name: "Beta" }, points: 10, evaluatedAt: new Date() },
        { userId: "user-c", user: { id: "user-c", name: "Gamma" }, points: 10, evaluatedAt: new Date() },
        { userId: "user-d", user: { id: "user-d", name: "Delta" }, points: 0, evaluatedAt: new Date() },
      ],
    },
  };

  const leaderboard = await getLeaderboard(
    "demo",
    { limit: 50, currentUserId: "user-c" },
    db,
  );

  assert.deepEqual(
    leaderboard.entries.map((entry) => entry.rank),
    [1, 2, 2, 4],
  );
  assert.equal(leaderboard.currentUserRank, 2);
  assert.deepEqual(
    leaderboard.entries.map((entry) => entry.name),
    ["Alpha", "Beta", "Gamma", "Delta"],
  );
});

import test from "node:test";
import assert from "node:assert/strict";

import {
  createNextCycleOrchestrator,
  NextCycleOrchestrationError,
} from "../../modules/simulator/index.js";

function previousCycle() {
  return {
    id: "cycle-1",
    matchId: "match-1",
    cycleNumber: 1,
    status: "COMPLETED",
    homeTeamId: "team-a",
    awayTeamId: "team-b",
    ruleset: "ICC_T20I",
    rulesVersion: "1.0",
    players: [
      ...Array.from({ length: 11 }, (_, index) => ({
        playerId: `a-${index + 1}`,
        teamId: "team-a",
        isPlaying: true,
        isCaptain: index === 0,
        isWicketKeeper: index === 1,
        battingPosition: index + 1,
      })),
      ...Array.from({ length: 11 }, (_, index) => ({
        playerId: `b-${index + 1}`,
        teamId: "team-b",
        isPlaying: true,
        isCaptain: index === 0,
        isWicketKeeper: index === 1,
        battingPosition: index + 1,
      })),
    ],
  };
}

function currentTeams() {
  const players = (prefix, captainName) => [
    [captainName, "BATTER"],
    [
      captainName === `${prefix} Opener One`
        ? `${prefix} Opener Two`
        : `${prefix} Opener One`,
      "BATTER",
    ],
    [`${prefix} Middle Batter One`, "BATTER"],
    [`${prefix} Middle Batter Two`, "BATTER"],
    [`${prefix} Middle Batter Three`, "BATTER"],
    [`${prefix} All Rounder`, "ALL_ROUNDER"],
    [`${prefix} Wicket Keeper`, "WICKET_KEEPER"],
    [`${prefix} Pace Bowler One`, "BOWLER"],
    [`${prefix} Pace Bowler Two`, "BOWLER"],
    [`${prefix} Spinner`, "BOWLER"],
    [`${prefix} Reserve Bowler`, "BOWLER"],
  ].map(([name, role], index) => ({
    id: `${prefix.toLowerCase()}-current-${index + 1}`,
    name,
    role,
  }));

  return {
    homeTeam: {
      id: "team-a",
      name: "Australia",
      players: players("AUS", "AUS Opener One"),
    },
    awayTeam: {
      id: "team-b",
      name: "India",
      players: players("IND", "IND Opener Two"),
    },
  };
}

test("next-cycle orchestrator creates one cycle, snapshots squad and resumes", async () => {
  let createInput = null;
  let squadInput = null;
  let initializeInput = null;
  let resumeCalls = 0;
  const prior = previousCycle();
  const match = {
    id: "match-1",
    publicId: "demo",
    cycles: [prior],
  };
  const created = {
    id: "cycle-2",
    matchId: "match-1",
    cycleNumber: 2,
    status: "SCHEDULED",
    homeTeamId: "team-a",
    awayTeamId: "team-b",
    ruleset: "ICC_T20I",
    rulesVersion: "1.0",
    players: [],
    innings: [],
  };
  const orchestrator = createNextCycleOrchestrator({
    db: {},
    publicMatchId: "demo",
    config: { enabled: true },
    getPublicMatch: async () => match,
    getCompleted: async () => prior,
    getInitialTeams: async () => currentTeams(),
    getCycle: async () => created,
    createCycle: async (input) => {
      createInput = input;
      return created;
    },
    createSquad: async (input) => {
      squadInput = input;
    },
    initializeFirstInnings: async (input) => {
      initializeInput = input;
      return { id: "innings-1", ...input };
    },
    startCycle: async () => ({ ...created, status: "LIVE" }),
    resumeSimulator: async () => {
      resumeCalls += 1;
      return { ownerId: "owner-1" };
    },
    logger: { info() {}, error() {} },
  });

  const result = await orchestrator.orchestrate();
  assert.equal(result.recovered, false);
  assert.equal(result.cycle.status, "LIVE");
  assert.equal(createInput.transitionKey, "next-cycle:match-1:cycle-1");
  assert.equal(createInput.ruleset, "ICC_T20I");
  assert.equal(createInput.rulesVersion, "1.0");
  assert.equal(Object.keys(squadInput.squads).length, 2);
  assert.equal(squadInput.squads["team-a"][0].playerId, "aus-current-1");
  assert.equal(
    squadInput.squads["team-a"].some((player) => player.playerId === "a-1"),
    false,
  );
  assert.equal(initializeInput.battingTeamId, "team-a");
  assert.equal(initializeInput.bowlingTeamId, "team-b");
  assert.equal(resumeCalls, 1);
});

test("active-cycle recovery resumes existing cycle without creating another", async () => {
  let createCalls = 0;
  let resumeCalls = 0;
  const prior = previousCycle();
  const active = {
    id: "cycle-2",
    matchId: "match-1",
    cycleNumber: 2,
    status: "SCHEDULED",
    homeTeamId: "team-a",
    awayTeamId: "team-b",
    players: prior.players,
    innings: [{ inningsNumber: 1, status: "NOT_STARTED" }],
  };
  const orchestrator = createNextCycleOrchestrator({
    db: {},
    publicMatchId: "demo",
    getPublicMatch: async () => ({
      id: "match-1",
      publicId: "demo",
      cycles: [prior, active],
    }),
    getCompleted: async () => prior,
    getCycle: async () => active,
    createCycle: async () => {
      createCalls += 1;
    },
    createSquad: async () => {
      throw new Error("must not recreate squad");
    },
    initializeFirstInnings: async () => {
      throw new Error("must not initialize twice");
    },
    startCycle: async () => ({ ...active, status: "LIVE" }),
    resumeSimulator: async () => {
      resumeCalls += 1;
      return { ownerId: "owner-1" };
    },
    logger: { info() {}, error() {} },
  });

  const result = await orchestrator.orchestrate();
  assert.equal(result.recovered, true);
  assert.equal(createCalls, 0);
  assert.equal(resumeCalls, 1);
});

test("next-cycle orchestrator rejects creation without completed predecessor", async () => {
  const orchestrator = createNextCycleOrchestrator({
    db: {},
    publicMatchId: "demo",
    getPublicMatch: async () => ({
      id: "match-1",
      publicId: "demo",
      cycles: [{ id: "cycle-abandoned", cycleNumber: 1, status: "ABANDONED" }],
    }),
    logger: { info() {}, error() {} },
  });

  await assert.rejects(
    () => orchestrator.orchestrate(),
    (error) =>
      error instanceof NextCycleOrchestrationError &&
      error.code === "NO_COMPLETED_CYCLE",
  );
});

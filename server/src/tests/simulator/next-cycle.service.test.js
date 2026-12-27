import test from "node:test";
import assert from "node:assert/strict";
import {
  createNextCycleOrchestrator,
  DEMO_MATCH_DEFAULTS,
} from "../../modules/simulator/next-cycle.service.js";

function makeTeam(name, prefix) {
  const players = [
    ["1", `${prefix} Opener One`, "BATTER"],
    ["2", `${prefix} Opener Two`, "BATTER"],
    ["3", `${prefix} Middle Batter One`, "BATTER"],
    ["4", `${prefix} Middle Batter Two`, "BATTER"],
    ["5", `${prefix} Middle Batter Three`, "BATTER"],
    ["6", `${prefix} All Rounder`, "ALL_ROUNDER"],
    ["7", `${prefix} Wicket Keeper`, "WICKET_KEEPER"],
    ["8", `${prefix} Pace Bowler One`, "BOWLER"],
    ["9", `${prefix} Pace Bowler Two`, "BOWLER"],
    ["10", `${prefix} Spinner`, "BOWLER"],
    ["11", `${prefix} Reserve Bowler`, "BOWLER"],
  ].map(([suffix, playerName, role]) => ({
    id: `${prefix.toLowerCase()}-${suffix}`,
    name: playerName,
    role,
  }));
  return { id: `${prefix.toLowerCase()}-team`, name, players };
}

function harness() {
  const home = makeTeam("Australia", "AUS");
  const away = makeTeam("India", "IND");
  const match = { id: "match-1", publicId: "demo", cycles: [] };
  const cycles = new Map();
  const calls = { createCycle: 0, createSquad: 0, initialize: 0, start: 0, resume: 0 };

  const db = {
    team: {
      findMany: async () => [home, away],
    },
  };

  const dependencies = {
    db,
    logger: { info() {}, error() {} },
    getPublicMatch: async () => ({ ...match, cycles: match.cycles.map((c) => ({ ...c })) }),
    getInitialTeams: async () => ({ homeTeam: home, awayTeam: away }),
    createCycle: async (input) => {
      calls.createCycle += 1;
      const cycle = {
        id: `cycle-${calls.createCycle}`,
        matchId: input.matchId,
        cycleNumber: match.cycles.length + 1,
        homeTeamId: input.homeTeamId,
        awayTeamId: input.awayTeamId,
        ruleset: input.ruleset,
        rulesVersion: input.rulesVersion,
        transitionKey: input.transitionKey,
        status: "SCHEDULED",
        players: [],
        innings: [],
      };
      cycles.set(cycle.id, cycle);
      match.cycles.push({
        id: cycle.id,
        cycleNumber: cycle.cycleNumber,
        status: cycle.status,
      });
      return cycle;
    },
    getCycle: async (id) => cycles.get(id) ?? null,
    getCompleted: async () => null,
    createSquad: async ({ cycleId, squads }) => {
      calls.createSquad += 1;
      const cycle = cycles.get(cycleId);
      cycle.players = Object.values(squads).flat();
      return cycle.players;
    },
    initializeFirstInnings: async (input) => {
      calls.initialize += 1;
      const cycle = cycles.get(input.cycleId);
      const homeSquad = cycle.players
        .filter((p) => p.teamId === input.battingTeamId)
        .sort((a, b) => a.battingPosition - b.battingPosition);
      const innings = {
        inningsNumber: 1,
        battingTeamId: input.battingTeamId,
        bowlingTeamId: input.bowlingTeamId,
        currentStrikerId: homeSquad[0].playerId,
        currentNonStrikerId: homeSquad[1].playerId,
      };
      cycle.innings.push(innings);
      return innings;
    },
    startCycle: async (id) => {
      calls.start += 1;
      const cycle = cycles.get(id);
      cycle.status = "LIVE";
      const summary = match.cycles.find((item) => item.id === id);
      summary.status = "LIVE";
      return cycle;
    },
    resumeSimulator: async () => {
      calls.resume += 1;
      return { running: true };
    },
  };

  return { home, away, match, cycles, calls, dependencies };
}

test("creates first Australia vs India cycle with the configured captains and opening batters", async () => {
  const h = harness();
  const orchestrator = createNextCycleOrchestrator(h.dependencies);

  const result = await orchestrator.orchestrate();
  const cycle = result.cycle;

  assert.equal(result.created, true);
  assert.equal(cycle.cycleNumber, 1);
  assert.equal(cycle.status, "LIVE");
  assert.equal(cycle.homeTeamId, h.home.id);
  assert.equal(cycle.awayTeamId, h.away.id);
  assert.equal(cycle.ruleset, DEMO_MATCH_DEFAULTS.ruleset);
  assert.equal(cycle.rulesVersion, DEMO_MATCH_DEFAULTS.rulesVersion);
  assert.equal(cycle.players.length, 22);

  const aus = cycle.players.filter((p) => p.teamId === h.home.id);
  const ind = cycle.players.filter((p) => p.teamId === h.away.id);
  assert.equal(aus.length, 11);
  assert.equal(ind.length, 11);
  assert.equal(aus.find((p) => p.isCaptain).playerId, "aus-1");
  assert.equal(ind.find((p) => p.isCaptain).playerId, "ind-2");
  assert.equal(aus.filter((p) => p.isWicketKeeper).length, 1);
  assert.equal(ind.filter((p) => p.isWicketKeeper).length, 1);
  assert.equal(aus.find((p) => p.battingPosition === 1).playerId, "aus-1");
  assert.equal(aus.find((p) => p.battingPosition === 2).playerId, "aus-2");
  assert.equal(cycle.innings[0].battingTeamId, h.home.id);
  assert.equal(cycle.innings[0].bowlingTeamId, h.away.id);
  assert.equal(cycle.innings[0].currentStrikerId, "aus-1");
  assert.equal(cycle.innings[0].currentNonStrikerId, "aus-2");
  assert.deepEqual(h.calls, {
    createCycle: 1, createSquad: 1, initialize: 1, start: 1, resume: 1,
  });
});

test("repeated startup resumes the active cycle without duplicating cycle, squad or innings", async () => {
  const h = harness();
  const orchestrator = createNextCycleOrchestrator(h.dependencies);

  await orchestrator.orchestrate();
  const second = await orchestrator.orchestrate();

  assert.equal(second.recovered, true);
  assert.equal(second.created, false);
  assert.equal(h.match.cycles.length, 1);
  assert.deepEqual(h.calls, {
    createCycle: 1, createSquad: 1, initialize: 1, start: 2, resume: 2,
  });
});

test("recovers a first-cycle bootstrap interrupted before squad persistence", async () => {
  const h = harness();
  let failFirstSquadWrite = true;
  const originalCreateSquad = h.dependencies.createSquad;
  h.dependencies.createSquad = async (...args) => {
    if (failFirstSquadWrite) {
      failFirstSquadWrite = false;
      throw new Error("simulated transient squad write failure");
    }
    return originalCreateSquad(...args);
  };
  const orchestrator = createNextCycleOrchestrator(h.dependencies);

  await assert.rejects(() => orchestrator.orchestrate(), /simulated transient/);
  assert.equal(h.match.cycles.length, 1);
  assert.equal(h.cycles.get("cycle-1").players.length, 0);

  const recovered = await orchestrator.orchestrate();
  assert.equal(recovered.recovered, true);
  assert.equal(recovered.cycle.players.length, 22);
  assert.equal(recovered.cycle.innings[0].battingTeamId, h.home.id);
  assert.equal(h.match.cycles.length, 1);
  assert.equal(h.calls.createCycle, 1);
  assert.equal(h.calls.createSquad, 1);
  assert.equal(h.calls.initialize, 1);
});

test("rejects an initial team with the wrong player count before creating a cycle", async () => {
  const h = harness();
  h.home.players.pop();
  const orchestrator = createNextCycleOrchestrator(h.dependencies);

  await assert.rejects(
    () => orchestrator.orchestrate(),
    (error) => error.code === "INVALID_INITIAL_TEAM_SIZE",
  );
  assert.equal(h.calls.createCycle, 0);
});

test("does not start simulator when initial squad validation fails", async () => {
  const h = harness();
  h.dependencies.getInitialTeams = async () => ({
    homeTeam: { ...h.home, players: h.home.players.filter((p) => p.name !== "AUS Opener One") },
    awayTeam: h.away,
  });
  const orchestrator = createNextCycleOrchestrator(h.dependencies);

  await assert.rejects(() => orchestrator.orchestrate());
  assert.equal(h.calls.resume, 0);
});

import test from "node:test";
import assert from "node:assert/strict";

import {
  acquireSimulatorLease,
  createDeliveryProposal,
  createSimulatorService,
  drawDeliveryOutcome,
  hasValidSimulatorLease,
  mapPersistedSimulatorState,
  releaseSimulatorLease,
  renewSimulatorLease,
  selectNextBowler,
  startSimulator,
  startSimulatorWithRetry,
} from "../../modules/simulator/index.js";
import { createInnings } from "../../modules/cricket/index.js";
import { runDeliveryLoop } from "../../modules/simulator/scheduler/delivery-loop.js";

const deterministicProfile = {
  batterRuns: [{ value: 1, weight: 1 }],
  extras: [{ value: [], weight: 1 }],
  dismissals: [{ value: null, weight: 1 }],
};

function createState() {
  const state = createInnings({
    inningsNumber: 1,
    battingTeamId: "team-a",
    bowlingTeamId: "team-b",
    strikerId: "batter-1",
    nonStrikerId: "batter-2",
    participatingPlayers: [
      { id: "batter-1", teamId: "team-a", isPlaying: true },
      { id: "batter-2", teamId: "team-a", isPlaying: true },
      { id: "bowler-1", teamId: "team-b", isPlaying: true },
    ],
  });
  state.id = "innings-1";
  state.matchId = "match-1";
  state.cycleId = "cycle-1";
  state.version = 0;
  state.currentBowlerId = "bowler-1";
  state.legalBalls = 5;
  state.bowlingStats["bowler-1"] = {
    legalBalls: 5,
    overs: "0.5",
    runsConceded: 0,
    wickets: 0,
    wides: 0,
    noBalls: 0,
    maidens: 0,
    economyRate: 0,
  };
  return state;
}

test("configured outcome distribution generates deterministic proposal outcomes", () => {
  assert.deepEqual(drawDeliveryOutcome(deterministicProfile, () => 0), {
    batterRuns: 1,
    extras: [],
    dismissal: null,
  });

});

test("startSimulator requires the shared Prisma client", async () => {
  await assert.rejects(
    () => startSimulator(),
    (error) =>
      error.code === "SIMULATOR_DATABASE_DEPENDENCY_MISSING",
  );
});

test("proposal factory keeps the current bowler during an incomplete over", () => {
  const proposal = createDeliveryProposal({
    state: createState(),
    probabilityProfile: deterministicProfile,
    rng: () => 0,
  });

  assert.equal(proposal.targetInningsId, "innings-1");
  assert.equal(proposal.command.strikerId, "batter-1");
  assert.equal(proposal.command.nonStrikerId, "batter-2");
  assert.equal(proposal.command.bowlerId, "bowler-1");
  assert.equal(proposal.command.batterRuns, 1);
});

test("bowler selection changes at over boundaries and excludes max-over bowlers", () => {
  const state = createState();
  state.legalBalls = 6;
  state.currentBowlerId = "bowler-1";
  state.lastCompletedOverBowlerId = "bowler-1";
  state.participatingPlayers.push(
    { id: "bowler-2", teamId: "team-b", isPlaying: true },
    { id: "bowler-3", teamId: "team-b", isPlaying: true },
  );
  state.bowlingStats["bowler-2"] = { legalBalls: 24 };
  state.bowlingStats["bowler-3"] = { legalBalls: 0 };

  assert.equal(selectNextBowler(state, () => 0), "bowler-3");
});

test("bowler selection reports a structured error when no bowler is eligible", () => {
  const state = createState();
  state.legalBalls = 6;
  state.lastCompletedOverBowlerId = "bowler-1";
  state.bowlingStats["bowler-1"].legalBalls = 24;

  assert.throws(
    () => selectNextBowler(state, () => 0),
    (error) => error.code === "NO_ELIGIBLE_BOWLER",
  );
});

test("persisted simulator state maps authoritative innings facts", () => {
  const match = { id: "match-1", publicId: "demo" };
  const cycle = {
    id: "cycle-1",
    cycleNumber: 1,
    players: [
      {
        playerId: "batter-1",
        teamId: "team-a",
        isPlaying: true,
        battingPosition: 1,
      },
      {
        playerId: "batter-2",
        teamId: "team-a",
        isPlaying: true,
        battingPosition: 2,
      },
      {
        playerId: "bowler-1",
        teamId: "team-b",
        isPlaying: true,
        battingPosition: null,
      },
    ],
  };
  const innings = {
    id: "innings-1",
    inningsNumber: 1,
    battingTeamId: "team-a",
    bowlingTeamId: "team-b",
    status: "LIVE",
    runs: 10,
    wickets: 0,
    legalBalls: 5,
    target: null,
    currentStrikerId: "batter-1",
    currentNonStrikerId: "batter-2",
    currentBowlerId: "bowler-1",
    freeHitPending: true,
    version: 4,
    battingStats: [],
    bowlingStats: [],
    fieldingStats: [],
    overRecords: [],
    retirements: [],
    deliveries: [],
  };

  const state = mapPersistedSimulatorState(match, cycle, innings);
  assert.equal(state.matchId, "match-1");
  assert.equal(state.currentBowlerId, "bowler-1");
  assert.equal(state.freeHitPending, true);
  assert.equal(state.version, 4);
  assert.deepEqual(state.battingLineup, ["batter-1", "batter-2"]);
});

test("simulator uses committed state and bounded recovery", async () => {
  const initial = createState();
  let stateLoads = 0;
  let applyCalls = 0;
  const service = createSimulatorService({
    config: {
      publicMatchId: "demo",
      cadenceMs: 3000,
      probabilityProfile: deterministicProfile,
    },
    db: {},
    stateLoader: async () => {
      stateLoads += 1;
      return createState();
    },
    leaseGuard: async () => true,
    applyDelivery: async ({ inningsState }) => {
      applyCalls += 1;
      if (applyCalls === 1) {
        const error = new Error("invalid proposal");
        error.code = "INVALID_DELIVERY";
        throw error;
      }
      const committed = { ...inningsState, version: 1 };
      return { committedInnings: committed, seq: 1 };
    },
    logger: { info() {}, error() {} },
    rng: () => 0,
  });

  const result = await service.runOnce();
  assert.equal(result.state.version, 1);
  assert.equal(applyCalls, 2);
  assert.equal(stateLoads, 2);
  assert.equal(initial.version, 0);
});

test("simulator waits longer only when a delivery completes an over", async () => {
  for (const [overCompleted, expectedDelay] of [[false, 3000], [true, 15000]]) {
    const service = createSimulatorService({
      config: {
        publicMatchId: "demo",
        cadenceMs: 3000,
        overIntervalMs: 15000,
        probabilityProfile: deterministicProfile,
      },
      db: {},
      stateLoader: async () => createState(),
      leaseGuard: async () => true,
      applyDelivery: async ({ inningsState }) => ({
        committedInnings: { ...inningsState, legalBalls: overCompleted ? 6 : 5 },
        engineResult: { overTransition: { completed: overCompleted } },
      }),
      logger: { info() {}, error() {} },
      rng: () => 0,
    });

    const outcome = await service.runOnce();
    assert.equal(outcome.delayMs, expectedDelay);
  }
});

test("delivery loop uses the requested over interval and regular cadence", async () => {
  const delays = [];
  let calls = 0;
  await runDeliveryLoop({
    runOnce: async () => {
      calls += 1;
      if (calls === 1) return { delayMs: 15000 };
      if (calls === 2) return {};
      return { terminal: true };
    },
    cadenceMs: 3000,
    shouldContinue: () => true,
    wait: async (ms) => { delays.push(ms); },
  });
  assert.deepEqual(delays, [15000, 3000]);
});

test("simulator consumes committed batter and bowler transitions", async () => {
  const state = createState();
  state.participatingPlayers.push({
    id: "batter-3",
    teamId: "team-a",
    isPlaying: true,
  });
  state.battingLineup.push("batter-3");
  state.currentStrikerId = "batter-1";
  state.currentNonStrikerId = "batter-2";
  const service = createSimulatorService({
    config: {
      publicMatchId: "demo",
      cadenceMs: 3000,
      probabilityProfile: deterministicProfile,
    },
    db: {},
    stateLoader: async () => state,
    leaseGuard: async () => true,
    applyDelivery: async ({ inningsState }) => ({
      committedInnings: {
        ...inningsState,
        currentStrikerId: "batter-1",
        currentNonStrikerId: "batter-2",
        currentBowlerId: "bowler-1",
        version: 1,
      },
      batterChanges: {
        incomingBatterId: "batter-3",
        strikerAfterId: "batter-2",
        nonStrikerAfterId: "batter-3",
      },
      bowlerChanges: {
        previousBowlerId: "bowler-1",
        currentBowlerId: "bowler-2",
        changed: true,
      },
      seq: 1,
    }),
    logger: { info() {}, error() {} },
    rng: () => 0,
  });

  const result = await service.runOnce();
  assert.equal(result.state.currentStrikerId, "batter-2");
  assert.equal(result.state.currentNonStrikerId, "batter-3");
  assert.equal(result.state.currentBowlerId, "bowler-2");
  assert.equal(result.state.battedPlayerIds.includes("batter-3"), true);
});

test("simulator stops when lease ownership is lost", async () => {
  const service = createSimulatorService({
    config: {
      publicMatchId: "demo",
      cadenceMs: 3000,
      probabilityProfile: deterministicProfile,
    },
    db: {},
    stateLoader: async () => createState(),
    leaseGuard: async () => false,
    applyDelivery: async () => {
      throw new Error("must not apply");
    },
    logger: { info() {}, error() {} },
    rng: () => 0,
  });

  await assert.rejects(
    () => service.runOnce(),
    (error) => error.code === "LEASE_LOST",
  );
});

test("simulator stops after bounded proposal recovery is exhausted", async () => {
  let applyCalls = 0;
  const service = createSimulatorService({
    config: {
      publicMatchId: "demo",
      cadenceMs: 5,
      probabilityProfile: deterministicProfile,
      leaseDurationMs: 30000,
      leaseRenewIntervalMs: 10000,
    },
    db: {},
    stateLoader: async () => createState(),
    leaseGuard: async () => true,
    leaseAcquire: async () => ({ matchId: "match-1", ownerId: "owner-1" }),
    leaseRelease: async () => ({ matchId: "match-1" }),
    applyDelivery: async () => {
      applyCalls += 1;
      const error = new Error("invalid proposal");
      error.code = "INVALID_DELIVERY";
      throw error;
    },
    logger: { info() {}, warn() {}, error() {} },
    ownerId: "owner-1",
    maxProposalAttempts: 1,
    rng: () => 0,
  });

  await service.start();
  await new Promise((resolve) => setTimeout(resolve, 25));
  await service.stop();

  assert.equal(applyCalls, 1);
});

test("restart recovery handles a completed first innings before proposal generation", async () => {
  const completedFirst = createState();
  completedFirst.status = "COMPLETED";
  completedFirst.inningsNumber = 1;
  const secondInnings = createState();
  secondInnings.inningsNumber = 2;
  secondInnings.status = "NOT_STARTED";
  let stateLoads = 0;
  let applyCalls = 0;
  let transitionCalls = 0;
  const service = createSimulatorService({
    config: {
      publicMatchId: "demo",
      cadenceMs: 3000,
      probabilityProfile: deterministicProfile,
    },
    db: {},
    stateLoader: async () => {
      stateLoads += 1;
      return stateLoads === 1 ? completedFirst : secondInnings;
    },
    leaseGuard: async () => true,
    applyDelivery: async () => {
      applyCalls += 1;
    },
    transitionOrchestrator: async () => {
      transitionCalls += 1;
      return { type: "SECOND_INNINGS_STARTED" };
    },
    logger: { info() {}, error() {} },
    rng: () => 0,
  });

  const result = await service.runOnce();
  assert.equal(result.terminal, false);
  assert.equal(result.state.inningsNumber, 2);
  assert.equal(transitionCalls, 1);
  assert.equal(applyCalls, 0);
});

test("lease repository performs atomic acquire, renew, validation and release", async () => {
  const calls = [];
  const db = {
    $queryRaw: async (strings, ...values) => {
      const sql = strings.join("?");
      calls.push({ sql, values });
      if (sql.includes("INSERT INTO")) {
        return [{
          matchId: "match-1",
          ownerId: "owner-1",
          expiresAt: new Date(),
          heartbeatAt: new Date(),
        }];
      }
      if (sql.includes("UPDATE")) {
        return [{
          matchId: "match-1",
          ownerId: "owner-1",
          expiresAt: new Date(),
          heartbeatAt: new Date(),
        }];
      }
      if (sql.includes("DELETE")) return [{ matchId: "match-1" }];
      return [{ valid: true }];
    },
  };

  assert.equal(
    (await acquireSimulatorLease({
      matchId: "match-1",
      ownerId: "owner-1",
      leaseDurationMs: 30000,
      db,
    })).ownerId,
    "owner-1",
  );
  assert.equal(
    (await renewSimulatorLease({
      matchId: "match-1",
      ownerId: "owner-1",
      leaseDurationMs: 30000,
      db,
    })).ownerId,
    "owner-1",
  );
  assert.equal(
    await hasValidSimulatorLease({
      matchId: "match-1",
      ownerId: "owner-1",
      db,
    }),
    true,
  );
  assert.equal(
    (await releaseSimulatorLease({
      matchId: "match-1",
      ownerId: "owner-1",
      db,
    })).matchId,
    "match-1",
  );

  assert.match(calls[0].sql, /ON CONFLICT \("matchId"\)/);
  assert.match(calls[0].sql, /"expiresAt" <= NOW\(\)/);
  assert.match(calls[1].sql, /"ownerId" = \?/);
  assert.match(calls[1].sql, /"expiresAt" > NOW\(\)/);
  assert.match(calls[3].sql, /DELETE FROM "SimulatorLease"/);
  assert.deepEqual(calls[0].values, ["match-1", "owner-1", 30000]);
});

test("simulator startup acquires and renews independently, then releases", async () => {
  const live = createState();
  let acquireCalls = 0;
  let renewCalls = 0;
  let releaseCalls = 0;
  const service = createSimulatorService({
    config: {
      publicMatchId: "demo",
      cadenceMs: 3000,
      probabilityProfile: deterministicProfile,
      leaseDurationMs: 30000,
      leaseRenewIntervalMs: 5,
    },
    db: {},
    stateLoader: async () => live,
    leaseGuard: async () => true,
    applyDelivery: async ({ inningsState }) => ({
      committedInnings: { ...inningsState, version: 1 },
      seq: 1,
    }),
    leaseAcquire: async () => {
      acquireCalls += 1;
      return { matchId: "match-1", ownerId: "owner-1" };
    },
    leaseRenew: async () => {
      renewCalls += 1;
      return { matchId: "match-1", ownerId: "owner-1" };
    },
    leaseRelease: async () => {
      releaseCalls += 1;
      return { matchId: "match-1" };
    },
    logger: { info() {}, error() {} },
    ownerId: "owner-1",
  });

  await service.start();
  await new Promise((resolve) => setTimeout(resolve, 20));
  await service.stop();

  assert.equal(acquireCalls, 1);
  assert.ok(renewCalls >= 1);
  assert.equal(releaseCalls, 1);
});

test("simulator startup rejects an unavailable lease", async () => {
  const service = createSimulatorService({
    config: {
      publicMatchId: "demo",
      cadenceMs: 3000,
      probabilityProfile: deterministicProfile,
      leaseDurationMs: 30000,
      leaseRenewIntervalMs: 10000,
    },
    db: {},
    stateLoader: async () => createState(),
    leaseAcquire: async () => null,
    leaseRenew: async () => null,
    leaseRelease: async () => null,
    logger: { info() {}, error() {} },
    ownerId: "owner-1",
  });

  await assert.rejects(
    () => service.start(),
    (error) => error.code === "LEASE_LOST",
  );
});

test("simulator startup retries until a busy lease is free", async () => {
  const service = {};
  let attempts = 0;
  const result = await startSimulatorWithRetry({
    retryDelayMs: 1,
    start: async () => {
      attempts += 1;
      if (attempts < 3) {
        throw Object.assign(new Error("busy"), { code: "LEASE_LOST" });
      }
      return service;
    },
  });

  assert.equal(result, service);
  assert.equal(attempts, 3);
});

test("simulator startup retry stops on shutdown", async () => {
  const controller = new AbortController();
  const startup = startSimulatorWithRetry({
    signal: controller.signal,
    retryDelayMs: 60000,
    start: async () => {
      throw Object.assign(new Error("busy"), { code: "LEASE_LOST" });
    },
  });
  setImmediate(() => controller.abort());

  assert.equal(await startup, null);
});

test("cycle completion releases lease and hands off to next-cycle orchestrator", async () => {
  const state = createState();
  state.inningsNumber = 2;
  let releaseCalls = 0;
  let handoffCalls = 0;
  const service = createSimulatorService({
    config: {
      publicMatchId: "demo",
      cadenceMs: 3000,
      probabilityProfile: deterministicProfile,
      leaseDurationMs: 30000,
      leaseRenewIntervalMs: 10000,
    },
    db: {},
    stateLoader: async () => state,
    leaseGuard: async () => true,
    leaseRelease: async () => {
      releaseCalls += 1;
      return { matchId: "match-1" };
    },
    applyDelivery: async ({ inningsState }) => ({
      committedInnings: {
        ...inningsState,
        status: "COMPLETED",
        version: 1,
      },
      inningsTransition: {
        completed: true,
        matchCompleted: true,
      },
      seq: 1,
    }),
    transitionOrchestrator: async () => ({
      type: "CYCLE_COMPLETED",
    }),
    nextCycleOrchestrator: {
      orchestrate: async () => {
        handoffCalls += 1;
        return { cycle: { id: "cycle-2" } };
      },
    },
    logger: { info() {}, error() {} },
    ownerId: "owner-1",
    rng: () => 0,
  });

  const result = await service.runOnce();
  assert.equal(result.terminal, true);
  assert.equal(releaseCalls, 1);
  assert.equal(handoffCalls, 1);
});

test("startup recovery completes a terminal second innings and hands off", async () => {
  const terminalSecond = createState();
  terminalSecond.inningsNumber = 2;
  terminalSecond.status = "COMPLETED";
  let releaseCalls = 0;
  let handoffCalls = 0;
  const service = createSimulatorService({
    config: {
      publicMatchId: "demo",
      cadenceMs: 3000,
      probabilityProfile: deterministicProfile,
      leaseDurationMs: 30000,
      leaseRenewIntervalMs: 10000,
    },
    db: {},
    stateLoader: async () => terminalSecond,
    leaseGuard: async () => true,
    leaseRelease: async () => {
      releaseCalls += 1;
      return { matchId: "match-1" };
    },
    transitionOrchestrator: async () => ({
      type: "CYCLE_COMPLETED",
    }),
    nextCycleOrchestrator: {
      orchestrate: async () => {
        handoffCalls += 1;
      },
    },
    logger: { info() {}, error() {} },
    ownerId: "owner-1",
  });

  const result = await service.runOnce();
  assert.equal(result.terminal, true);
  assert.equal(releaseCalls, 1);
  assert.equal(handoffCalls, 1);
});

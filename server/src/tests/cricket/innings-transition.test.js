import test from "node:test";
import assert from "node:assert/strict";

import {
  InningsTransitionError,
  orchestrateInningsTransition,
} from "../../modules/match/index.js";

test("first innings completion initializes reversed second innings from persisted state", async () => {
  let initialized = null;
  const transition = await orchestrateInningsTransition({
    cycleId: "cycle-1",
    inningsId: "innings-1",
    inningsNumber: 1,
    inningsTransition: { completed: true },
    db: {},
    getSecondInnings: async () => null,
    getInnings: async () => ({
      id: "innings-1",
      cycleId: "cycle-1",
      inningsNumber: 1,
      status: "COMPLETED",
      battingTeamId: "team-a",
      bowlingTeamId: "team-b",
      runs: 150,
    }),
    initializeSecondInnings: async (input) => {
      initialized = input;
      return { id: "innings-2", ...input, status: "NOT_STARTED" };
    },
  });

  assert.equal(transition.type, "SECOND_INNINGS_STARTED");
  assert.equal(transition.alreadyInitialized, false);
  assert.deepEqual(initialized, {
    cycleId: "cycle-1",
    inningsNumber: 2,
    battingTeamId: "team-b",
    bowlingTeamId: "team-a",
  });
});

test("duplicate first-innings transition is idempotent", async () => {
  let initializeCalls = 0;
  const existing = {
    id: "innings-2",
    cycleId: "cycle-1",
    inningsNumber: 2,
    status: "NOT_STARTED",
  };
  const transition = await orchestrateInningsTransition({
    cycleId: "cycle-1",
    inningsId: "innings-1",
    inningsNumber: 1,
    inningsTransition: { completed: true },
    db: {},
    getSecondInnings: async () => existing,
    initializeSecondInnings: async () => {
      initializeCalls += 1;
    },
  });

  assert.equal(transition.type, "SECOND_INNINGS_STARTED");
  assert.equal(transition.alreadyInitialized, true);
  assert.equal(transition.innings, existing);
  assert.equal(initializeCalls, 0);
});

test("second innings completion completes the cycle once", async () => {
  let completeCalls = 0;
  const cycle = {
    id: "cycle-1",
    status: "COMPLETED",
    finalResult: { winnerTeamId: "team-a" },
  };
  const transition = await orchestrateInningsTransition({
    cycleId: "cycle-1",
    inningsId: "innings-2",
    inningsNumber: 2,
    inningsTransition: { completed: true, matchCompleted: true },
    db: {},
    completeCycle: async () => {
      completeCalls += 1;
      return cycle;
    },
  });

  assert.equal(transition.type, "CYCLE_COMPLETED");
  assert.equal(transition.cycle, cycle);
  assert.equal(completeCalls, 1);
});

test("transition rejects incomplete or invalid transition facts", async () => {
  await assert.rejects(
    () =>
      orchestrateInningsTransition({
        cycleId: "cycle-1",
        inningsId: "innings-1",
        inningsNumber: 1,
        inningsTransition: { completed: false },
        db: {},
      }),
    (error) =>
      error instanceof InningsTransitionError &&
      error.code === "TRANSITION_NOT_COMPLETED",
  );
});

import test from "node:test";
import assert from "node:assert/strict";

import {
  createInnings,
  getOversDisplay,
  getRunRate,
  getRequiredRunRate,
  getInningsResult,
} from "../../modules/cricket/engine/innings.engine.js";
import { applyDelivery } from "../../modules/cricket/engine/delivery.engine.js";

test("creates a new innings with zero score", () => {
  const innings = createInnings({
    inningsNumber: 1,
    battingTeamId: "team-a",
    bowlingTeamId: "team-b",
    strikerId: "batter-1",
    nonStrikerId: "batter-2",
  });

  assert.equal(innings.runs, 0);
  assert.equal(innings.wickets, 0);
  assert.equal(innings.legalBalls, 0);
  assert.equal(innings.status, "NOT_STARTED");
});

test("second innings requires a chase target", () => {
  assert.throws(
    () =>
      createInnings({
        inningsNumber: 2,
        battingTeamId: "team-a",
        bowlingTeamId: "team-b",
        strikerId: "batter-1",
        nonStrikerId: "batter-2",
      }),
    /second innings requires a positive target/,
  );
});

test("formats overs correctly", () => {
  assert.equal(getOversDisplay(0), "0.0");
  assert.equal(getOversDisplay(5), "0.5");
  assert.equal(getOversDisplay(6), "1.0");
  assert.equal(getOversDisplay(47), "7.5");
  assert.equal(getOversDisplay(120), "20.0");
});

test("calculates run rate", () => {
  const innings = {
    runs: 60,
    legalBalls: 30,
  };

  assert.equal(getRunRate(innings), 12);
});

test("returns zero run rate before a legal ball is bowled", () => {
  assert.equal(getRunRate({ runs: 0, legalBalls: 0 }), 0);
});

test("calculates required run rate", () => {
  const innings = {
    runs: 50,
    legalBalls: 60,
    target: 151,
  };

  assert.equal(getRequiredRunRate(innings), 10.1);
});

test("identifies target reached", () => {
  const result = getInningsResult({
    inningsNumber: 2,
    runs: 151,
    wickets: 5,
    legalBalls: 90,
    target: 151,
  });

  assert.equal(result.completed, true);
  assert.equal(result.reason, "TARGET_REACHED");
  assert.equal(result.matchCompleted, true);
  assert.equal(result.nextInningsTarget, null);
});

test("identifies all out", () => {
  const result = getInningsResult({
    inningsNumber: 1,
    runs: 100,
    wickets: 10,
    legalBalls: 80,
    target: null,
  });

  assert.equal(result.completed, true);
  assert.equal(result.reason, "ALL_OUT");
  assert.equal(result.nextInningsTarget, 101);
  assert.equal(result.matchCompleted, false);
});

test("identifies completion after 20 overs", () => {
  const result = getInningsResult({
    inningsNumber: 1,
    runs: 150,
    wickets: 5,
    legalBalls: 120,
    target: null,
  });

  assert.equal(result.completed, true);
  assert.equal(result.reason, "OVERS_COMPLETED");
  assert.equal(result.nextInningsTarget, 151);
});

function lifecycleInnings(inningsNumber = 1) {
  const innings = createInnings({
    inningsNumber,
    battingTeamId: "team-a",
    bowlingTeamId: "team-b",
    target: inningsNumber === 2 ? 10 : null,
    strikerId: "batter-1",
    nonStrikerId: "batter-2",
    participatingPlayers: [
      { id: "batter-1", teamId: "team-a" },
      { id: "batter-2", teamId: "team-a" },
      { id: "batter-3", teamId: "team-a" },
      { id: "bowler-1", teamId: "team-b" },
    ],
  });
  return innings;
}

function lifecycleCommand(innings, overrides = {}) {
  return {
    strikerId: innings.currentStrikerId,
    nonStrikerId: innings.currentNonStrikerId,
    bowlerId: "bowler-1",
    batterRuns: 0,
    extras: [],
    ...overrides,
  };
}

test("reaching a target during the first innings does not end it", () => {
  const innings = lifecycleInnings(1);
  innings.target = 1;

  const result = applyDelivery(
    innings,
    lifecycleCommand(innings, { batterRuns: 1 }),
  );

  assert.equal(result.innings.runs, 1);
  assert.equal(result.innings.status, "LIVE");
  assert.equal(result.inningsTransition.completed, false);
  assert.equal(result.inningsTransition.reason, null);
  assert.equal(result.inningsTransition.nextInningsTarget, null);
});

test("the tenth wicket completes the first innings and sets the chase target", () => {
  const innings = lifecycleInnings(1);
  innings.runs = 42;
  innings.wickets = 9;

  const result = applyDelivery(
    innings,
    lifecycleCommand(innings, {
      dismissal: { type: "BOWLED", dismissedPlayerId: "batter-1" },
    }),
  );

  assert.equal(result.innings.wickets, 10);
  assert.equal(result.innings.status, "COMPLETED");
  assert.equal(result.inningsTransition.reason, "ALL_OUT");
  assert.equal(result.inningsTransition.nextInningsTarget, 43);
  assert.equal(result.inningsTransition.matchCompleted, false);
  assert.equal(result.events.matchCompleted, false);
  assert.equal(result.innings.bowlingStats["bowler-1"].wickets, 1);
});

test("the final permitted delivery completes an unsuccessful chase by overs", () => {
  const innings = lifecycleInnings(2);
  innings.target = 10;
  innings.runs = 9;
  innings.legalBalls = 119;

  const result = applyDelivery(innings, lifecycleCommand(innings));

  assert.equal(result.innings.legalBalls, 120);
  assert.equal(result.innings.runs, 9);
  assert.equal(result.innings.status, "COMPLETED");
  assert.equal(result.inningsTransition.reason, "OVERS_COMPLETED");
  assert.equal(result.inningsTransition.matchCompleted, true);
  assert.equal(result.events.matchCompleted, true);
  assert.equal(result.innings.bowlingStats["bowler-1"].legalBalls, 1);
  assert.throws(
    () =>
      applyDelivery(
        result.innings,
        lifecycleCommand(result.innings),
      ),
    /completed or abandoned innings/,
  );
});

test("a second innings with a missing target cannot accept a delivery", () => {
  const innings = lifecycleInnings(2);
  innings.target = null;

  assert.throws(
    () => applyDelivery(innings, lifecycleCommand(innings)),
    /second innings requires a positive target/,
  );
});

test("reaching the target on the final permitted delivery completes the match", () => {
  const innings = lifecycleInnings(2);
  innings.target = 10;
  innings.runs = 9;
  innings.legalBalls = 119;

  const result = applyDelivery(
    innings,
    lifecycleCommand(innings, { batterRuns: 1 }),
  );

  assert.equal(result.innings.runs, 10);
  assert.equal(result.innings.status, "COMPLETED");
  assert.equal(result.inningsTransition.reason, "TARGET_REACHED");
  assert.equal(result.inningsTransition.matchCompleted, true);
  assert.equal(result.events.matchCompleted, true);
  assert.equal(result.innings.battingStats["batter-1"].runs, 1);
});

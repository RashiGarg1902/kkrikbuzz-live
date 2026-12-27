import test from "node:test";
import assert from "node:assert/strict";

import {
  calculateMatchResult,
  completeMatch,
  MatchResultValidationError,
  MATCH_RESULT_OUTCOMES,
} from "../../modules/cricket/index.js";

function innings(inningsNumber, battingTeamId, runs, wickets = 10) {
  return {
    inningsNumber,
    battingTeamId,
    runs,
    wickets,
    legalBalls: 120,
    status: "COMPLETED",
  };
}

function matchCycle(overrides = {}) {
  return {
    id: "cycle-1",
    homeTeamId: "team-a",
    awayTeamId: "team-b",
    status: "LIVE",
    winnerTeamId: null,
    ...overrides,
  };
}

test("successful run chase identifies winner, loser, and both final scores", () => {
  const firstInnings = innings(1, "team-a", 150, 8);
  const secondInnings = innings(2, "team-b", 151, 5);
  const completed = completeMatch(
    matchCycle(),
    firstInnings,
    secondInnings,
  );

  assert.equal(completed.result.outcome, MATCH_RESULT_OUTCOMES.SECOND_INNINGS_WIN);
  assert.equal(completed.result.winnerTeamId, "team-b");
  assert.equal(completed.result.loserTeamId, "team-a");
  assert.deepEqual(completed.result.scores, {
    firstInnings: { teamId: "team-a", runs: 150, wickets: 8 },
    secondInnings: { teamId: "team-b", runs: 151, wickets: 5 },
  });
  assert.equal(completed.matchCycle.status, "COMPLETED");
  assert.equal(completed.matchCycle.winnerTeamId, "team-b");
});

test("first-innings team wins when the chase finishes below target", () => {
  const result = calculateMatchResult(
    innings(1, "team-a", 150),
    innings(2, "team-b", 149, 9),
  );

  assert.equal(result.outcome, MATCH_RESULT_OUTCOMES.FIRST_INNINGS_WIN);
  assert.equal(result.winnerTeamId, "team-a");
  assert.equal(result.loserTeamId, "team-b");
});

test("equal final scores produce a tie without winner or loser", () => {
  const completed = completeMatch(
    matchCycle(),
    innings(1, "team-a", 150),
    innings(2, "team-b", 150),
  );

  assert.equal(completed.result.outcome, MATCH_RESULT_OUTCOMES.TIE);
  assert.equal(completed.result.winnerTeamId, null);
  assert.equal(completed.result.loserTeamId, null);
  assert.equal(completed.matchCycle.status, "COMPLETED");
  assert.equal(completed.matchCycle.winnerTeamId, null);
});

test("match result cannot be calculated until both innings are completed", () => {
  assert.throws(
    () =>
      calculateMatchResult(
        innings(1, "team-a", 150),
        { ...innings(2, "team-b", 100), status: "LIVE" },
      ),
    (error) =>
      error instanceof MatchResultValidationError &&
      error.details.field === "secondInnings.status",
  );
});

test("processing the same completed match state produces an identical result", () => {
  const firstInnings = innings(1, "team-a", 150);
  const secondInnings = innings(2, "team-b", 151, 7);
  const firstPass = completeMatch(matchCycle(), firstInnings, secondInnings);
  const repeatedPass = completeMatch(
    firstPass.matchCycle,
    firstInnings,
    secondInnings,
  );

  assert.deepEqual(repeatedPass, firstPass);
});

test("a stored winner that conflicts with final scores is rejected", () => {
  assert.throws(
    () =>
      completeMatch(
        matchCycle({ status: "COMPLETED", winnerTeamId: "team-a" }),
        innings(1, "team-a", 150),
        innings(2, "team-b", 151),
      ),
    /stored match winner conflicts/,
  );
});
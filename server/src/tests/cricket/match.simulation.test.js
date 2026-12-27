import test from "node:test";
import assert from "node:assert/strict";

import { applyDelivery } from "../../modules/cricket/engine/delivery.engine.js";
import {
  createInnings,
  getInningsResult,
} from "../../modules/cricket/engine/innings.engine.js";
import { getDismissalDetails } from "../../modules/cricket/engine/dismissal.engine.js";
import { completeMatch } from "../../modules/cricket/engine/match.engine.js";

const players = ["team-a", "team-b"].flatMap((teamId) =>
  Array.from({ length: 11 }, (_, index) => ({
    id: `${teamId}-player-${index + 1}`,
    teamId,
    role: index < 5 ? "BOWLER" : "BATTER",
    battingPosition: index + 1,
  })),
);

function simulateInnings({ inningsNumber, battingTeamId, target, dismissBalls }) {
  const bowlingTeamId = battingTeamId === "team-a" ? "team-b" : "team-a";
  const batters = players.filter((player) => player.teamId === battingTeamId);
  const bowlers = players.filter((player) => player.teamId === bowlingTeamId);
  let state = createInnings({
    inningsNumber,
    battingTeamId,
    bowlingTeamId,
    target,
    strikerId: batters[0].id,
    nonStrikerId: batters[1].id,
    participatingPlayers: players,
  });
  const deliveries = [];
  const dismissedIds = new Set();

  for (let legalBallIndex = 0; legalBallIndex < 120; legalBallIndex += 1) {
    if (state.status === "COMPLETED") break;

    assert.equal(dismissedIds.has(state.currentStrikerId), false);
    assert.equal(dismissedIds.has(state.currentNonStrikerId), false);

    const overIndex = Math.floor(state.legalBalls / 6);
    const bowlerId = bowlers[overIndex % 5].id;
    const isWicket = dismissBalls.has(legalBallIndex);
    const batterRuns =
      battingTeamId === "team-a"
        ? isWicket || legalBallIndex === 119
          ? 0
          : 1
        : 1;
    const beforeLegalBalls = state.legalBalls;
    const result = applyDelivery(state, {
      strikerId: state.currentStrikerId,
      nonStrikerId: state.currentNonStrikerId,
      bowlerId,
      batterRuns,
      extras: [],
      dismissal: isWicket
        ? {
            type: "BOWLED",
            dismissedPlayerId: state.currentStrikerId,
          }
        : null,
    });

    deliveries.push(result.delivery);
    state = result.innings;
    assert.equal(result.delivery.isLegal, true);
    assert.equal(state.legalBalls, beforeLegalBalls + 1);
    assert.ok(state.wickets <= 10);
    if (result.delivery.dismissal) {
      dismissedIds.add(result.delivery.dismissal.dismissedPlayerId);
    }
  }

  assert.equal(state.status, "COMPLETED");
  assert.equal(
    state.runs,
    deliveries.reduce((total, delivery) => total + delivery.totalRuns, 0),
  );

  for (const [bowlerId, stats] of Object.entries(state.bowlingStats)) {
    const bowlerDeliveries = deliveries.filter(
      (delivery) => delivery.bowlerId === bowlerId,
    );
    assert.equal(
      stats.legalBalls,
      bowlerDeliveries.filter((delivery) => delivery.isLegal).length,
    );
    assert.equal(
      stats.runsConceded,
      bowlerDeliveries.reduce(
        (total, delivery) =>
          total +
          delivery.batterRuns +
          delivery.extrasBreakdown.wideRuns +
          delivery.extrasBreakdown.noBallRuns,
        0,
      ),
    );
    assert.equal(
      stats.wickets,
      bowlerDeliveries.filter(
        (delivery) =>
          delivery.dismissal &&
          getDismissalDetails(delivery.dismissal).isBowlerCredited,
      ).length,
    );
    assert.ok(stats.legalBalls <= 24);
  }

  const overRecords = Object.entries(state.overRecords)
    .map(([overNumber, over]) => ({
      ...over,
      overNumber: Number(overNumber),
    }))
    .sort((left, right) => left.overNumber - right.overNumber);
  for (let index = 0; index < overRecords.length; index += 1) {
    const over = overRecords[index];
    if (over.completed) assert.equal(over.legalBalls, 6);
    if (index > 0 && over.completed && overRecords[index - 1].completed) {
      assert.notEqual(over.bowlerId, overRecords[index - 1].bowlerId);
    }
  }

  for (const [batterId, stats] of Object.entries(state.battingStats)) {
    const batterDeliveries = deliveries.filter(
      (delivery) => delivery.strikerId === batterId,
    );
    assert.equal(
      stats.runs,
      batterDeliveries.reduce((total, delivery) => total + delivery.batterRuns, 0),
    );
    assert.equal(
      stats.dismissed,
      dismissedIds.has(batterId),
    );
  }

  return { innings: state, deliveries };
}

test("full T20 innings and match simulation preserves cricket invariants", () => {
  const first = simulateInnings({
    inningsNumber: 1,
    battingTeamId: "team-a",
    dismissBalls: new Set([24, 77]),
  });
  assert.equal(first.innings.legalBalls, 120);
  assert.equal(first.innings.wickets, 2);
  assert.equal(getInningsResult(first.innings).reason, "OVERS_COMPLETED");

  const target = first.innings.runs + 1;
  const second = simulateInnings({
    inningsNumber: 2,
    battingTeamId: "team-b",
    target,
    dismissBalls: new Set(),
  });

  assert.equal(second.innings.runs, target);
  assert.equal(second.innings.status, "COMPLETED");
  assert.equal(second.innings.legalBalls, target);

  const completed = completeMatch(
    {
      id: "cycle-simulation",
      homeTeamId: "team-a",
      awayTeamId: "team-b",
      status: "LIVE",
      winnerTeamId: null,
    },
    first.innings,
    second.innings,
  );

  assert.equal(completed.matchCycle.status, "COMPLETED");
  assert.equal(completed.result.winnerTeamId, "team-b");
  assert.equal(completed.result.scores.firstInnings.runs, first.innings.runs);
  assert.equal(completed.result.scores.secondInnings.runs, second.innings.runs);
});
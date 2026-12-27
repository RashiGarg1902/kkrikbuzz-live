import test from "node:test";
import assert from "node:assert/strict";

import { applyDelivery } from "../../modules/cricket/engine/delivery.engine.js";
import { createInnings } from "../../modules/cricket/engine/innings.engine.js";

function createStatisticsInnings() {
  return createInnings({
    inningsNumber: 1,
    battingTeamId: "team-a",
    bowlingTeamId: "team-b",
    strikerId: "batter-1",
    nonStrikerId: "batter-2",
    participatingPlayers: [
      { id: "batter-1", teamId: "team-a" },
      { id: "batter-2", teamId: "team-a" },
      { id: "batter-3", teamId: "team-a" },
      { id: "batter-4", teamId: "team-a" },
      { id: "bowler-1", teamId: "team-b" },
    ],
  });
}

function deliver(innings, overrides = {}) {
  return applyDelivery(innings, {
    strikerId: innings.currentStrikerId,
    nonStrikerId: innings.currentNonStrikerId,
    bowlerId: "bowler-1",
    batterRuns: 0,
    extras: [],
    ...overrides,
  });
}

test("bowling figures charge bat, wide, and no-ball runs but not byes", () => {
  let innings = createStatisticsInnings();
  const deliveries = [];

  for (const proposal of [
    { batterRuns: 4, extras: [{ type: "NO_BALL", runs: 1 }] },
    { extras: [{ type: "WIDE", runs: 2 }] },
    { extras: [{ type: "BYE", runs: 2 }] },
    { extras: [{ type: "LEG_BYE", runs: 3 }] },
    {},
    {},
  ]) {
    const result = deliver(innings, proposal);
    deliveries.push(result.delivery);
    innings = result.innings;
  }

  const bowler = innings.bowlingStats["bowler-1"];
  assert.equal(bowler.legalBalls, 4);
  assert.equal(bowler.overs, "0.4");
  assert.equal(bowler.runsConceded, 7);
  assert.equal(bowler.wides, 2);
  assert.equal(bowler.noBalls, 1);
  assert.equal(bowler.economyRate, 10.5);
  assert.equal(
    bowler.legalBalls,
    deliveries.filter((delivery) => delivery.isLegal).length,
  );
  assert.equal(
    bowler.runsConceded,
    deliveries.reduce(
      (runs, delivery) =>
        runs +
        delivery.batterRuns +
        delivery.extrasBreakdown.wideRuns +
        delivery.extrasBreakdown.noBallRuns,
      0,
    ),
  );
});

test("completed legal-ball groups produce overs and detect a maiden", () => {
  let innings = createStatisticsInnings();

  for (let ball = 0; ball < 5; ball += 1) {
    innings = deliver(innings).innings;
  }
  const finalBall = deliver(innings, {
    extras: [{ type: "BYE", runs: 1 }],
  });
  innings = finalBall.innings;

  const bowler = innings.bowlingStats["bowler-1"];
  assert.equal(finalBall.events.overCompleted, true);
  assert.equal(innings.overRecords[1].isMaiden, true);
  assert.equal(bowler.legalBalls, 6);
  assert.equal(bowler.overs, "1.0");
  assert.equal(bowler.runsConceded, 0);
  assert.equal(bowler.maidens, 1);
  assert.equal(bowler.economyRate, 0);
  assert.equal(innings.runs, 1);
});

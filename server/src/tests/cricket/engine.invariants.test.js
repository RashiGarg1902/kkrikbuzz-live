import test from "node:test";
import assert from "node:assert/strict";

import { applyDelivery } from "../../modules/cricket/engine/delivery.engine.js";
import { createInnings } from "../../modules/cricket/engine/innings.engine.js";

const sequencePlayers = [
  ...["batter-1", "batter-2", "batter-3"].map((id) => ({
    id,
    teamId: "team-a",
  })),
  ...["bowler-1", "bowler-2", "bowler-3", "bowler-4", "bowler-5"].map(
    (id) => ({ id, teamId: "team-b" }),
  ),
];

test("mixed-delivery sequences preserve scoring and bowling invariants", () => {
  let innings = createInnings({
    inningsNumber: 1,
    battingTeamId: "team-a",
    bowlingTeamId: "team-b",
    strikerId: "batter-1",
    nonStrikerId: "batter-2",
    participatingPlayers: sequencePlayers,
  });
  const deliveries = [];
  const proposals = [
    { extras: [{ type: "WIDE", runs: 1 }] },
    { batterRuns: 4 },
    { batterRuns: 2, extras: [{ type: "NO_BALL", runs: 1 }] },
    {
      extras: [
        { type: "NO_BALL", runs: 1 },
        { type: "BYE", runs: 3 },
      ],
    },
    { extras: [{ type: "BYE", runs: 3 }] },
    { extras: [{ type: "LEG_BYE", runs: 1 }] },
    { batterRuns: 2 },
    { batterRuns: 6 },
    { extras: [{ type: "WIDE", runs: 2 }] },
    { extras: [{ type: "NO_BALL", runs: 1 }] },
  ];

  let attempt = 0;
  while (innings.legalBalls < 48) {
    const proposal = proposals[attempt % proposals.length];
    const bowlerIndex = Math.floor(innings.legalBalls / 6) % 5;
    const beforeLegalBalls = innings.legalBalls;
    const result = applyDelivery(innings, {
      strikerId: innings.currentStrikerId,
      nonStrikerId: innings.currentNonStrikerId,
      bowlerId: `bowler-${bowlerIndex + 1}`,
      batterRuns: 0,
      extras: [],
      ...proposal,
    });

    deliveries.push(result.delivery);
    innings = result.innings;
    attempt += 1;

    assert.equal(
      innings.legalBalls - beforeLegalBalls,
      result.delivery.isLegal ? 1 : 0,
    );
    assert.ok(innings.wickets <= 10);
    assert.equal(
      innings.runs,
      deliveries.reduce((total, delivery) => total + delivery.totalRuns, 0),
    );
    if (!result.delivery.isLegal) {
      assert.equal(innings.legalBalls, beforeLegalBalls);
    }
  }

  for (const [bowlerId, stats] of Object.entries(innings.bowlingStats)) {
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
    assert.ok(stats.legalBalls <= 24);
  }

  for (const over of Object.values(innings.overRecords)) {
    assert.ok(over.legalBalls <= 6);
    if (over.completed) assert.equal(over.legalBalls, 6);
  }
});
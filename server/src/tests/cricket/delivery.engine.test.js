import test from "node:test";
import assert from "node:assert/strict";

import { createInnings } from "../../modules/cricket/engine/innings.engine.js";
import { applyDelivery } from "../../modules/cricket/engine/delivery.engine.js";
import { isLegalDelivery } from "../../modules/cricket/engine/runs.engine.js";

function createTestInnings() {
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
      { id: "bowler-1", teamId: "team-b" },
      { id: "outsider", teamId: "team-b" },
      { id: "fielder-1", teamId: "team-b" },
    ],
  });
}

function command(overrides = {}) {
  return {
    strikerId: "batter-1",
    nonStrikerId: "batter-2",
    bowlerId: "bowler-1",
    batterRuns: 0,
    extras: [],
    dismissal: null,
    ...overrides,
  };
}

function currentCommand(innings, overrides = {}) {
  return command({
    strikerId: innings.currentStrikerId,
    nonStrikerId: innings.currentNonStrikerId,
    ...overrides,
  });
}

function runOutIncident() {
  return {
    incidentType: "DELIVERY",
    wicketBrokenAt: "STRIKER_END",
    strikerEndBatterIdAtIncident: "batter-1",
    nonStrikerEndBatterIdAtIncident: "batter-2",
    batterOutOfGroundId: "batter-1",
    crossedAtIncident: false,
    runInProgress: false,
    completedRunsBeforeIncident: 0,
  };
}

test("dot ball does not change the score but counts as a legal ball", () => {
  const innings = createTestInnings();

  const result = applyDelivery(innings, command());

  assert.equal(result.innings.runs, 0);
  assert.equal(result.innings.legalBalls, 1);
  assert.equal(result.delivery.isLegal, true);
  assert.equal(isLegalDelivery([]), true);
});

test("four runs are credited to the batter and team", () => {
  const innings = createTestInnings();

  const result = applyDelivery(innings, command({ batterRuns: 4 }));

  assert.equal(result.innings.runs, 4);
  assert.equal(result.innings.battingStats["batter-1"].runs, 4);
  assert.equal(result.innings.battingStats["batter-1"].fours, 1);
  assert.equal(result.innings.battingStats["batter-1"].ballsFaced, 1);
  assert.equal(result.innings.battingStats["batter-1"].legalBallsFaced, 1);
  assert.equal(result.innings.battingStats["batter-1"].strikeRate, 400);
  assert.equal(result.delivery.extrasBreakdown.totalExtraRuns, 0);
});

test("six runs are credited correctly", () => {
  const innings = createTestInnings();

  const result = applyDelivery(innings, command({ batterRuns: 6 }));

  assert.equal(result.innings.runs, 6);
  assert.equal(result.innings.battingStats["batter-1"].sixes, 1);
  assert.equal(result.innings.battingStats["batter-1"].strikeRate, 600);
});

test("wide adds one run and does not count as a legal ball", () => {
  const innings = createTestInnings();

  const result = applyDelivery(
    innings,
    command({
      extras: [{ type: "WIDE", runs: 1 }],
    }),
  );

  assert.equal(result.innings.runs, 1);
  assert.equal(result.innings.legalBalls, 0);
  assert.equal(result.delivery.isLegal, false);
  assert.equal(result.innings.bowlingStats["bowler-1"].wides, 1);
  assert.equal(result.innings.battingStats["batter-1"].ballsFaced, 0);
  assert.equal(result.innings.battingStats["batter-1"].legalBallsFaced, 0);
  assert.equal(result.innings.battingStats["batter-1"].strikeRate, 0);
  assert.equal(result.delivery.batterRuns, 0);
  assert.equal(result.delivery.extrasBreakdown.byType.WIDE, 1);
  assert.equal(result.delivery.totalRuns, 1);
  assert.equal(isLegalDelivery([{ type: "WIDE", runs: 1 }]), false);
});

test("wide running is all credited to the wide extras category", () => {
  const innings = createTestInnings();
  const result = applyDelivery(
    innings,
    command({ extras: [{ type: "WIDE", runs: 3 }] }),
  );

  assert.equal(result.delivery.batterRuns, 0);
  assert.equal(result.delivery.extrasBreakdown.wideRuns, 3);
  assert.equal(result.delivery.totalExtraRuns, 3);
  assert.equal(result.delivery.totalRuns, 3);
  assert.equal(result.innings.runs, 3);
  assert.equal(result.innings.battingStats["batter-1"].runs, 0);
});

test("no-ball adds a run and counts as a ball faced but not a legal ball", () => {
  const innings = createTestInnings();

  const result = applyDelivery(
    innings,
    command({
      extras: [{ type: "NO_BALL", runs: 1 }],
    }),
  );

  assert.equal(result.innings.runs, 1);
  assert.equal(result.innings.legalBalls, 0);
  assert.equal(result.innings.battingStats["batter-1"].ballsFaced, 1);
  assert.equal(result.innings.battingStats["batter-1"].legalBallsFaced, 0);
  assert.equal(result.innings.bowlingStats["bowler-1"].noBalls, 1);
  assert.equal(result.delivery.extrasBreakdown.noBallRuns, 1);
  assert.equal(result.delivery.totalRuns, 1);
  assert.equal(isLegalDelivery([{ type: "NO_BALL", runs: 1 }]), false);
});

test("no-ball overrides a wide classification and its runs", () => {
  const result = applyDelivery(
    createTestInnings(),
    command({
      extras: [
        { type: "WIDE", runs: 2 },
        { type: "NO_BALL", runs: 1 },
      ],
    }),
  );

  assert.equal(result.delivery.totalRuns, 1);
  assert.deepEqual(result.delivery.extras, [{ type: "NO_BALL", runs: 1 }]);
  assert.equal(result.delivery.extrasBreakdown.wideRuns, 0);
  assert.equal(result.delivery.extrasBreakdown.noBallRuns, 1);
  assert.equal(result.innings.legalBalls, 0);
  assert.equal(result.innings.bowlingStats["bowler-1"].wides, 0);
});

test("free hit remains active across illegal deliveries and clears on a legal ball", () => {
  const innings = createTestInnings();
  const first = applyDelivery(
    innings,
    currentCommand(innings, {
      extras: [{ type: "NO_BALL", runs: 1 }],
    }),
  );
  assert.equal(first.delivery.isFreeHit, false);
  assert.equal(first.innings.freeHitPending, true);

  const wide = applyDelivery(
    first.innings,
    currentCommand(first.innings, {
      extras: [{ type: "WIDE", runs: 1 }],
    }),
  );
  assert.equal(wide.delivery.isFreeHit, true);
  assert.equal(wide.innings.freeHitPending, true);

  const legal = applyDelivery(
    wide.innings,
    currentCommand(wide.innings),
  );
  assert.equal(legal.delivery.isFreeHit, true);
  assert.equal(legal.innings.freeHitPending, false);
});

test("bowler change reports the prior and new bowler", () => {
  const innings = createTestInnings();
  innings.currentBowlerId = "bowler-1";
  innings.participatingPlayers.push({
    id: "bowler-2",
    teamId: "team-b",
  });

  const result = applyDelivery(
    innings,
    currentCommand(innings, { bowlerId: "bowler-2" }),
  );

  assert.deepEqual(result.bowlerChanges, {
    previousBowlerId: "bowler-1",
    currentBowlerId: "bowler-2",
    overCompleted: false,
    changed: true,
  });
});

test("free-hit wide uses no-ball dismissal restrictions", () => {
  const innings = createTestInnings();
  innings.freeHitPending = true;

  assert.throws(
    () =>
      applyDelivery(
        innings,
        currentCommand(innings, {
          extras: [{ type: "WIDE", runs: 1 }],
          dismissal: {
            type: "HIT_WICKET",
            dismissedPlayerId: "batter-1",
          },
        }),
      ),
    /not valid on a no-ball or free-hit delivery/,
  );
});

test("run-out score cannot exceed completed runs before the incident", () => {
  const innings = createTestInnings();

  assert.throws(
    () =>
      applyDelivery(
        innings,
        command({
          batterRuns: 1,
          dismissal: {
            type: "RUN_OUT",
            primaryFielderId: "fielder-1",
          },
          incident: runOutIncident(),
        }),
      ),
    /completed runs must match the credited delivery runs/,
  );
});

test("no-ball penalty and batter boundary are both included in the total", () => {
  const innings = createTestInnings();
  const result = applyDelivery(
    innings,
    command({
      batterRuns: 4,
      extras: [{ type: "NO_BALL", runs: 1 }],
    }),
  );

  assert.equal(result.innings.battingStats["batter-1"].runs, 4);
  assert.equal(result.delivery.batterRuns, 4);
  assert.equal(result.delivery.extrasBreakdown.noBallRuns, 1);
  assert.equal(result.delivery.totalExtraRuns, 1);
  assert.equal(result.delivery.totalRuns, 5);
  assert.equal(result.innings.runs, 5);
});

test("byes are added to the team but not charged to the bowler", () => {
  const innings = createTestInnings();

  const result = applyDelivery(
    innings,
    command({
      extras: [{ type: "BYE", runs: 2 }],
    }),
  );

  assert.equal(result.innings.runs, 2);
  assert.equal(result.innings.bowlingStats["bowler-1"].runsConceded, 0);
  assert.equal(result.innings.legalBalls, 1);
  assert.equal(result.delivery.batterRuns, 0);
  assert.equal(result.delivery.extrasBreakdown.byeRuns, 2);
  assert.equal(result.delivery.totalRuns, 2);
  assert.equal(result.delivery.isLegal, true);
  assert.equal(isLegalDelivery([{ type: "BYE", runs: 2 }]), true);
});

test("leg-byes are added to the team but not charged to the bowler", () => {
  const innings = createTestInnings();

  const result = applyDelivery(
    innings,
    command({
      extras: [{ type: "LEG_BYE", runs: 1 }],
    }),
  );

  assert.equal(result.innings.runs, 1);
  assert.equal(result.innings.bowlingStats["bowler-1"].runsConceded, 0);
  assert.equal(result.delivery.batterRuns, 0);
  assert.equal(result.delivery.extrasBreakdown.legByeRuns, 1);
  assert.equal(result.delivery.totalRuns, 1);
  assert.equal(result.delivery.isLegal, true);
  assert.equal(isLegalDelivery([{ type: "LEG_BYE", runs: 1 }]), true);
});

test("all batter run values from one through six are credited to the striker", () => {
  for (const batterRuns of [1, 2, 3, 4, 5, 6]) {
    const innings = createTestInnings();
    const result = applyDelivery(innings, command({ batterRuns }));

    assert.equal(result.delivery.totalRuns, batterRuns);
    assert.equal(result.innings.runs, batterRuns);
    assert.equal(result.innings.battingStats["batter-1"].runs, batterRuns);
    assert.equal(result.innings.battingStats["batter-2"].runs, 0);
    assert.equal(result.innings.battingStats["batter-2"].ballsFaced, 0);
  }
});

test("strike changes only for odd completed runs", () => {
  for (const [batterRuns, expectedStriker, completedRuns] of [
    [1, "batter-2", 1],
    [2, "batter-1", 2],
    [3, "batter-2", 3],
    [4, "batter-1", 4],
    [6, "batter-1", 6],
  ]) {
    const result = applyDelivery(createTestInnings(), command({ batterRuns }));

    assert.equal(result.innings.currentStrikerId, expectedStriker);
    assert.equal(result.delivery.completedRuns, completedRuns);
  }
});

test("strike rate is derived from batter runs and balls faced", () => {
  let innings = createTestInnings();
  assert.equal(innings.battingStats["batter-1"].strikeRate, 0);
  assert.equal(innings.battingStats["batter-2"].dismissalStatus, "NOT_OUT");

  innings = applyDelivery(
    innings,
    currentCommand(innings, { batterRuns: 2 }),
  ).innings;
  innings = applyDelivery(
    innings,
    currentCommand(innings, { batterRuns: 3 }),
  ).innings;

  assert.equal(innings.battingStats["batter-1"].runs, 5);
  assert.equal(innings.battingStats["batter-1"].ballsFaced, 2);
  assert.equal(innings.battingStats["batter-1"].strikeRate, 250);
  assert.equal(innings.battingStats["batter-2"].strikeRate, 0);
});

test("batting statistics reconcile with delivery-level scoring facts", () => {
  let innings = createTestInnings();
  const deliveries = [];
  const proposals = [
    { batterRuns: 0 },
    { batterRuns: 4 },
    { extras: [{ type: "WIDE", runs: 1 }] },
    { batterRuns: 1, extras: [{ type: "NO_BALL", runs: 1 }] },
    { extras: [{ type: "BYE", runs: 1 }] },
    { extras: [{ type: "LEG_BYE", runs: 2 }] },
    { batterRuns: 6 },
  ];

  for (const proposal of proposals) {
    const result = applyDelivery(
      innings,
      currentCommand(innings, proposal),
    );
    deliveries.push(result.delivery);
    innings = result.innings;
  }

  for (const [batterId, stats] of Object.entries(innings.battingStats)) {
    const batterDeliveries = deliveries.filter(
      (delivery) => delivery.strikerId === batterId,
    );
    const runs = batterDeliveries.reduce(
      (total, delivery) => total + delivery.batterRuns,
      0,
    );
    const ballsFaced = batterDeliveries.filter(
      (delivery) =>
        !delivery.extras.some((extra) => extra.type === "WIDE"),
    ).length;
    const legalBallsFaced = batterDeliveries.filter(
      (delivery) => delivery.isLegal,
    ).length;
    const fours = batterDeliveries.filter(
      (delivery) => delivery.batterRuns === 4,
    ).length;
    const sixes = batterDeliveries.filter(
      (delivery) => delivery.batterRuns === 6,
    ).length;
    const strikeRate =
      ballsFaced === 0 ? 0 : Number(((runs / ballsFaced) * 100).toFixed(2));

    assert.equal(stats.runs, runs);
    assert.equal(stats.ballsFaced, ballsFaced);
    assert.equal(stats.legalBallsFaced, legalBallsFaced);
    assert.equal(stats.fours, fours);
    assert.equal(stats.sixes, sixes);
    assert.equal(stats.strikeRate, strikeRate);
  }
});

test("odd byes and leg-byes rotate strike", () => {
  for (const type of ["BYE", "LEG_BYE"]) {
    const result = applyDelivery(
      createTestInnings(),
      command({ extras: [{ type, runs: 1 }] }),
    );

    assert.equal(result.delivery.completedRuns, 1);
    assert.equal(result.innings.currentStrikerId, "batter-2");
  }
});

test("wide and no-ball penalties do not count as running", () => {
  const widePenalty = applyDelivery(
    createTestInnings(),
    command({ extras: [{ type: "WIDE", runs: 1 }] }),
  );
  const noBallPenalty = applyDelivery(
    createTestInnings(),
    command({ extras: [{ type: "NO_BALL", runs: 1 }] }),
  );

  assert.equal(widePenalty.delivery.completedRuns, 0);
  assert.equal(widePenalty.innings.currentStrikerId, "batter-1");
  assert.equal(noBallPenalty.delivery.completedRuns, 0);
  assert.equal(noBallPenalty.innings.currentStrikerId, "batter-1");
});

test("wide and no-ball running rotate strike after the penalty", () => {
  const wideRunning = applyDelivery(
    createTestInnings(),
    command({ extras: [{ type: "WIDE", runs: 2 }] }),
  );
  const noBallRunning = applyDelivery(
    createTestInnings(),
    command({ extras: [{ type: "NO_BALL", runs: 2 }] }),
  );

  assert.equal(wideRunning.delivery.completedRuns, 1);
  assert.equal(wideRunning.innings.currentStrikerId, "batter-2");
  assert.equal(noBallRunning.delivery.completedRuns, 1);
  assert.equal(noBallRunning.innings.currentStrikerId, "batter-2");
});

test("boundary on the last ball gets exactly the over-end exchange", () => {
  let innings = createTestInnings();

  for (let index = 0; index < 5; index += 1) {
    innings = applyDelivery(innings, currentCommand(innings)).innings;
  }

  const result = applyDelivery(
    innings,
    currentCommand(innings, { batterRuns: 4 }),
  );

  assert.equal(result.delivery.completedRuns, 4);
  assert.equal(result.events.overCompleted, true);
  assert.equal(result.events.strikeChanged, true);
  assert.equal(result.innings.currentStrikerId, "batter-2");
  assert.equal(result.innings.currentNonStrikerId, "batter-1");
});

test("odd completed runs on the last ball and over exchange cancel out", () => {
  let innings = createTestInnings();

  for (let index = 0; index < 5; index += 1) {
    innings = applyDelivery(innings, currentCommand(innings)).innings;
  }

  const result = applyDelivery(
    innings,
    currentCommand(innings, { batterRuns: 1 }),
  );

  assert.equal(result.events.overCompleted, true);
  assert.equal(result.events.strikeChanged, false);
  assert.equal(result.innings.currentStrikerId, "batter-1");
  assert.equal(result.innings.currentNonStrikerId, "batter-2");
});

test("team score reconciles to the sum of delivery totals", () => {
  let innings = createTestInnings();
  let deliveriesTotal = 0;
  const proposedDeliveries = [
    { batterRuns: 0 },
    { batterRuns: 3 },
    { batterRuns: 0, extras: [{ type: "WIDE", runs: 2 }] },
    { batterRuns: 4, extras: [{ type: "NO_BALL", runs: 1 }] },
    { batterRuns: 0, extras: [{ type: "BYE", runs: 4 }] },
    { batterRuns: 0, extras: [{ type: "LEG_BYE", runs: 2 }] },
  ];

  for (const proposed of proposedDeliveries) {
    const result = applyDelivery(
      innings,
      command({
        ...proposed,
        strikerId: innings.currentStrikerId,
        nonStrikerId: innings.currentNonStrikerId,
      }),
    );
    deliveriesTotal += result.delivery.totalRuns;
    innings = result.innings;
  }

  assert.equal(innings.runs, deliveriesTotal);
});

test("caught dismissal increments wickets and bowler wickets", () => {
  const innings = createTestInnings();

  const result = applyDelivery(
    innings,
    command({
      dismissal: {
        playerId: "batter-1",
        type: "CAUGHT",
        fielderId: "fielder-1",
      },
    }),
  );

  assert.equal(result.innings.wickets, 1);
  assert.equal(result.innings.bowlingStats["bowler-1"].wickets, 1);
  assert.equal(result.innings.fieldingStats["fielder-1"].catches, 1);
  assert.equal(result.innings.battingStats["batter-1"].dismissed, true);
  assert.equal(
    result.innings.battingStats["batter-1"].dismissalStatus,
    "DISMISSED",
  );
  assert.equal(
    result.innings.battingStats["batter-1"].primaryFielderId,
    "fielder-1",
  );
  assert.equal(result.events.wicketFell, true);
});

test("run out increments wickets but is not credited to the bowler", () => {
  const innings = createTestInnings();

  const result = applyDelivery(
    innings,
    command({
      dismissal: {
        playerId: "batter-1",
        type: "RUN_OUT",
        fielderId: "fielder-1",
      },
      incident: runOutIncident(),
    }),
  );

  assert.equal(result.innings.wickets, 1);
  assert.equal(result.innings.bowlingStats["bowler-1"].wickets, 0);
  assert.equal(result.innings.fieldingStats["fielder-1"].runOuts, 1);
});

test("six legal balls complete the over", () => {
  let innings = createTestInnings();

  for (let i = 0; i < 6; i += 1) {
    const result = applyDelivery(innings, command());
    innings = result.innings;

    if (i === 5) {
      assert.equal(result.events.overCompleted, true);
    }
  }

  assert.equal(innings.legalBalls, 6);
  assert.equal(innings.overRecords[1].completed, true);
});

test("six deliveries including one wide do not complete the over", () => {
  let innings = createTestInnings();
  let result;

  for (let index = 0; index < 6; index += 1) {
    result = applyDelivery(
      innings,
      currentCommand(innings, {
        extras: index === 2 ? [{ type: "WIDE", runs: 1 }] : [],
      }),
    );
    innings = result.innings;
  }

  assert.equal(result.events.overCompleted, false);
  assert.equal(innings.legalBalls, 5);
  assert.equal(innings.overRecords[1].attempts, 6);
  assert.equal(innings.overRecords[1].legalBalls, 5);
  assert.equal(result.delivery.overNumber, 1);
  assert.equal(result.delivery.attemptNumber, 6);

  result = applyDelivery(innings, currentCommand(innings));
  assert.equal(result.events.overCompleted, true);
  assert.equal(result.delivery.overNumber, 1);
  assert.equal(result.delivery.attemptNumber, 7);
  assert.equal(result.innings.legalBalls, 6);
});

test("six deliveries including one no-ball do not complete the over", () => {
  let innings = createTestInnings();
  let result;

  for (let index = 0; index < 6; index += 1) {
    result = applyDelivery(
      innings,
      currentCommand(innings, {
        extras: index === 4 ? [{ type: "NO_BALL", runs: 1 }] : [],
      }),
    );
    innings = result.innings;
  }

  assert.equal(result.events.overCompleted, false);
  assert.equal(innings.legalBalls, 5);
  assert.equal(innings.overRecords[1].attempts, 6);
  assert.equal(innings.overRecords[1].legalBalls, 5);
  assert.equal(result.delivery.overNumber, 1);
  assert.equal(result.delivery.attemptNumber, 6);
});

test("multiple wides remain in the same over without advancing legal balls", () => {
  let innings = createTestInnings();
  let result;

  for (let index = 0; index < 6; index += 1) {
    result = applyDelivery(
      innings,
      currentCommand(innings, {
        extras: index === 1 || index === 4 ? [{ type: "WIDE", runs: 1 }] : [],
      }),
    );
    innings = result.innings;
  }

  assert.equal(innings.legalBalls, 4);
  assert.equal(innings.overRecords[1].attempts, 6);
  assert.equal(innings.overRecords[1].legalBalls, 4);
  assert.equal(innings.overRecords[1].completed, false);
  assert.equal(result.delivery.overNumber, 1);
  assert.equal(result.events.overCompleted, false);
});

test("over numbering advances only after six legal balls", () => {
  let innings = createTestInnings();

  const wide = applyDelivery(
    innings,
    currentCommand(innings, { extras: [{ type: "WIDE", runs: 1 }] }),
  );
  assert.equal(wide.delivery.overNumber, 1);
  assert.equal(wide.delivery.attemptNumber, 1);
  assert.equal(wide.innings.legalBalls, 0);
  innings = wide.innings;

  for (let index = 0; index < 6; index += 1) {
    innings = applyDelivery(innings, currentCommand(innings)).innings;
  }

  const nextOver = applyDelivery(
    innings,
    currentCommand(innings, { bowlerId: "outsider" }),
  );
  assert.equal(nextOver.delivery.overNumber, 2);
  assert.equal(nextOver.delivery.attemptNumber, 1);
  assert.equal(nextOver.innings.legalBalls, 7);
});

test("a wide does not complete an over", () => {
  const innings = createTestInnings();

  const result = applyDelivery(
    innings,
    command({
      extras: [{ type: "WIDE", runs: 1 }],
    }),
  );

  assert.equal(result.events.overCompleted, false);
  assert.equal(result.innings.overRecords[1].legalBalls, 0);
});

test("the original innings object is not mutated", () => {
  const innings = createTestInnings();

  applyDelivery(innings, command({ batterRuns: 4 }));

  assert.equal(innings.runs, 0);
  assert.equal(innings.legalBalls, 0);
});

test("a valid delivery is accepted against the playing XI", () => {
  const innings = createTestInnings();

  const result = applyDelivery(innings, command({ batterRuns: 2 }));

  assert.equal(result.innings.runs, 2);
  assert.equal(result.innings.legalBalls, 1);
});

test("missing striker returns a structured validation error without mutation", () => {
  const innings = createTestInnings();
  const before = structuredClone(innings);

  assert.throws(
    () => applyDelivery(innings, command({ strikerId: undefined })),
    (error) =>
      error.name === "CricketValidationError" &&
      error.code === "INVALID_DELIVERY" &&
      Array.isArray(error.details.issues),
  );
  assert.deepEqual(innings, before);
});

test("striker and non-striker must be distinct", () => {
  const innings = createTestInnings();

  assert.throws(
    () => applyDelivery(innings, command({ nonStrikerId: "batter-1" })),
    /must differ/,
  );
});

test("bowler must belong to the bowling team", () => {
  const innings = createTestInnings();

  assert.throws(
    () => applyDelivery(innings, command({ bowlerId: "batter-3" })),
    /correct team/,
  );
});

test("both batters must belong to the batting team", () => {
  const innings = createTestInnings();

  assert.throws(
    () => applyDelivery(innings, command({ nonStrikerId: "outsider" })),
    /correct team/,
  );
});

test("negative batter runs are rejected", () => {
  const innings = createTestInnings();

  assert.throws(
    () => applyDelivery(innings, command({ batterRuns: -1 })),
    /delivery command structure/,
  );
});

test("batting-side penalty awards are included in delivery and innings totals", () => {
  const innings = createTestInnings();

  const result = applyDelivery(
    innings,
    command({ extras: [{ type: "PENALTY", runs: 5 }] }),
  );
  assert.equal(result.delivery.totalRuns, 5);
  assert.equal(result.delivery.extrasBreakdown.penaltyRuns, 5);
  assert.equal(result.delivery.extrasBreakdown.totalExtraRuns, 5);
  assert.equal(result.innings.runs, 5);
  assert.equal(result.innings.overRecords[1].teamRuns, 5);
});

test("incompatible or duplicate extras are rejected", () => {
  const invalidExtras = [
    [
      { type: "WIDE", runs: 1 },
      { type: "BYE", runs: 1 },
    ],
    [
      { type: "BYE", runs: 1 },
      { type: "LEG_BYE", runs: 1 },
    ],
    [
      { type: "BYE", runs: 1 },
      { type: "BYE", runs: 2 },
    ],
  ];

  for (const extras of invalidExtras) {
    assert.throws(
      () => applyDelivery(createTestInnings(), command({ extras })),
      /delivery command structure|cannot be both|cannot also be|Duplicate extra/,
    );
  }
});

test("NONE is accepted only as a zero-run extra marker", () => {
  const innings = createTestInnings();

  const result = applyDelivery(
    innings,
    command({ extras: [{ type: "NONE", runs: 0 }] }),
  );

  assert.equal(result.innings.runs, 0);
  assert.equal(result.innings.legalBalls, 1);
});

test("a wicket flag without dismissal details is rejected", () => {
  const innings = createTestInnings();

  assert.throws(
    () => applyDelivery(innings, { ...command(), wicket: true }),
    /delivery command structure/,
  );
});

test("a dismissed batter cannot participate in another delivery", () => {
  const innings = createTestInnings();
  innings.dismissedPlayerIds = ["batter-1"];

  assert.throws(
    () => applyDelivery(innings, command()),
    /dismissed or retired striker/,
  );
});

test("a completed innings rejects additional deliveries", () => {
  const innings = createTestInnings();
  innings.status = "COMPLETED";

  assert.throws(
    () => applyDelivery(innings, command()),
    /completed or abandoned innings/,
  );
});

test("bowler cannot bowl consecutive overs", () => {
  const innings = createTestInnings();
  innings.legalBalls = 6;
  innings.lastCompletedOverBowlerId = "bowler-1";

  assert.throws(
    () => applyDelivery(innings, command()),
    /cannot bowl consecutive overs/,
  );
});

test("bowler cannot exceed four completed overs", () => {
  const innings = createTestInnings();
  innings.bowlingStats["bowler-1"] = { legalBalls: 24 };

  assert.throws(
    () => applyDelivery(innings, command()),
    /maximum four overs/,
  );
});

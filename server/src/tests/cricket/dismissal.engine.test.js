import test from "node:test";
import assert from "node:assert/strict";

import { createInnings } from "../../modules/cricket/engine/innings.engine.js";
import {
  applyDelivery,
  applyPreDeliveryRunOut,
} from "../../modules/cricket/engine/delivery.engine.js";
import { getDismissalDetails } from "../../modules/cricket/engine/dismissal.engine.js";

function createDismissalScenario({ wickets = 0 } = {}) {
  const innings = createInnings({
    inningsNumber: 1,
    battingTeamId: "team-a",
    bowlingTeamId: "team-b",
    strikerId: "batter-1",
    nonStrikerId: "batter-2",
    participatingPlayers: [
      { id: "batter-1", teamId: "team-a", role: "BATTER" },
      {
        id: "batter-2",
        teamId: "team-a",
        role: "BATTER",
        battingPosition: 2,
      },
      {
        id: "batter-3",
        teamId: "team-a",
        role: "BATTER",
        battingPosition: 3,
      },
      {
        id: "batter-4",
        teamId: "team-a",
        role: "BATTER",
        battingPosition: 4,
      },
      { id: "bowler-1", teamId: "team-b", role: "BOWLER" },
      {
        id: "fielder-1",
        teamId: "team-b",
        role: "WICKET_KEEPER",
        isWicketKeeper: true,
      },
      { id: "fielder-2", teamId: "team-b", role: "BOWLER" },
    ],
  });
  innings.wickets = wickets;

  return {
    innings,
    command: (dismissal, incident) => ({
      strikerId: "batter-1",
      nonStrikerId: "batter-2",
      bowlerId: "bowler-1",
      batterRuns: 0,
      extras: [],
      dismissal,
      ...(incident ? { incident } : {}),
    }),
  };
}

function runOutIncident({
  incidentType = "DELIVERY",
  wicketBrokenAt = "STRIKER_END",
  strikerEndBatterIdAtIncident = "batter-1",
  nonStrikerEndBatterIdAtIncident = "batter-2",
  batterOutOfGroundId = "batter-1",
  crossedAtIncident = false,
  runInProgress = false,
  completedRunsBeforeIncident = 0,
} = {}) {
  return {
    incidentType,
    wicketBrokenAt,
    strikerEndBatterIdAtIncident,
    nonStrikerEndBatterIdAtIncident,
    batterOutOfGroundId,
    crossedAtIncident,
    runInProgress,
    completedRunsBeforeIncident,
  };
}

test("bowled dismissal is credited to the bowler", () => {
  const result = getDismissalDetails({
    playerId: "batter-1",
    type: "BOWLED",
  });

  assert.equal(result.isBowlerCredited, true);
});

test("caught dismissal is credited to the bowler", () => {
  const result = getDismissalDetails({
    playerId: "batter-1",
    type: "CAUGHT",
    fielderId: "fielder-1",
  });

  assert.equal(result.isBowlerCredited, true);
});

test("run out is not credited to the bowler", () => {
  const result = getDismissalDetails({
    playerId: "batter-1",
    type: "RUN_OUT",
    fielderId: "fielder-1",
  });

  assert.equal(result.isBowlerCredited, false);
});

test("returns null when there is no dismissal", () => {
  assert.equal(getDismissalDetails(null), null);
});

for (const type of ["BOWLED", "CAUGHT", "LBW", "STUMPED", "HIT_WICKET"]) {
  test(`${type.toLowerCase()} dismissal records one wicket and credits the bowler`, () => {
    const { innings, command } = createDismissalScenario();
    const dismissal = {
      playerId: "batter-1",
      type,
      ...(type === "CAUGHT" || type === "STUMPED"
        ? { fielderId: "fielder-1" }
        : {}),
    };

    const result = applyDelivery(innings, command(dismissal));

    assert.equal(result.innings.wickets, 1);
    assert.deepEqual(result.innings.dismissedPlayerIds, ["batter-1"]);
    assert.equal(result.delivery.dismissal.type, type);
    assert.equal(result.delivery.dismissal.dismissedPlayerId, "batter-1");
    assert.equal(result.innings.battingStats["batter-1"].dismissed, true);
    assert.equal(
      result.innings.battingStats["batter-1"].dismissalStatus,
      "DISMISSED",
    );
    assert.equal(result.innings.battingStats["batter-1"].dismissalType, type);
    assert.equal(
      result.innings.battingStats["batter-1"].primaryFielderId,
      type === "CAUGHT" || type === "STUMPED" ? "fielder-1" : null,
    );
    assert.equal(result.innings.bowlingStats["bowler-1"].wickets, 1);
    assert.equal(result.events.wicketFell, true);

    if (type === "CAUGHT") {
      assert.equal(result.innings.fieldingStats["fielder-1"].catches, 1);
    }
    if (type === "STUMPED") {
      assert.equal(result.innings.fieldingStats["fielder-1"].stumpings, 1);
    }
  });
}

for (const type of ["OBSTRUCTING_FIELD", "HIT_THE_BALL_TWICE"]) {
  test(`${type.toLowerCase()} dismissal is accepted and not credited to the bowler`, () => {
    const { innings, command } = createDismissalScenario();
    const result = applyDelivery(
      innings,
      command({ dismissedPlayerId: "batter-1", type }),
    );

    assert.equal(result.innings.wickets, 1);
    assert.equal(result.innings.battingStats["batter-1"].dismissalType, type);
    assert.equal(result.innings.bowlingStats["bowler-1"].wickets, 0);
  });
}

test("run out records the fielder but does not credit the bowler", () => {
  const { innings, command } = createDismissalScenario();
  const result = applyDelivery(
    innings,
    command(
      {
        playerId: "batter-1",
        type: "RUN_OUT",
        fielderId: "fielder-1",
        assistingFielderId: "fielder-2",
      },
      runOutIncident(),
    ),
  );

  assert.equal(result.innings.wickets, 1);
  assert.deepEqual(result.innings.dismissedPlayerIds, ["batter-1"]);
  assert.equal(result.delivery.dismissal.primaryFielderId, "fielder-1");
  assert.equal(result.innings.bowlingStats["bowler-1"].wickets, 0);
  assert.equal(result.innings.fieldingStats["fielder-1"].runOuts, 1);
  assert.equal(result.innings.fieldingStats["fielder-2"].runOuts, 1);
  assert.equal(result.batterChanges.incomingBatterId, "batter-3");
  assert.equal(result.delivery.strikerAfterId, "batter-3");
  assert.equal(result.delivery.nonStrikerAfterId, "batter-2");
});

test("dismissed batter is replaced by the next eligible lineup batter", () => {
  const { innings, command } = createDismissalScenario();
  const result = applyDelivery(
    innings,
    command({ dismissedPlayerId: "batter-1", type: "BOWLED" }),
  );

  assert.equal(result.batterChanges.dismissedPlayerId, "batter-1");
  assert.equal(result.batterChanges.incomingBatterId, "batter-3");
  assert.equal(result.innings.currentStrikerId, "batter-3");
  assert.equal(result.innings.currentNonStrikerId, "batter-2");
  assert.equal(result.innings.battedPlayerIds.includes("batter-3"), true);
  assert.equal(
    result.innings.battingStats["batter-3"].dismissalStatus,
    "NOT_OUT",
  );
  assert.equal(result.innings.battingStats["batter-3"].strikeRate, 0);
  assert.equal(
    [
      result.innings.currentStrikerId,
      result.innings.currentNonStrikerId,
    ].includes("batter-1"),
    false,
  );
});

test("previously dismissed players are skipped when selecting a replacement", () => {
  const { innings, command } = createDismissalScenario();
  innings.dismissedPlayerIds = ["batter-3"];
  innings.battingStats["batter-3"] = { dismissed: true };

  const result = applyDelivery(
    innings,
    command({ dismissedPlayerId: "batter-1", type: "BOWLED" }),
  );

  assert.equal(result.batterChanges.incomingBatterId, "batter-4");
  assert.equal(result.innings.currentStrikerId, "batter-4");
  assert.equal(result.innings.battedPlayerIds.includes("batter-3"), false);
});

test("an active batter is not selected again when appearance history is absent", () => {
  const { innings, command } = createDismissalScenario();
  innings.battedPlayerIds = [];

  const result = applyDelivery(
    innings,
    command({ dismissedPlayerId: "batter-1", type: "BOWLED" }),
  );

  assert.equal(result.batterChanges.incomingBatterId, "batter-3");
  assert.equal(result.innings.battedPlayerIds.includes("batter-2"), true);
  assert.equal(result.innings.battedPlayerIds.includes("batter-3"), true);
  assert.notEqual(
    result.innings.currentStrikerId,
    result.innings.currentNonStrikerId,
  );
});

test("batting-lineup order determines the incoming batter position", () => {
  const { innings, command } = createDismissalScenario();
  innings.battingLineup = ["batter-1", "batter-2", "batter-4", "batter-3"];

  const result = applyDelivery(
    innings,
    command({ dismissedPlayerId: "batter-1", type: "BOWLED" }),
  );

  assert.equal(result.batterChanges.incomingBatterId, "batter-4");
  assert.equal(result.delivery.strikerAfterId, "batter-4");
});

test("players outside the batting team are not eligible replacements", () => {
  const { innings, command } = createDismissalScenario();
  innings.battingLineup = ["batter-1", "batter-2", "bowler-1", "batter-3"];

  const result = applyDelivery(
    innings,
    command({ dismissedPlayerId: "batter-1", type: "BOWLED" }),
  );

  assert.equal(result.batterChanges.incomingBatterId, "batter-3");
  assert.equal(result.innings.currentStrikerId, "batter-3");
});

test("inactive squad members are skipped during batter replacement", () => {
  const { innings, command } = createDismissalScenario();
  innings.participatingPlayers = innings.participatingPlayers.map((player) =>
    player.id === "batter-3" ? { ...player, isPlaying: false } : player,
  );

  const result = applyDelivery(
    innings,
    command({ dismissedPlayerId: "batter-1", type: "BOWLED" }),
  );

  assert.equal(result.batterChanges.incomingBatterId, "batter-4");
  assert.equal(result.innings.currentStrikerId, "batter-4");
});

test("run out at non-striker end derives the dismissed batter and replacement ends", () => {
  const { innings, command } = createDismissalScenario();
  const result = applyDelivery(
    innings,
    command(
      {
        type: "RUN_OUT",
        primaryFielderId: "fielder-1",
      },
      runOutIncident({
        wicketBrokenAt: "NON_STRIKER_END",
        batterOutOfGroundId: "batter-2",
      }),
    ),
  );

  assert.deepEqual(result.innings.dismissedPlayerIds, ["batter-2"]);
  assert.equal(result.batterChanges.incomingBatterId, "batter-3");
  assert.equal(result.delivery.strikerAfterId, "batter-1");
  assert.equal(result.delivery.nonStrikerAfterId, "batter-3");
});

test("wicket transition and over-end exchange are applied exactly once", () => {
  const { innings, command } = createDismissalScenario();
  let state = innings;

  for (let index = 0; index < 5; index += 1) {
    state = applyDelivery(state, command(null)).innings;
  }

  const result = applyDelivery(
    state,
    command({
      dismissedPlayerId: "batter-1",
      type: "CAUGHT",
      primaryFielderId: "fielder-1",
    }),
  );

  assert.equal(result.events.overCompleted, true);
  assert.equal(result.delivery.strikerAfterId, "batter-2");
  assert.equal(result.delivery.nonStrikerAfterId, "batter-3");
});

test("crossed run-out uses the incident end occupancy to place the survivor", () => {
  const { innings, command } = createDismissalScenario();
  const result = applyDelivery(
    innings,
    command(
      {
        type: "RUN_OUT",
        primaryFielderId: "fielder-1",
      },
      runOutIncident({
        strikerEndBatterIdAtIncident: "batter-2",
        nonStrikerEndBatterIdAtIncident: "batter-1",
        batterOutOfGroundId: "batter-2",
        crossedAtIncident: true,
        runInProgress: true,
      }),
    ),
  );

  assert.deepEqual(result.innings.dismissedPlayerIds, ["batter-2"]);
  assert.equal(result.delivery.strikerAfterId, "batter-3");
  assert.equal(result.delivery.nonStrikerAfterId, "batter-1");
});

test("uncrossed run-out uses completed runs to resolve ends and cancels the run in progress", () => {
  const { innings, command } = createDismissalScenario();
  const deliveryCommand = command(
    {
      type: "RUN_OUT",
      primaryFielderId: "fielder-1",
    },
    runOutIncident({
      wicketBrokenAt: "NON_STRIKER_END",
      strikerEndBatterIdAtIncident: "batter-2",
      nonStrikerEndBatterIdAtIncident: "batter-1",
      batterOutOfGroundId: "batter-1",
      runInProgress: true,
      completedRunsBeforeIncident: 1,
    }),
  );
  deliveryCommand.batterRuns = 1;
  const result = applyDelivery(
    innings,
    deliveryCommand,
  );

  assert.equal(result.delivery.totalRuns, 1);
  assert.equal(result.innings.runs, 1);
  assert.equal(result.innings.battingStats["batter-1"].runs, 1);
  assert.equal(result.delivery.strikerAfterId, "batter-2");
  assert.equal(result.delivery.nonStrikerAfterId, "batter-3");
});

test("caught dismissal cannot credit runs completed before the catch", () => {
  const { innings, command } = createDismissalScenario();
  const caughtCommand = command({
    type: "CAUGHT",
    dismissedPlayerId: "batter-1",
    primaryFielderId: "fielder-1",
  });
  caughtCommand.batterRuns = 2;

  assert.throws(
    () => applyDelivery(innings, caughtCommand),
    /Runs completed before a catch cannot be scored/,
  );
});

test("canonical LLD dismissal fields are accepted and normalized", () => {
  const { innings, command } = createDismissalScenario();
  const result = applyDelivery(
    innings,
    command({
      dismissedPlayerId: "batter-1",
      type: "CAUGHT",
      primaryFielderId: "fielder-1",
    }),
  );

  assert.deepEqual(result.delivery.dismissal, {
    type: "CAUGHT",
    dismissedPlayerId: "batter-1",
    primaryFielderId: "fielder-1",
  });
});

test("caught, run-out, and stumping dismissals require a fielding player", () => {
  const { innings, command } = createDismissalScenario();

  for (const type of ["CAUGHT", "RUN_OUT", "STUMPED"]) {
    assert.throws(
      () =>
        applyDelivery(
          innings,
          command(
            { playerId: "batter-1", type },
            type === "RUN_OUT" ? runOutIncident() : undefined,
          ),
        ),
      /requires primaryFielderId/,
    );
  }
});

test("stumping must be attributed to the participating wicketkeeper", () => {
  const { innings, command } = createDismissalScenario();
  innings.participatingPlayers = innings.participatingPlayers.map((player) =>
    player.id === "fielder-1"
      ? { ...player, role: "BOWLER", isWicketKeeper: false }
      : player,
  );

  assert.throws(
    () =>
      applyDelivery(
        innings,
        command({
          dismissedPlayerId: "batter-1",
          type: "STUMPED",
          primaryFielderId: "fielder-1",
        }),
      ),
    /participating wicketkeeper/,
  );
});

test("wides and no-balls reject dismissal types not allowed by the laws", () => {
  const scenarios = [
    {
      extras: [{ type: "WIDE", runs: 1 }],
      dismissal: { dismissedPlayerId: "batter-1", type: "BOWLED" },
      message: /not valid on a wide/,
    },
    {
      extras: [{ type: "NO_BALL", runs: 1 }],
      dismissal: {
        dismissedPlayerId: "batter-1",
        type: "BOWLED",
      },
      message: /not valid on a no-ball/,
    },
  ];

  for (const scenario of scenarios) {
    const { innings, command } = createDismissalScenario();
    const deliveryCommand = command(scenario.dismissal);
    deliveryCommand.extras = scenario.extras;

    assert.throws(
      () => applyDelivery(innings, deliveryCommand),
      scenario.message,
    );
  }
});

test("run outs remain valid on wides and no-balls", () => {
  for (const extraType of ["WIDE", "NO_BALL"]) {
    const { innings, command } = createDismissalScenario();
    const deliveryCommand = command(
      { type: "RUN_OUT", primaryFielderId: "fielder-1" },
      runOutIncident(),
    );
    deliveryCommand.extras = [{ type: extraType, runs: 1 }];

    const result = applyDelivery(innings, deliveryCommand);

    assert.equal(result.innings.wickets, 1);
    assert.equal(result.innings.legalBalls, 0);
    assert.equal(result.innings.bowlingStats["bowler-1"].wickets, 0);
    assert.equal(result.innings.freeHitPending, extraType === "NO_BALL");
  }
});

test("stumping is valid on a wide when attributed to the wicketkeeper", () => {
  const { innings, command } = createDismissalScenario();
  const deliveryCommand = command({
    type: "STUMPED",
    dismissedPlayerId: "batter-1",
    primaryFielderId: "fielder-1",
  });
  deliveryCommand.extras = [{ type: "WIDE", runs: 1 }];

  const result = applyDelivery(innings, deliveryCommand);

  assert.equal(result.innings.wickets, 1);
  assert.equal(result.innings.runs, 1);
  assert.equal(result.innings.legalBalls, 0);
  assert.equal(result.innings.fieldingStats["fielder-1"].stumpings, 1);
});

test("pre-delivery run-out records a dismissal without a ball attempt", () => {
  const { innings } = createDismissalScenario();
  const result = applyPreDeliveryRunOut(innings, {
    bowlerId: "bowler-1",
    dismissal: {
      type: "RUN_OUT",
      primaryFielderId: "bowler-1",
      assistingFielderId: "fielder-2",
    },
    incident: {
      ...runOutIncident({
        incidentType: "PRE_DELIVERY",
        wicketBrokenAt: "NON_STRIKER_END",
        batterOutOfGroundId: "batter-2",
      }),
    },
  });

  assert.equal(result.delivery, null);
  assert.equal(result.event.deliveryAttemptRecorded, false);
  assert.equal(result.event.legalBallConsumed, false);
  assert.equal(result.innings.legalBalls, 0);
  assert.equal(result.innings.wickets, 1);
  assert.deepEqual(result.innings.dismissedPlayerIds, ["batter-2"]);
  assert.equal(result.batterChanges.incomingBatterId, "batter-3");
  assert.equal(result.innings.currentStrikerId, "batter-1");
  assert.equal(result.innings.currentNonStrikerId, "batter-3");
  assert.equal(
    result.innings.battingStats["batter-2"].dismissalStatus,
    "DISMISSED",
  );
  assert.equal(
    result.innings.battingStats["batter-2"].primaryFielderId,
    "bowler-1",
  );
  assert.equal(result.innings.fieldingStats["bowler-1"].runOuts, 1);
  assert.equal(result.innings.fieldingStats["fielder-2"].runOuts, 1);
});

test("the tenth wicket ends the innings without introducing another batter", () => {
  const { innings, command } = createDismissalScenario({ wickets: 9 });
  const result = applyDelivery(
    innings,
    command({ dismissedPlayerId: "batter-1", type: "BOWLED" }),
  );

  assert.equal(result.innings.wickets, 10);
  assert.equal(result.batterChanges.incomingBatterId, null);
  assert.equal(result.innings.currentStrikerId, null);
  assert.equal(result.innings.currentNonStrikerId, "batter-2");
  assert.equal(result.innings.battedPlayerIds.includes("batter-3"), false);
  assert.equal(result.innings.status, "COMPLETED");
});

test("pre-delivery tenth wicket also leaves the incoming position empty", () => {
  const { innings } = createDismissalScenario({ wickets: 9 });
  const result = applyPreDeliveryRunOut(innings, {
    bowlerId: "bowler-1",
    dismissal: { type: "RUN_OUT", primaryFielderId: "bowler-1" },
    incident: runOutIncident({
      incidentType: "PRE_DELIVERY",
      wicketBrokenAt: "NON_STRIKER_END",
      batterOutOfGroundId: "batter-2",
    }),
  });

  assert.equal(result.innings.wickets, 10);
  assert.equal(result.batterChanges.incomingBatterId, null);
  assert.equal(result.innings.currentStrikerId, "batter-1");
  assert.equal(result.innings.currentNonStrikerId, null);
  assert.equal(result.innings.battedPlayerIds.includes("batter-3"), false);
  assert.equal(result.innings.status, "COMPLETED");
});

test("target reached on a dismissal delivery prevents batter replacement", () => {
  const { innings, command } = createDismissalScenario();
  innings.inningsNumber = 2;
  innings.runs = 9;
  innings.target = 10;

  const result = applyDelivery(innings, {
    ...command(
      { type: "RUN_OUT", primaryFielderId: "fielder-1" },
      runOutIncident({
        wicketBrokenAt: "NON_STRIKER_END",
        strikerEndBatterIdAtIncident: "batter-2",
        nonStrikerEndBatterIdAtIncident: "batter-1",
        batterOutOfGroundId: "batter-1",
        crossedAtIncident: true,
        completedRunsBeforeIncident: 1,
      }),
    ),
    extras: [{ type: "BYE", runs: 1 }],
  });

  assert.equal(result.innings.runs, 10);
  assert.equal(result.batterChanges.incomingBatterId, null);
  assert.equal(result.innings.currentStrikerId, "batter-2");
  assert.equal(result.innings.currentNonStrikerId, null);
  assert.equal(result.innings.status, "COMPLETED");
});

test("pre-delivery dismissal is rejected after innings completion", () => {
  const { innings } = createDismissalScenario();
  innings.inningsNumber = 2;
  innings.target = 10;
  innings.runs = 10;

  assert.throws(
    () =>
      applyPreDeliveryRunOut(innings, {
        bowlerId: "bowler-1",
        dismissal: { type: "RUN_OUT", primaryFielderId: "bowler-1" },
        incident: runOutIncident({
          incidentType: "PRE_DELIVERY",
          wicketBrokenAt: "NON_STRIKER_END",
          batterOutOfGroundId: "batter-2",
        }),
      }),
    /after the innings has ended/,
  );
});

test("run-out incident must not identify a dismissed batter at the wrong end", () => {
  const { innings, command } = createDismissalScenario();

  assert.throws(
    () =>
      applyDelivery(
        innings,
        command(
          { type: "RUN_OUT", primaryFielderId: "fielder-1" },
          runOutIncident({
            wicketBrokenAt: "STRIKER_END",
            batterOutOfGroundId: "batter-2",
          }),
        ),
      ),
    /must occupy the end where the wicket was broken/,
  );
});

test("dismissal of a player who is not one of the current batters is rejected", () => {
  const { innings, command } = createDismissalScenario();

  assert.throws(
    () =>
      applyDelivery(
        innings,
        command(
          {
            dismissedPlayerId: "fielder-1",
            type: "RUN_OUT",
            fielderId: "fielder-1",
          },
          runOutIncident(),
        ),
      ),
    /does not match the run-out incident/,
  );
});

test("unsupported dismissal types are rejected", () => {
  const { innings, command } = createDismissalScenario();

  assert.throws(
    () =>
      applyDelivery(
        innings,
        command({ playerId: "batter-1", type: "TIMED_OUT" }),
      ),
    /delivery command structure/,
  );
});

test("the same batter cannot be dismissed twice", () => {
  const { innings, command } = createDismissalScenario();
  const first = applyDelivery(
    innings,
    command({ playerId: "batter-1", type: "BOWLED" }),
  );

  assert.throws(() =>
    applyDelivery(
      first.innings,
      command({ playerId: "batter-1", type: "BOWLED" }),
    ),
  );
  assert.equal(first.innings.wickets, 1);
});

test("the tenth wicket completes the innings and cannot be counted again", () => {
  const { innings, command } = createDismissalScenario({ wickets: 9 });
  const finalWicket = applyDelivery(
    innings,
    command({ playerId: "batter-1", type: "BOWLED" }),
  );

  assert.equal(finalWicket.innings.wickets, 10);
  assert.equal(finalWicket.innings.status, "COMPLETED");
  assert.equal(finalWicket.events.inningsCompleted, true);
  assert.throws(
    () =>
      applyDelivery(
        finalWicket.innings,
        command({ playerId: "batter-1", type: "BOWLED" }),
      ),
    /completed or abandoned innings/,
  );
});

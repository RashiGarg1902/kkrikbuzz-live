import {
  DISMISSAL_TYPES,
  MATCH_RULES,
  INNINGS_STATUS,
} from "../constants/rules.js";
import { validateDeliveryCommand } from "../validators/delivery.validator.js";
import { CricketValidationError } from "../validators/delivery.validator.js";
import { preDeliveryRunOutSchema } from "../validators/delivery.schema.js";
import {
  createBatterStatistics,
  recordFieldingDismissal,
  updateStatistics,
} from "./statistics.engine.js";
import { calculateDeliveryRuns, isLegalDelivery } from "./runs.engine.js";
import { getInningsResult } from "./innings.engine.js";
import {
  calculateCompletedRuns,
  placeBattersAfterWicket,
  rotateBattingEnds,
} from "./strike.engine.js";

function getBatterEnd(incident, playerId) {
  return incident.strikerEndBatterIdAtIncident === playerId
    ? "STRIKER_END"
    : "NON_STRIKER_END";
}

function selectIncomingBatter(innings) {
  const unavailable = new Set([
    ...(innings.battedPlayerIds ?? []),
    ...(innings.dismissedPlayerIds ?? []),
    ...(innings.retiredPlayerIds ?? []),
    innings.currentStrikerId,
    innings.currentNonStrikerId,
  ]);

  return (
    (innings.battingLineup ?? []).find((playerId) => {
      if (unavailable.has(playerId)) return false;
      const player = (innings.participatingPlayers ?? []).find(
        (candidate) => (candidate.id ?? candidate.playerId) === playerId,
      );
      return (
        player?.teamId === innings.battingTeamId &&
        player.isPlaying !== false &&
        innings.battingStats?.[playerId]?.dismissed !== true
      );
    }) ?? null
  );
}

function resolveDismissalEnds({
  dismissal,
  incident,
  strikerId,
  nonStrikerId,
  incomingBatterId,
  overCompleted,
}) {
  const survivorId =
    dismissal.dismissedPlayerId === strikerId ? nonStrikerId : strikerId;
  const hasIncidentEnds =
    incident?.strikerEndBatterIdAtIncident &&
    incident?.nonStrikerEndBatterIdAtIncident;
  const survivorEnd = hasIncidentEnds
    ? getBatterEnd(incident, survivorId)
    : survivorId === strikerId
      ? "STRIKER_END"
      : "NON_STRIKER_END";

  return placeBattersAfterWicket({
    survivorId,
    survivorEnd,
    incomingBatterId,
    overCompleted,
  });
}

function hasReachedInningsLimit(innings) {
  return getInningsResult(innings).completed;
}

export function applyDelivery(inningsState, command) {
  const normalized = validateDeliveryCommand(inningsState, command);

  const innings = {
    ...inningsState,
    battingStats: { ...(inningsState.battingStats ?? {}) },
    bowlingStats: { ...(inningsState.bowlingStats ?? {}) },
    fieldingStats: { ...(inningsState.fieldingStats ?? {}) },
    overRecords: { ...(inningsState.overRecords ?? {}) },
    battedPlayerIds: [...(inningsState.battedPlayerIds ?? [])],
  };
  innings.battedPlayerIds = [
    ...new Set([
      ...innings.battedPlayerIds,
      normalized.strikerId,
      normalized.nonStrikerId,
    ]),
  ];
  const strikerBeforeId = innings.currentStrikerId;
  const bowlerBeforeId = innings.currentBowlerId;
  innings.currentBowlerId = normalized.bowlerId;

  const bowlerStats = innings.bowlingStats[normalized.bowlerId];

  if ((bowlerStats?.legalBalls ?? 0) >= MATCH_RULES.MAX_BALLS_PER_BOWLER) {
    throw new Error("Bowler has already completed the maximum four overs.");
  }

  if (
    innings.legalBalls % MATCH_RULES.BALLS_PER_OVER === 0 &&
    innings.lastCompletedOverBowlerId === normalized.bowlerId
  ) {
    throw new Error("A bowler cannot bowl consecutive overs.");
  }

  const extras = normalized.extras;
  const scoring = calculateDeliveryRuns(normalized);
  const { wideRuns, noBallRuns, byeRuns, legByeRuns, totalRuns } = scoring;
  const isLegal = isLegalDelivery(extras);
  const completedRuns = calculateCompletedRuns(scoring);
  const freeHitBefore = innings.freeHitPending === true;

  if (
    normalized.dismissal?.type === DISMISSAL_TYPES.RUN_OUT &&
    completedRuns !== normalized.incident.completedRunsBeforeIncident
  ) {
    throw new CricketValidationError(
      "Run-out completed runs must match the credited delivery runs.",
      {
        field: "incident.completedRunsBeforeIncident",
        completedRuns,
        incidentCompletedRuns:
          normalized.incident.completedRunsBeforeIncident,
      },
    );
  }

  innings.freeHitPending =
    noBallRuns > 0 || (freeHitBefore && !isLegal);

  const overNumber =
    Math.floor(innings.legalBalls / MATCH_RULES.BALLS_PER_OVER) + 1;

  const attemptNumber = (innings.overRecords[overNumber]?.attempts ?? 0) + 1;

  const statistics = updateStatistics(innings, {
    ...normalized,
    extras,
    scoring,
  });

  innings.runs += totalRuns;

  if (isLegal) {
    innings.legalBalls += 1;
  }

  if (normalized.dismissal) {
    innings.wickets += 1;
    innings.dismissedPlayerIds = [
      ...(innings.dismissedPlayerIds ?? []),
      normalized.dismissal.dismissedPlayerId,
    ];
    innings.battedPlayerIds = [
      ...(innings.battedPlayerIds ?? [
        normalized.strikerId,
        normalized.nonStrikerId,
      ]),
    ];
  }

  innings.battingStats = statistics.battingStats;
  innings.bowlingStats = statistics.bowlingStats;
  innings.fieldingStats = statistics.fieldingStats;

  // Track the over independently of the innings total.
  const over = {
    ...(innings.overRecords[overNumber] ?? {
      bowlerId: normalized.bowlerId,
      legalBalls: 0,
      teamRuns: 0,
      bowlerRuns: 0,
      attempts: 0,
      completed: false,
      isMaiden: false,
    }),
  };

  over.attempts += 1;
  over.teamRuns += totalRuns;
  over.bowlerRuns += normalized.batterRuns + wideRuns + noBallRuns;

  if (isLegal) {
    over.legalBalls += 1;
  }

  const overCompleted = over.legalBalls === MATCH_RULES.BALLS_PER_OVER;

  if (overCompleted) {
    over.completed = true;
    over.isMaiden = over.bowlerRuns === 0;
    innings.lastCompletedOverBowlerId = normalized.bowlerId;

    if (over.isMaiden) {
      innings.bowlingStats[normalized.bowlerId].maidens += 1;
    }
  }

  innings.overRecords[overNumber] = over;

  let incomingBatterId = null;
  if (normalized.dismissal) {
    if (!hasReachedInningsLimit(innings)) {
      incomingBatterId = selectIncomingBatter(innings);
    }
    if (incomingBatterId) {
      innings.battedPlayerIds.push(incomingBatterId);
      innings.battingStats[incomingBatterId] ??= createBatterStatistics();
    }

    const endState = resolveDismissalEnds({
      dismissal: normalized.dismissal,
      incident: normalized.incident,
      strikerId: normalized.strikerId,
      nonStrikerId: normalized.nonStrikerId,
      incomingBatterId,
      overCompleted,
    });
    innings.currentStrikerId = endState.strikerAfterId;
    innings.currentNonStrikerId = endState.nonStrikerAfterId;
  } else {
    const nextEnds = rotateBattingEnds({
      strikerId: innings.currentStrikerId,
      nonStrikerId: innings.currentNonStrikerId,
      completedRuns,
      overCompleted,
    });
    innings.currentStrikerId = nextEnds.strikerId;
    innings.currentNonStrikerId = nextEnds.nonStrikerId;
  }

  const inningsResult = getInningsResult(innings);
  const inningsCompleted = inningsResult.completed;

  innings.status = inningsCompleted
    ? INNINGS_STATUS.COMPLETED
    : INNINGS_STATUS.LIVE;

  const delivery = {
    strikerId: normalized.strikerId,
    nonStrikerId: normalized.nonStrikerId,
    bowlerId: normalized.bowlerId,
    overNumber,
    attemptNumber,
    batterRuns: normalized.batterRuns,
    completedRuns,
    extras,
    isFreeHit: freeHitBefore,
    freeHitPendingAfter: innings.freeHitPending,
    totalExtraRuns: scoring.totalExtraRuns,
    extrasBreakdown: statistics.extrasBreakdown,
    totalRuns,
    isLegal,
    dismissal: normalized.dismissal,
    incident: normalized.incident,
    incomingBatterId,
    strikerAfterId: innings.currentStrikerId,
    nonStrikerAfterId: innings.currentNonStrikerId,
  };

  return {
    accepted: true,
    innings,
    delivery,
    batterChanges: normalized.dismissal
      ? {
          dismissedPlayerId: normalized.dismissal.dismissedPlayerId,
          incomingBatterId,
          strikerAfterId: innings.currentStrikerId,
          nonStrikerAfterId: innings.currentNonStrikerId,
        }
      : null,
    bowlerChanges: {
      previousBowlerId: bowlerBeforeId,
      currentBowlerId: innings.currentBowlerId,
      overCompleted,
      changed: bowlerBeforeId !== innings.currentBowlerId,
    },
    overTransition: {
      completed: overCompleted,
      overNumber,
      attemptNumber,
      legalBallsAfter: innings.legalBalls,
    },
    inningsTransition: {
      completed: inningsCompleted,
      statusAfter: innings.status,
      reason: inningsResult.reason,
      nextInningsTarget: inningsResult.nextInningsTarget,
      matchCompleted: inningsResult.matchCompleted,
    },
    events: {
      overCompleted,
      inningsCompleted,
      matchCompleted: inningsResult.matchCompleted,
      wicketFell: Boolean(normalized.dismissal),
      strikeChanged: strikerBeforeId !== innings.currentStrikerId,
    },
  };
}

export function applyPreDeliveryRunOut(inningsState, proposal) {
  const parsed = preDeliveryRunOutSchema.safeParse(proposal);
  if (!parsed.success) {
    throw new CricketValidationError("Invalid pre-delivery run-out proposal.", {
      field: "proposal",
      issues: parsed.error.issues.map(({ path, message }) => ({
        path,
        message,
      })),
    });
  }

  const { bowlerId, dismissal, incident } = parsed.data;
  const fail = (message, details = {}) => {
    throw new CricketValidationError(message, details);
  };
  if (
    !inningsState ||
    ![INNINGS_STATUS.NOT_STARTED, INNINGS_STATUS.LIVE].includes(
      inningsState.status,
    )
  ) {
    fail("Cannot apply a pre-delivery dismissal to an inactive innings.", {
      field: "status",
    });
  }
  if (
    inningsState.inningsNumber === 2 &&
    (!Number.isSafeInteger(inningsState.target) || inningsState.target < 1)
  ) {
    fail("A second innings requires a positive target.", {
      field: "target",
    });
  }
  if (inningsState.wickets >= MATCH_RULES.MAX_WICKETS) {
    fail("Cannot add a wicket after all wickets have fallen.", {
      field: "wickets",
    });
  }
  if (
    inningsState.legalBalls >=
      MATCH_RULES.OVERS_PER_INNINGS * MATCH_RULES.BALLS_PER_OVER ||
    (inningsState.inningsNumber === 2 &&
      Number.isInteger(inningsState.target) &&
      inningsState.runs >= inningsState.target)
  ) {
    fail("Cannot apply a pre-delivery dismissal after the innings has ended.", {
      field: "inningsCompletion",
    });
  }
  if (
    !inningsState.currentStrikerId ||
    !inningsState.currentNonStrikerId ||
    inningsState.currentStrikerId === inningsState.currentNonStrikerId
  ) {
    fail("Pre-delivery run-out requires two active batters.", {
      field: "batters",
    });
  }
  if (incident.incidentType !== "PRE_DELIVERY") {
    fail("A pre-delivery event requires PRE_DELIVERY incident context.", {
      field: "incident.incidentType",
    });
  }
  if (
    incident.wicketBrokenAt !== "NON_STRIKER_END" ||
    incident.strikerEndBatterIdAtIncident !== inningsState.currentStrikerId ||
    incident.nonStrikerEndBatterIdAtIncident !==
      inningsState.currentNonStrikerId ||
    incident.batterOutOfGroundId !== inningsState.currentNonStrikerId ||
    incident.crossedAtIncident ||
    incident.runInProgress ||
    incident.completedRunsBeforeIncident !== 0
  ) {
    fail("Pre-delivery run-out context does not match the non-striker state.", {
      field: "incident",
    });
  }
  if (
    dismissal.type !== "RUN_OUT" ||
    (dismissal.dismissedPlayerId &&
      dismissal.dismissedPlayerId !== incident.batterOutOfGroundId)
  ) {
    fail("Pre-delivery dismissal must be the identified non-striker Run out.", {
      field: "dismissal",
    });
  }

  const participatingPlayers = inningsState.participatingPlayers ?? [];
  const getPlayer = (id) =>
    participatingPlayers.find(
      (player) => (player.id ?? player.playerId) === id,
    );
  for (const [playerId, teamId, label] of [
    [bowlerId, inningsState.bowlingTeamId, "Bowler"],
    [dismissal.primaryFielderId, inningsState.bowlingTeamId, "Fielder"],
  ]) {
    const player = getPlayer(playerId);
    if (!player || player.teamId !== teamId || player.isPlaying === false) {
      fail(`${label} must be an eligible participating player.`, {
        field: label.toLowerCase(),
        playerId,
      });
    }
  }
  if (dismissal.assistingFielderId) {
    const assistingFielder = getPlayer(dismissal.assistingFielderId);
    if (
      !assistingFielder ||
      assistingFielder.teamId !== inningsState.bowlingTeamId ||
      assistingFielder.isPlaying === false
    ) {
      fail("Assisting fielder must be an eligible participating player.", {
        field: "assistingFielderId",
        playerId: dismissal.assistingFielderId,
      });
    }
  }

  const dismissedPlayerId = incident.batterOutOfGroundId;
  const innings = {
    ...inningsState,
    battingStats: { ...(inningsState.battingStats ?? {}) },
    fieldingStats: { ...(inningsState.fieldingStats ?? {}) },
    dismissedPlayerIds: [
      ...(inningsState.dismissedPlayerIds ?? []),
      dismissedPlayerId,
    ],
    battedPlayerIds: [
      ...new Set([
        ...(inningsState.battedPlayerIds ?? []),
        inningsState.currentStrikerId,
        inningsState.currentNonStrikerId,
      ]),
    ],
  };
  innings.wickets += 1;

  const batter =
    innings.battingStats[dismissedPlayerId] ?? createBatterStatistics();
  innings.battingStats[dismissedPlayerId] = {
    ...batter,
    dismissed: true,
    dismissalStatus: "DISMISSED",
    dismissalType: dismissal.type,
    primaryFielderId: dismissal.primaryFielderId,
    assistingFielderId: dismissal.assistingFielderId ?? null,
  };

  recordFieldingDismissal(innings.fieldingStats, {
    ...dismissal,
    dismissedPlayerId,
  });

  const survivorId = innings.currentStrikerId;
  const incomingBatterId =
    innings.wickets < MATCH_RULES.MAX_WICKETS
      ? selectIncomingBatter(innings)
      : null;
  if (incomingBatterId) {
    innings.battedPlayerIds.push(incomingBatterId);
    innings.battingStats[incomingBatterId] ??= createBatterStatistics();
  }
  innings.currentNonStrikerId = incomingBatterId;

  const inningsResult = getInningsResult(innings);
  const inningsCompleted = inningsResult.completed;
  innings.status = inningsCompleted
    ? INNINGS_STATUS.COMPLETED
    : INNINGS_STATUS.LIVE;

  const resolvedDismissal = {
    ...dismissal,
    dismissedPlayerId,
    isBowlerCredited: false,
  };

  return {
    accepted: true,
    innings,
    delivery: null,
    event: {
      type: "PRE_DELIVERY_DISMISSAL",
      incident,
      dismissal: resolvedDismissal,
      deliveryAttemptRecorded: false,
      legalBallConsumed: false,
      matchCompleted: inningsResult.matchCompleted,
    },
    batterChanges: {
      dismissedPlayerId,
      incomingBatterId,
      strikerAfterId: survivorId,
      nonStrikerAfterId: incomingBatterId,
    },
    overTransition: null,
    inningsTransition: {
      completed: inningsCompleted,
      statusAfter: innings.status,
      reason: inningsResult.reason,
      nextInningsTarget: inningsResult.nextInningsTarget,
      matchCompleted: inningsResult.matchCompleted,
    },
    events: {
      inningsCompleted,
      matchCompleted: inningsResult.matchCompleted,
    },
  };
}

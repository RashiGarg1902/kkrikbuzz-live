import {
  INNINGS_COMPLETION_REASONS,
  MATCH_RULES,
  INNINGS_STATUS,
} from "../constants/rules.js";
import { createBatterStatistics } from "./statistics.engine.js";

export function createInnings({
  inningsNumber,
  battingTeamId,
  bowlingTeamId,
  target = null,
  strikerId,
  nonStrikerId,
  participatingPlayers = [],
  battingLineup,
}) {
  if (
    !Number.isInteger(inningsNumber) ||
    inningsNumber < 1 ||
    inningsNumber > 2
  ) {
    throw new Error("inningsNumber must be 1 or 2.");
  }

  if (!battingTeamId || !bowlingTeamId || battingTeamId === bowlingTeamId) {
    throw new Error("Valid, different batting and bowling teams are required.");
  }

  if (!strikerId || !nonStrikerId || strikerId === nonStrikerId) {
    throw new Error("Two different opening batters are required.");
  }

  if (target !== null && (!Number.isSafeInteger(target) || target < 1)) {
    throw new Error("Target must be a positive integer or null.");
  }
  if (inningsNumber === 2 && target === null) {
    throw new Error("A second innings requires a positive target.");
  }

  const battingPlayers = participatingPlayers
    .filter((player) => player.teamId === battingTeamId)
    .map((player, index) => ({ player, index }))
    .sort(
      (left, right) =>
        (left.player.battingPosition ?? left.index + 1) -
          (right.player.battingPosition ?? right.index + 1) ||
        left.index - right.index,
    )
    .map(({ player }) => player.id ?? player.playerId);
  const orderedBattingLineup = [...(battingLineup ?? battingPlayers)];

  if (orderedBattingLineup.length === 0) {
    orderedBattingLineup.push(strikerId, nonStrikerId);
  } else {
    for (const openingBatterId of [strikerId, nonStrikerId]) {
      if (!orderedBattingLineup.includes(openingBatterId)) {
        orderedBattingLineup.push(openingBatterId);
      }
    }
  }

  if (
    new Set(orderedBattingLineup).size !== orderedBattingLineup.length ||
    orderedBattingLineup.some((playerId) => {
      const player = participatingPlayers.find(
        (candidate) => (candidate.id ?? candidate.playerId) === playerId,
      );
      return player && player.teamId !== battingTeamId;
    })
  ) {
    throw new Error(
      "battingLineup must contain distinct batting-team players.",
    );
  }

  return {
    inningsNumber,
    battingTeamId,
    bowlingTeamId,
    status: INNINGS_STATUS.NOT_STARTED,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    target,
    currentStrikerId: strikerId,
    currentNonStrikerId: nonStrikerId,
    currentBowlerId: null,
    freeHitPending: false,
    lastCompletedOverBowlerId: null,
    participatingPlayers: participatingPlayers.map((player) => ({ ...player })),
    battingLineup: orderedBattingLineup,
    battedPlayerIds: [strikerId, nonStrikerId],
    dismissedPlayerIds: [],
    retiredPlayerIds: [],
    battingStats: {
      [strikerId]: createBatterStatistics(),
      [nonStrikerId]: createBatterStatistics(),
    },
    bowlingStats: {},
    fieldingStats: {},
    overRecords: {},
  };
}

export function getOversDisplay(legalBalls) {
  if (!Number.isInteger(legalBalls) || legalBalls < 0) {
    throw new Error("legalBalls must be a non-negative integer.");
  }

  const overs = Math.floor(legalBalls / MATCH_RULES.BALLS_PER_OVER);
  const balls = legalBalls % MATCH_RULES.BALLS_PER_OVER;

  return `${overs}.${balls}`;
}

export function getRunRate(innings) {
  if (innings.legalBalls === 0) return 0;

  const overs = innings.legalBalls / MATCH_RULES.BALLS_PER_OVER;

  return Number((innings.runs / overs).toFixed(2));
}

export function getRequiredRunRate(innings) {
  if (!Number.isInteger(innings.target)) return null;

  const runsRemaining = Math.max(0, innings.target - innings.runs);
  const ballsRemaining =
    MATCH_RULES.OVERS_PER_INNINGS * MATCH_RULES.BALLS_PER_OVER -
    innings.legalBalls;

  if (ballsRemaining <= 0) {
    return runsRemaining === 0 ? 0 : null;
  }

  return Number(
    (runsRemaining / (ballsRemaining / MATCH_RULES.BALLS_PER_OVER)).toFixed(2),
  );
}

export function getInningsResult(innings) {
  if (
    innings.inningsNumber === 2 &&
    (!Number.isSafeInteger(innings.target) || innings.target < 1)
  ) {
    throw new Error("A second innings requires a positive target.");
  }

  const oversFinished =
    innings.legalBalls >=
    MATCH_RULES.OVERS_PER_INNINGS * MATCH_RULES.BALLS_PER_OVER;

  const allOut = innings.wickets >= MATCH_RULES.MAX_WICKETS;
  const targetReached =
    innings.inningsNumber === 2 &&
    Number.isInteger(innings.target) &&
    innings.runs >= innings.target;
  const noBattersAvailable =
    innings.currentStrikerId === null ||
    innings.currentNonStrikerId === null;
  const completed =
    oversFinished || allOut || targetReached || noBattersAvailable;
  const reason = targetReached
    ? INNINGS_COMPLETION_REASONS.TARGET_REACHED
    : allOut
      ? INNINGS_COMPLETION_REASONS.ALL_OUT
      : oversFinished
        ? INNINGS_COMPLETION_REASONS.OVERS_COMPLETED
        : noBattersAvailable
          ? INNINGS_COMPLETION_REASONS.NO_BATTERS_AVAILABLE
          : null;

  return {
    completed,
    reason,
    nextInningsTarget:
      completed && innings.inningsNumber === 1 ? innings.runs + 1 : null,
    matchCompleted: completed && innings.inningsNumber === 2,
  };
}

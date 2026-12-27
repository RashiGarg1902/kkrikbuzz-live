import {
  MATCH_RESULT_OUTCOMES,
  MATCH_STATUS,
  INNINGS_STATUS,
  MATCH_RULES,
} from "../constants/rules.js";

export class MatchResultValidationError extends Error {
  constructor(message, { field, details = {} } = {}) {
    super(message);
    this.name = "MatchResultValidationError";
    this.code = "INVALID_MATCH_RESULT";
    this.details = { ...(field ? { field } : {}), ...details };
  }
}

function validateCompletedInnings(innings, expectedNumber, label) {
  if (!innings || typeof innings !== "object" || Array.isArray(innings)) {
    throw new MatchResultValidationError(`${label} is required.`, {
      field: label,
    });
  }
  if (innings.inningsNumber !== expectedNumber) {
    throw new MatchResultValidationError(
      `${label} must be innings ${expectedNumber}.`,
      { field: `${label}.inningsNumber` },
    );
  }
  if (innings.status !== INNINGS_STATUS.COMPLETED) {
    throw new MatchResultValidationError(
      "A match result can only be calculated after both innings are completed.",
      { field: `${label}.status` },
    );
  }
  if (typeof innings.battingTeamId !== "string" || !innings.battingTeamId) {
    throw new MatchResultValidationError(`${label} must identify its batting team.`, {
      field: `${label}.battingTeamId`,
    });
  }
  if (
    !Number.isSafeInteger(innings.runs) ||
    innings.runs < 0 ||
    !Number.isSafeInteger(innings.wickets) ||
    innings.wickets < 0 ||
    innings.wickets > MATCH_RULES.MAX_WICKETS
  ) {
    throw new MatchResultValidationError(
      `${label} must have valid final runs and wickets.`,
      { field: `${label}.score` },
    );
  }
}

export function calculateMatchResult(firstInnings, secondInnings) {
  validateCompletedInnings(firstInnings, 1, "firstInnings");
  validateCompletedInnings(secondInnings, 2, "secondInnings");

  if (firstInnings.battingTeamId === secondInnings.battingTeamId) {
    throw new MatchResultValidationError(
      "The two innings must be played by different batting teams.",
      { field: "innings.battingTeamId" },
    );
  }

  let outcome;
  let winnerTeamId = null;
  let loserTeamId = null;

  if (secondInnings.runs > firstInnings.runs) {
    outcome = MATCH_RESULT_OUTCOMES.SECOND_INNINGS_WIN;
    winnerTeamId = secondInnings.battingTeamId;
    loserTeamId = firstInnings.battingTeamId;
  } else if (secondInnings.runs < firstInnings.runs) {
    outcome = MATCH_RESULT_OUTCOMES.FIRST_INNINGS_WIN;
    winnerTeamId = firstInnings.battingTeamId;
    loserTeamId = secondInnings.battingTeamId;
  } else {
    outcome = MATCH_RESULT_OUTCOMES.TIE;
  }

  return {
    status: MATCH_STATUS.COMPLETED,
    outcome,
    winnerTeamId,
    loserTeamId,
    scores: {
      firstInnings: {
        teamId: firstInnings.battingTeamId,
        runs: firstInnings.runs,
        wickets: firstInnings.wickets,
      },
      secondInnings: {
        teamId: secondInnings.battingTeamId,
        runs: secondInnings.runs,
        wickets: secondInnings.wickets,
      },
    },
  };
}

export function completeMatch(matchCycle, firstInnings, secondInnings) {
  if (!matchCycle || typeof matchCycle !== "object" || Array.isArray(matchCycle)) {
    throw new MatchResultValidationError("A match cycle is required.", {
      field: "matchCycle",
    });
  }
  if (matchCycle.status === MATCH_STATUS.ABANDONED) {
    throw new MatchResultValidationError(
      "An abandoned match cycle cannot be completed with a result.",
      { field: "matchCycle.status" },
    );
  }

  const result = calculateMatchResult(firstInnings, secondInnings);
  const cycleTeamIds = [matchCycle.homeTeamId, matchCycle.awayTeamId];
  if (
    cycleTeamIds.some((teamId) => typeof teamId !== "string" || !teamId) ||
    cycleTeamIds[0] === cycleTeamIds[1] ||
    !cycleTeamIds.includes(firstInnings.battingTeamId) ||
    !cycleTeamIds.includes(secondInnings.battingTeamId)
  ) {
    throw new MatchResultValidationError(
      "Completed innings teams must match the two teams in the match cycle.",
      { field: "matchCycle.teams" },
    );
  }

  if (
    matchCycle.status === MATCH_STATUS.COMPLETED &&
    Object.hasOwn(matchCycle, "winnerTeamId") &&
    matchCycle.winnerTeamId !== result.winnerTeamId
  ) {
    throw new MatchResultValidationError(
      "The stored match winner conflicts with the completed innings scores.",
      { field: "matchCycle.winnerTeamId" },
    );
  }

  return {
    matchCycle: {
      ...matchCycle,
      status: MATCH_STATUS.COMPLETED,
      winnerTeamId: result.winnerTeamId,
    },
    result,
  };
}
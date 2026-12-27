import prisma from "../../../lib/prisma.js";
import { getMatchByPublicId } from "../repositories/match.repository.js";
import { getMatchSnapshot } from "./matchSnapshot.service.js";
import { calculateEconomyRate } from "../../cricket/index.js";

export class AskMatchError extends Error {
  constructor(message, code = "ASK_MATCH_ERROR", status = 500) {
    super(message);
    this.name = "AskMatchError";
    this.code = code;
    this.status = status;
  }
}

export const ASK_OUTCOME = Object.freeze({
  SUPPORTED_WITH_FACTS: "SUPPORTED_WITH_FACTS",
  SUPPORTED_BUT_DATA_UNAVAILABLE: "SUPPORTED_BUT_DATA_UNAVAILABLE",
  UNSUPPORTED: "UNSUPPORTED",
  AMBIGUOUS: "AMBIGUOUS",
  PROVIDER_FAILURE: "PROVIDER_FAILURE",
});

export function askProviderFailure(error) {
  throw new AskMatchError(
    "The AI answer service is temporarily unavailable.",
    "AI_PROVIDER_FAILURE",
    503,
  );
}

function normalizedQuestion(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export const ASK_INTENT_REGISTRY = Object.freeze({
  TEAMS: /(?:team|who.*playing|match.*between|versus|\bvs\b)/,
  SCORE: /(?:current score|score|runs\/wickets|how many runs)/,
  TARGET: /\btarget\b/,
  STATUS: /(?:match status|status|progress|live|innings|cycle)/,
  RUN_RATE: /(?:run rate|run-rate|rr\b|scoring rate)/,
  TOP_SCORER: /(?:top scorer|highest (?:individual )?score|most runs|leading (?:run scorer|batter))/,
  TEAM_SCORE: /(?:total team score|team.*(?:score|runs)|(?:score|runs).*team)/,
  WICKETS: /(?:total wickets|wickets.*(?:taken|lost)|how many wickets)/,
  BOWLER_STATS: /(?:bowler|bowling figures|economy|maidens)/,
  STRIKE_RATE: /(?:strike rate|batting rate)/,
  BOUNDARY: /(?:boundaries|fours|sixes|\b4s\b|\b6s\b)/,
});

export function classifyAskIntent(question) {
  const normalized = normalizedQuestion(question);
  for (const intent of [
    "TOP_SCORER",
    "TEAM_SCORE",
    "RUN_RATE",
    "WICKETS",
    "BOWLER_STATS",
    "STRIKE_RATE",
    "BOUNDARY",
  ]) {
    if (ASK_INTENT_REGISTRY[intent]?.test(normalized)) return intent;
  }
  for (const [intent, pattern] of Object.entries(ASK_INTENT_REGISTRY)) {
    if (pattern.test(normalized)) return intent;
  }
  return "UNSUPPORTED";
}

function includePlayerName(records, question) {
  const normalized = normalizedQuestion(question);
  return (records ?? []).filter((record) => {
    const name = record.player?.name ?? record.name ?? "";
    return name && normalized.includes(normalizedQuestion(name));
  });
}

export function askOutcomeForResult(result) {
  if (result?.grounded === true) return ASK_OUTCOME.SUPPORTED_WITH_FACTS;
  if (result?.limitation === "AMBIGUOUS") return ASK_OUTCOME.AMBIGUOUS;
  if (result?.limitation === "UNSUPPORTED_QUESTION") return ASK_OUTCOME.UNSUPPORTED;
  if (result?.limitation === "PROVIDER_FAILURE") return ASK_OUTCOME.PROVIDER_FAILURE;
  return ASK_OUTCOME.SUPPORTED_BUT_DATA_UNAVAILABLE;
}

async function retrieveStatsForInnings(db, inningsId) {
  if (!inningsId) return { batting: [], bowling: [] };
  const [batting, bowling] = await Promise.all([
    db.battingStats?.findMany
      ? db.battingStats.findMany({
          where: { inningsId },
          include: { player: { select: { id: true, name: true } } },
        })
      : [],
    db.bowlingStats?.findMany
      ? db.bowlingStats.findMany({
          where: { inningsId },
          include: { player: { select: { id: true, name: true } } },
        })
      : [],
  ]);
  return { batting: batting ?? [], bowling: bowling ?? [] };
}

export async function retrieveMatchFacts(publicId, question, db = prisma) {
  const match = await getMatchByPublicId(publicId, db);
  if (!match) {
    throw new AskMatchError("Unknown public match ID.", "MATCH_NOT_FOUND", 404);
  }
  const snapshot = await getMatchSnapshot(publicId, db);
  const intent = classifyAskIntent(question);
  const cycle = snapshot.match?.cycle ?? null;
  const score = snapshot.score;
  const inningsId = score?.inningsId ?? null;
  const stats = await retrieveStatsForInnings(db, inningsId);
  const scope = {
    matchId: match.id,
    publicMatchId: match.publicId,
    cycleId: cycle?.cycleId ?? null,
    cycleNumber: cycle?.cycleNumber ?? null,
    inningsId,
  };
  const freshness = {
    asOfBallSeq: snapshot.currentBallSeq,
  };

  return {
    intent,
    scope,
    freshness,
    facts: {
      cycle,
      score,
      batting: stats.batting,
      bowling: stats.bowling,
    },
  };
}

function validateGeneratedAnswer(answer) {
  if (
    typeof answer !== "string" ||
    answer.trim().length === 0 ||
    answer.trim().length > 500 ||
    /[\r\n]/.test(answer)
  ) {
    const error = new Error("The AI answer service returned an invalid response.");
    error.code = "INVALID_RESPONSE";
    throw error;
  }
  return answer.trim();
}

export async function answerMatchQuestionDeterministic(
  publicId,
  question,
  db = prisma,
) {
  if (typeof question !== "string" || question.trim().length === 0 || question.trim().length > 500) {
    throw new AskMatchError(
      "Question must contain 1-500 characters.",
      "INVALID_QUESTION",
      400,
    );
  }

  const retrieval = await retrieveMatchFacts(publicId, question, db);
  const { intent, scope, freshness, facts } = retrieval;
  const cycle = facts.cycle;
  const score = facts.score;
  const homeTeam = cycle?.homeTeam?.name ?? null;
  const awayTeam = cycle?.awayTeam?.name ?? null;

  if (intent === "TEAMS") {
    if (!homeTeam || !awayTeam) {
      return {
        answer: "The team names are not available in the current match facts.",
        grounded: false,
        outcome: ASK_OUTCOME.SUPPORTED_BUT_DATA_UNAVAILABLE,
        limitation: "MISSING_FACT",
      };
    }
    return {
      answer: `${homeTeam} are playing ${awayTeam}.`,
      grounded: true,
      sources: ["match.snapshot.cycle.teams"],
    };
  }

  if (intent === "SCORE") {
    if (!score) {
      return {
        answer: "A current score is not available yet.",
        grounded: false,
        outcome: ASK_OUTCOME.SUPPORTED_BUT_DATA_UNAVAILABLE,
        limitation: "EMPTY_CONTEXT",
      };
    }
    const overs = `${Math.floor(score.legalBalls / 6)}.${score.legalBalls % 6}`;
    return {
      answer: `The current score is ${score.runs}/${score.wickets} after ${overs} overs.`,
      grounded: true,
      sources: ["match.snapshot.score"],
      scope,
      freshness,
    };
  }

  if (intent === "TARGET") {
    if (!score || score.target === null || score.target === undefined) {
      return {
        answer: "A target is not available for the current innings.",
        grounded: false,
        outcome: ASK_OUTCOME.SUPPORTED_BUT_DATA_UNAVAILABLE,
        limitation: "MISSING_FACT",
      };
    }
    return {
      answer: `The current target is ${score.target}.`,
      grounded: true,
      sources: ["match.snapshot.score.target"],
    };
  }

  if (intent === "STATUS") {
    const status = cycle?.status ?? score?.status ?? null;
    if (!status) {
      return {
        answer: "The current match status is not available.",
        grounded: false,
        outcome: ASK_OUTCOME.SUPPORTED_BUT_DATA_UNAVAILABLE,
        limitation: "MISSING_FACT",
      };
    }
    const context = cycle?.cycleNumber
      ? `The match is in cycle ${cycle.cycleNumber} and currently ${status.toLowerCase()}.`
      : `The current match status is ${status.toLowerCase()}.`;
    return {
      answer: context,
      grounded: true,
      sources: ["match.snapshot.cycle", "match.snapshot.score.status"],
    };
  }

  if (intent === "RUN_RATE") {
    if (!score || !Number.isSafeInteger(score.legalBalls) || score.legalBalls <= 0) {
      return {
        answer: "The current run rate is not available.",
        grounded: false,
        limitation: "MISSING_FACT",
        scope,
        freshness,
      };
    }
    const runRate = Number(((score.runs / score.legalBalls) * 6).toFixed(2));
    return {
      answer: `The current run rate is ${runRate.toFixed(2)} runs per over.`,
      grounded: true,
      sources: ["match.snapshot.score.runs", "match.snapshot.score.legalBalls"],
      scope,
      freshness,
    };
  }

  if (intent === "WICKETS") {
    if (!score || score.wickets === null || score.wickets === undefined) {
      return {
        answer: "The total wickets are not available.",
        grounded: false,
        limitation: "MISSING_FACT",
        scope,
        freshness,
      };
    }
    return {
      answer: `The total wickets are ${score.wickets}.`,
      grounded: true,
      sources: ["match.snapshot.score.wickets"],
      scope,
      freshness,
    };
  }

  const batting = facts.batting ?? [];
  const bowling = facts.bowling ?? [];

  if (intent === "TOP_SCORER") {
    if (!batting.length) {
      return {
        answer: "A top scorer is not available for the current innings.",
        grounded: false,
        outcome: ASK_OUTCOME.SUPPORTED_BUT_DATA_UNAVAILABLE,
        limitation: "MISSING_FACT",
        scope,
        freshness,
      };
    }
    const top = [...batting].sort((a, b) =>
      (b.runs ?? 0) - (a.runs ?? 0) ||
      (a.ballsFaced ?? 0) - (b.ballsFaced ?? 0),
    )[0];
    return {
      answer: `${top.player?.name ?? "The top batter"} has the highest individual score with ${top.runs ?? 0} runs.`,
      grounded: true,
      sources: ["statistics.battingStats.runs"],
      scope,
      freshness,
    };
  }

  if (intent === "TEAM_SCORE") {
    if (!score) {
      return {
        answer: "The team score is not available.",
        grounded: false,
        limitation: "MISSING_FACT",
        scope,
        freshness,
      };
    }
    return {
      answer: `The team score is ${score.runs}/${score.wickets}.`,
      grounded: true,
      sources: ["match.snapshot.score"],
      scope,
      freshness,
    };
  }

  if (intent === "STRIKE_RATE") {
    const matches = includePlayerName(batting, question);
    if (matches.length > 1) {
      return {
        answer: "The player name is ambiguous. Please provide the full player name.",
        grounded: false,
        limitation: "AMBIGUOUS",
        scope,
        freshness,
      };
    }
    if (!matches.length) {
      if (batting.length === 1) {
        const player = batting[0];
        const strikeRate = (player.ballsFaced ?? 0) === 0
          ? 0
          : Number(((player.runs / player.ballsFaced) * 100).toFixed(2));
        return {
          answer: `${player.player?.name ?? "The player"} has a strike rate of ${strikeRate.toFixed(2)}.`,
          grounded: true,
          outcome: ASK_OUTCOME.SUPPORTED_WITH_FACTS,
          sources: ["statistics.battingStats.runs", "statistics.battingStats.ballsFaced"],
          scope,
          freshness,
        };
      }
      if (batting.length > 1) {
        return {
          answer: "Which player's strike rate do you want?",
          grounded: false,
          outcome: ASK_OUTCOME.AMBIGUOUS,
          limitation: "AMBIGUOUS",
          scope,
          freshness,
        };
      }
      return {
        answer: "A named batter strike rate is not available.",
        grounded: false,
        outcome: ASK_OUTCOME.SUPPORTED_BUT_DATA_UNAVAILABLE,
        limitation: "MISSING_FACT",
        scope,
        freshness,
      };
    }
    const player = matches[0];
    const strikeRate = (player.ballsFaced ?? 0) === 0
      ? 0
      : Number(((player.runs / player.ballsFaced) * 100).toFixed(2));
    return {
      answer: `${player.player?.name ?? "The player"} has a strike rate of ${strikeRate.toFixed(2)}.`,
      grounded: true,
      sources: ["statistics.battingStats.runs", "statistics.battingStats.ballsFaced"],
      scope,
      freshness,
    };
  }

  if (intent === "BOUNDARY") {
    if (!batting.length) {
      return {
        answer: "Boundary statistics are not available.",
        grounded: false,
        limitation: "MISSING_FACT",
        scope,
        freshness,
      };
    }
    const fours = batting.reduce((sum, row) => sum + (row.fours ?? 0), 0);
    const sixes = batting.reduce((sum, row) => sum + (row.sixes ?? 0), 0);
    return {
      answer: `The team has ${fours} fours and ${sixes} sixes.`,
      grounded: true,
      sources: ["statistics.battingStats.fours", "statistics.battingStats.sixes"],
      scope,
      freshness,
    };
  }

  if (intent === "BOWLER_STATS") {
    const matches = includePlayerName(bowling, question);
    if (matches.length > 1) {
      return {
        answer: "The bowler name is ambiguous. Please provide the full player name.",
        grounded: false,
        limitation: "AMBIGUOUS",
        scope,
        freshness,
      };
    }
    if (!matches.length && bowling.length > 1) {
      return {
        answer: "Which bowler do you want bowling figures for?",
        grounded: false,
        limitation: "AMBIGUOUS",
        scope,
        freshness,
      };
    }
    if (!matches.length) {
      return {
        answer: "Bowler statistics are not available.",
        grounded: false,
        limitation: "MISSING_FACT",
        scope,
        freshness,
      };
    }
    const bowler = matches[0];
    const legalBalls = bowler.legalBalls ?? 0;
    const runsConceded = bowler.runsConceded ?? 0;
    const overs = `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
    const economyRate = calculateEconomyRate(runsConceded, legalBalls);
    return {
      answer: `${bowler.player?.name ?? "The bowler"} has ${bowler.wickets ?? 0} wickets for ${runsConceded} runs in ${overs} overs, with an economy rate of ${economyRate.toFixed(2)} and ${bowler.maidens ?? 0} maiden overs.`,
      grounded: true,
      sources: ["statistics.bowlingStats"],
      scope,
      freshness,
    };
  }

  const unsupported = {
    answer: "I cannot answer that from the currently available match facts. Ask about the teams, score, target, cycle, or match status.",
    grounded: false,
    outcome: ASK_OUTCOME.UNSUPPORTED,
    limitation: "UNSUPPORTED_QUESTION",
    scope,
    freshness,
  };
  return unsupported;
}

function numericClaims(value) {
  return (String(value ?? "").match(/\d+(?:\.\d+)?/g) ?? [])
    .map((number) => Number(number));
}

export async function answerMatchQuestion(
  publicId,
  question,
  db = prisma,
  { adapter = null } = {},
) {
  const result = await answerMatchQuestionDeterministic(publicId, question, db);
  if (result.grounded === true) {
    result.outcome = ASK_OUTCOME.SUPPORTED_WITH_FACTS;
  }
  if (!adapter || result.grounded !== true) return result;

  try {
    const generated = await adapter.generateAnswer({
      question,
      facts: {
        answer: result.answer,
        sources: result.sources ?? [],
        scope: result.scope ?? null,
        freshness: result.freshness ?? null,
      },
    });
    const text = validateGeneratedAnswer(generated?.text);
    const allowedNumbers = new Set(numericClaims(result.answer));
    const generatedNumbers = numericClaims(text);
    if (generatedNumbers.some((value) => !allowedNumbers.has(value))) {
      const error = new Error("The AI answer contained an unsupported numerical claim.");
      error.code = "INVALID_RESPONSE";
      throw error;
    }
    if (
      allowedNumbers.size > 0 &&
      [...allowedNumbers].some((value) => !generatedNumbers.includes(value))
    ) {
      const error = new Error("The AI answer omitted a required retrieved numerical fact.");
      error.code = "INVALID_RESPONSE";
      throw error;
    }
    return {
      ...result,
      answer: text,
      outcome: ASK_OUTCOME.SUPPORTED_WITH_FACTS,
    };
  } catch (error) {
    if (error?.code === "INVALID_RESPONSE") {
      throw new AskMatchError(
        "The AI answer service returned an invalid response.",
        "AI_PROVIDER_FAILURE",
        502,
      );
    }
    askProviderFailure(error);
  }
}

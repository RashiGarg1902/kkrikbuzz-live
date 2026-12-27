import test from "node:test";
import assert from "node:assert/strict";

import {
  AskMatchError,
  answerMatchQuestion,
  ASK_OUTCOME,
  classifyAskIntent,
  retrieveMatchFacts,
  askOutcomeForResult,
  askProviderFailure,
} from "../../modules/match/index.js";

function askDb({ score = null, cycle = null } = {}) {
  return {
    match: {
      findUnique: async ({ where }) => {
        if (where.publicId) {
          return { id: "match-1", publicId: "demo" };
        }
        return {
          cycles: cycle
            ? [{
                ...cycle,
                innings: score ? [score] : [],
              }]
            : [],
        };
      },
    },
  };
}

test("Ask the Match answers the current score from snapshot facts", async () => {
  const db = askDb({
    cycle: {
      cycleNumber: 1,
      status: "LIVE",
      homeTeam: { id: "team-a", name: "Blue Lions", shortName: "BL" },
      awayTeam: { id: "team-b", name: "Red Tigers", shortName: "RT" },
    },
    score: {
      runs: 42,
      wickets: 3,
      legalBalls: 18,
      target: 160,
      status: "LIVE",
      currentStrikerId: null,
      currentNonStrikerId: null,
      currentBowlerId: null,
    },
  });

  const result = await answerMatchQuestion("demo", "What is the current score?", db);
  assert.equal(result.grounded, true);
  assert.match(result.answer, /42\/3/);
  assert.match(result.answer, /3\.0 overs/);
});

test("Ask the Match gives an honest refusal for unsupported questions", async () => {
  const db = askDb();
  const result = await answerMatchQuestion("demo", "Who should win the toss?", db);
  assert.equal(result.grounded, false);
  assert.equal(result.limitation, "UNSUPPORTED_QUESTION");
  assert.equal(result.outcome, ASK_OUTCOME.UNSUPPORTED);
  assert.equal(askOutcomeForResult(result), ASK_OUTCOME.UNSUPPORTED);
});

test("Ask the Match distinguishes ambiguous, unavailable and provider outcomes", async () => {
  const db = askDb({
    cycle: { cycleNumber: 1, status: "LIVE" },
    score: {
      id: "innings-1",
      runs: 20,
      wickets: 1,
      legalBalls: 12,
      target: null,
      status: "LIVE",
    },
  });
  db.battingStats = {
    findMany: async () => [
      { playerId: "batter-1", player: { name: "Aarav" }, runs: 10, ballsFaced: 6, fours: 1, sixes: 0 },
      { playerId: "batter-2", player: { name: "Kabir" }, runs: 8, ballsFaced: 6, fours: 1, sixes: 0 },
    ],
  };
  db.bowlingStats = { findMany: async () => [] };

  const ambiguous = await answerMatchQuestion("demo", "What is the strike rate?", db);
  assert.equal(ambiguous.grounded, false);
  assert.equal(ambiguous.limitation, "AMBIGUOUS");
  assert.equal(ambiguous.outcome, ASK_OUTCOME.AMBIGUOUS);

  const unavailable = await answerMatchQuestion("demo", "Who is the top scorer?", {
    ...askDb(),
    battingStats: { findMany: async () => [] },
    bowlingStats: { findMany: async () => [] },
  });
  assert.equal(unavailable.grounded, false);
  assert.equal(unavailable.limitation, "MISSING_FACT");
  assert.equal(unavailable.outcome, ASK_OUTCOME.SUPPORTED_BUT_DATA_UNAVAILABLE);

  await assert.rejects(
    () => Promise.resolve().then(() => askProviderFailure(new Error("private details"))),
    (error) =>
      error instanceof AskMatchError &&
      error.code === "AI_PROVIDER_FAILURE" &&
      error.status === 503 &&
      !error.message.includes("private"),
  );
});

test("Ask the Match returns missing-fact guidance for unavailable score", async () => {
  const db = askDb({
    cycle: {
      cycleNumber: 1,
      status: "LIVE",
      homeTeam: null,
      awayTeam: null,
    },
  });

  const result = await answerMatchQuestion("demo", "What is the target?", db);
  assert.equal(result.grounded, false);
  assert.equal(result.limitation, "MISSING_FACT");
});

test("Ask the Match maps supported intents and retrieves scoped facts", async () => {
  assert.equal(classifyAskIntent("What is the run rate?"), "RUN_RATE");
  assert.equal(classifyAskIntent("Who is the top scorer?"), "TOP_SCORER");
  assert.equal(classifyAskIntent("How many boundaries?"), "BOUNDARY");
  assert.equal(classifyAskIntent("What happened in 2011?"), "UNSUPPORTED");

  const db = askDb({
    cycle: {
      cycleNumber: 1,
      status: "LIVE",
      homeTeam: { id: "team-a", name: "Blue Lions", shortName: "BL" },
      awayTeam: { id: "team-b", name: "Red Tigers", shortName: "RT" },
    },
    score: {
      id: "innings-1",
      runs: 60,
      wickets: 2,
      legalBalls: 30,
      target: null,
      status: "LIVE",
      currentStrikerId: null,
      currentNonStrikerId: null,
      currentBowlerId: null,
    },
  });
  db.battingStats = {
    findMany: async () => [
      { playerId: "batter-1", player: { id: "batter-1", name: "Aarav" }, runs: 35, ballsFaced: 20, fours: 4, sixes: 1 },
      { playerId: "batter-2", player: { id: "batter-2", name: "Kabir" }, runs: 21, ballsFaced: 10, fours: 2, sixes: 1 },
    ],
  };
  db.bowlingStats = {
    findMany: async () => [
      { playerId: "bowler-1", player: { id: "bowler-1", name: "Dev" }, legalBalls: 18, runsConceded: 24, wickets: 2, maidens: 1 },
    ],
  };

  const runRate = await answerMatchQuestion("demo", "What is the run rate?", db);
  assert.equal(runRate.grounded, true);
  assert.match(runRate.answer, /12\.00/);
  assert.ok(runRate.scope.inningsId);

  const topScorer = await answerMatchQuestion("demo", "Who is the top scorer?", db);
  assert.equal(topScorer.grounded, true, JSON.stringify(topScorer));
  assert.match(topScorer.answer, /Aarav/);
  assert.match(topScorer.answer, /35 runs/);

  const boundaries = await answerMatchQuestion("demo", "How many boundaries?", db);
  assert.equal(boundaries.grounded, true);
  assert.match(boundaries.answer, /6 fours/);
  assert.match(boundaries.answer, /2 sixes/);

  const bowlingFigures = await answerMatchQuestion("demo", "What is Dev's economy?", db);
  assert.equal(bowlingFigures.grounded, true);
  assert.match(bowlingFigures.answer, /economy rate of 8\.00/);
  assert.match(bowlingFigures.answer, /1 maiden overs/);

  const strikeRate = await answerMatchQuestion("demo", "What is Aarav's strike rate?", db);
  assert.equal(strikeRate.grounded, true);
  assert.match(strikeRate.answer, /175\.00/);
});

test("retrieval reports missing and unsupported facts without guessing", async () => {
  const db = askDb();
  db.battingStats = { findMany: async () => [] };
  db.bowlingStats = { findMany: async () => [] };

  const unsupported = await answerMatchQuestion("demo", "Who should win the toss?", db);
  assert.equal(unsupported.grounded, false);
  assert.equal(unsupported.limitation, "UNSUPPORTED_QUESTION");

  const retrieval = await retrieveMatchFacts("demo", "Who is the top scorer?", db);
  assert.equal(retrieval.intent, "TOP_SCORER");
  assert.deepEqual(retrieval.scope.publicMatchId, "demo");
  assert.ok(retrieval.facts);
});

test("Ask orchestration phrases grounded facts and returns provider failures safely", async () => {
  const db = askDb({
    cycle: {
      cycleNumber: 1,
      status: "LIVE",
      homeTeam: { id: "team-a", name: "Blue Lions", shortName: "BL" },
      awayTeam: { id: "team-b", name: "Red Tigers", shortName: "RT" },
    },
    score: {
      id: "innings-1",
      runs: 42,
      wickets: 3,
      legalBalls: 18,
      target: 160,
      status: "LIVE",
    },
  });
  db.battingStats = { findMany: async () => [] };
  db.bowlingStats = { findMany: async () => [] };

  const phrased = await answerMatchQuestion(
    "demo",
    "What is the current score?",
    db,
    {
      adapter: {
        generateAnswer: async () => ({
          text: "Blue Lions are at 42/3.",
          model: "test-model",
        }),
      },
    },
  );
  assert.equal(phrased.grounded, true);
  assert.equal(phrased.answer, "Blue Lions are at 42/3.");

  await assert.rejects(
    () => answerMatchQuestion(
      "demo",
      "What is the current score?",
      db,
      {
        adapter: {
          generateAnswer: async () => {
            const error = new Error("private provider details");
            error.code = "PROVIDER_TIMEOUT";
            throw error;
          },
        },
      },
    ),
    (error) =>
      error instanceof AskMatchError &&
      error.code === "AI_PROVIDER_FAILURE" &&
      error.status === 503,
  );

  await assert.rejects(
    () => answerMatchQuestion(
      "demo",
      "What is the current score?",
      db,
      {
        adapter: {
          generateAnswer: async () => ({
            text: "The score is 99/1.",
          }),
        },
      },
    ),
    (error) =>
      error instanceof AskMatchError &&
      error.code === "AI_PROVIDER_FAILURE" &&
      error.status === 502,
  );
});

test("Ask the Match rejects unknown match and invalid questions", async () => {
  await assert.rejects(
    () => answerMatchQuestion(
      "missing",
      "What is the score?",
      { match: { findUnique: async () => null } },
    ),
    (error) =>
      error instanceof AskMatchError &&
      error.code === "MATCH_NOT_FOUND",
  );

  await assert.rejects(
    () => answerMatchQuestion("demo", " ", askDb()),
    (error) =>
      error instanceof AskMatchError &&
      error.code === "INVALID_QUESTION",
  );
});

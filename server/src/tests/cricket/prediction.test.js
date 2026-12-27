import test from "node:test";
import assert from "node:assert/strict";

import {
  PREDICTION_BUCKETS,
  PREDICTION_BUCKET_VALUES,
  isPredictionBucket,
  classifyPredictionBucket,
  bucketContainsRuns,
  calculatePredictionPoints,
  evaluateOverPredictions,
  derivePredictionWindow,
  predictionBucketSchema,
  predictionScope,
  getPredictionByScope,
  createPrediction,
  PredictionError,
  getPredictionState,
  submitPrediction,
} from "../../modules/match/index.js";

function openDb({ prediction = null, deliveries = [] } = {}) {
  let matchLookupCount = 0;
  return {
    match: {
      findUnique: async ({ where }) => {
        if (where.publicId) {
          return { id: "match-1", publicId: "demo" };
        }
        matchLookupCount += 1;
        return {
          cycles: [{
            id: "cycle-1",
            cycleNumber: 1,
            status: "LIVE",
            innings: [{
              id: "innings-1",
              inningsNumber: 1,
              status: "LIVE",
              legalBalls: 0,
            }],
          }],
        };
      },
    },
    delivery: {
      findMany: async () => deliveries,
    },
    prediction: {
      findUnique: async () => prediction,
      create: async ({ data }) => ({ id: "prediction-1", points: 0, evaluatedAt: null, ...data }),
    },
  };
}

test("prediction bucket domain validates canonical values and boundaries", () => {
  assert.deepEqual(PREDICTION_BUCKET_VALUES, [
    "ZERO_TO_FIVE",
    "SIX_TO_TEN",
    "ELEVEN_PLUS",
  ]);

  for (const bucket of PREDICTION_BUCKET_VALUES) {
    assert.equal(isPredictionBucket(bucket), true);
  }
  for (const bucket of ["zero_to_five", "TWELVE_PLUS", 11, null, undefined]) {
    assert.equal(isPredictionBucket(bucket), false);
  }

  const classified = {
    0: "ZERO_TO_FIVE",
    5: "ZERO_TO_FIVE",
    6: "SIX_TO_TEN",
    10: "SIX_TO_TEN",
    11: "ELEVEN_PLUS",
    25: "ELEVEN_PLUS",
  };
  for (const [runs, bucket] of Object.entries(classified)) {
    const total = Number(runs);
    assert.equal(classifyPredictionBucket(total), bucket);
    assert.equal(bucketContainsRuns(bucket, total), true);
  }
  assert.throws(() => classifyPredictionBucket(-1), RangeError);
  assert.throws(() => classifyPredictionBucket(1.5), RangeError);
  assert.throws(() => bucketContainsRuns("UNKNOWN", 5), TypeError);
});

test("prediction request schema accepts only canonical bucket values", () => {
  for (const bucket of PREDICTION_BUCKET_VALUES) {
    assert.equal(predictionBucketSchema.safeParse(bucket).success, true);
  }
  for (const bucket of ["zero_to_five", "TWELVE_PLUS", 11, null, "", "  ZERO_TO_FIVE"]) {
    assert.equal(predictionBucketSchema.safeParse(bucket).success, false);
  }
});

test("prediction point helper uses exact, adjacent, and non-adjacent buckets", () => {
  assert.equal(calculatePredictionPoints("ZERO_TO_FIVE", 5), 10);
  assert.equal(calculatePredictionPoints("ZERO_TO_FIVE", 6), 3);
  assert.equal(calculatePredictionPoints("ZERO_TO_FIVE", 11), 0);
  assert.equal(calculatePredictionPoints("SIX_TO_TEN", 10), 10);
  assert.equal(calculatePredictionPoints("SIX_TO_TEN", 5), 3);
  assert.equal(calculatePredictionPoints("ELEVEN_PLUS", 11), 10);
  assert.equal(calculatePredictionPoints("ELEVEN_PLUS", 5), 0);
  assert.throws(() => calculatePredictionPoints("UNKNOWN", 5), TypeError);
  assert.throws(() => calculatePredictionPoints("ZERO_TO_FIVE", -1), RangeError);
});

test("completed over evaluates every prediction exactly once from authoritative team runs", async () => {
  let updateCount = 0;
  const predictions = [
    { id: "prediction-1", bucket: "ZERO_TO_FIVE", evaluatedAt: null },
    { id: "prediction-2", bucket: "SIX_TO_TEN", evaluatedAt: null },
  ];
  const db = {
    $transaction: async (operation) => operation(db),
    overRecord: {
      findUnique: async () => ({
        completed: true,
        teamRuns: 10,
      }),
    },
    delivery: { findMany: async () => [] },
    prediction: {
      findMany: async () => predictions,
      updateMany: async ({ where, data }) => {
        if (where.evaluatedAt !== null) throw new Error("Evaluation must be conditional.");
        const prediction = predictions.find((item) => item.id === where.id);
        if (!prediction?.evaluatedAt) {
          Object.assign(prediction, data);
          updateCount += 1;
          return { count: 1 };
        }
        return { count: 0 };
      },
    },
  };

  const result = await evaluateOverPredictions({
    cycleId: "cycle-1",
    inningsId: "innings-1",
    overNumber: 1,
    inningsStatus: "LIVE",
    db,
  });
  assert.equal(result.actualRuns, 10);
  assert.equal(result.evaluated, 2);
  assert.equal(updateCount, 2);
  assert.equal(predictions[0].points, 3);
  assert.equal(predictions[1].points, 10);

  const repeated = await evaluateOverPredictions({
    cycleId: "cycle-1",
    inningsId: "innings-1",
    overNumber: 1,
    inningsStatus: "LIVE",
    db,
  });
  assert.equal(repeated.evaluated, 0);
  assert.equal(updateCount, 2);
});

test("innings-ending partial over evaluates accepted delivery run total", async () => {
  const prediction = {
    id: "prediction-1",
    bucket: "ELEVEN_PLUS",
    evaluatedAt: null,
  };
  const db = {
    $transaction: async (operation) => operation(db),
    overRecord: {
      findUnique: async () => ({
        completed: false,
        teamRuns: 8,
      }),
    },
    delivery: {
      findMany: async () => [
        { totalRuns: 4 },
        { totalRuns: 2 },
        { totalRuns: 2 },
      ],
    },
    prediction: {
      findMany: async () => [prediction],
      updateMany: async ({ data }) => {
        Object.assign(prediction, data);
        return { count: 1 };
      },
    },
  };

  const result = await evaluateOverPredictions({
    cycleId: "cycle-1",
    inningsId: "innings-1",
    overNumber: 3,
    inningsStatus: "COMPLETED",
    db,
  });
  assert.equal(result.actualRuns, 8);
  assert.equal(result.evaluated, 1);
  assert.equal(prediction.points, 3);
  assert.ok(prediction.evaluatedAt);
});

test("invalid actual run totals fail evaluation observably", async () => {
  const db = {
    $transaction: async (operation) => operation(db),
    overRecord: {
      findUnique: async () => ({
        completed: true,
        teamRuns: -1,
      }),
    },
    delivery: { findMany: async () => [] },
    prediction: { findMany: async () => [] },
  };

  await assert.rejects(
    () => evaluateOverPredictions({
      cycleId: "cycle-1",
      inningsId: "innings-1",
      overNumber: 1,
      inningsStatus: "LIVE",
      db,
    }),
    (error) =>
      error instanceof PredictionError &&
      error.code === "INVALID_ACTUAL_RUNS",
  );
});

test("open upcoming over exposes all supported prediction buckets", async () => {
  assert.deepEqual(Object.values(PREDICTION_BUCKETS), [
    "ZERO_TO_FIVE",
    "SIX_TO_TEN",
    "ELEVEN_PLUS",
  ]);

  const state = await getPredictionState("demo", "user-1", openDb());
  assert.equal(state.upcomingOver, 1);
  assert.equal(state.locked, false);
  assert.equal(state.reason, "OPEN");
});

test("prediction window derives from innings and cycle lifecycle", () => {
  const cycle = { id: "cycle-1", status: "LIVE" };
  const innings = { id: "innings-1", status: "LIVE", legalBalls: 0 };

  assert.deepEqual(
    derivePredictionWindow({ cycle, innings, targetOverDeliveries: [] }),
    {
      cycleId: "cycle-1",
      inningsId: "innings-1",
      upcomingOver: 1,
      locked: false,
      reason: "OPEN",
    },
  );
  assert.equal(
    derivePredictionWindow({
      cycle,
      innings,
      targetOverDeliveries: [{ seq: 1 }],
    }).locked,
    true,
  );
  assert.equal(
    derivePredictionWindow({
      cycle,
      innings: { ...innings, status: "COMPLETED" },
      targetOverDeliveries: [],
    }).locked,
    true,
  );
  assert.equal(
    derivePredictionWindow({ cycle: null, innings: null }).locked,
    true,
  );
});

test("submission serializes against the authoritative innings row", async () => {
  const db = openDb();
  let lockCount = 0;
  let createdInTransaction = false;
  const tx = {
    ...db,
    $queryRaw: async () => {
      lockCount += 1;
      return [];
    },
  };
  db.$transaction = async (operation) => operation(tx);
  tx.prediction.create = async ({ data }) => {
    createdInTransaction = true;
    return { id: "prediction-1", points: 0, evaluatedAt: null, ...data };
  };

  const result = await submitPrediction(
    "demo",
    "user-1",
    "ZERO_TO_FIVE",
    db,
  );

  assert.equal(lockCount, 1);
  assert.equal(createdInTransaction, true);
  assert.equal(result.prediction.bucket, "ZERO_TO_FIVE");
});

test("successful submission returns a safe scoped prediction confirmation", async () => {
  const db = openDb();
  const result = await submitPrediction(
    "demo",
    "user-1",
    "SIX_TO_TEN",
    db,
  );

  assert.equal(result.id, "prediction-1");
  assert.equal(result.matchId, "demo");
  assert.equal(result.cycleId, "cycle-1");
  assert.equal(result.inningsId, "innings-1");
  assert.equal(result.overNumber, 1);
  assert.equal(result.status, "PENDING");
  assert.equal(result.prediction.bucket, "SIX_TO_TEN");
  assert.equal("userId" in result, false);
  assert.equal("passwordHash" in result.prediction, false);
});

test("prediction submission requires an authenticated user and validates the match", async () => {
  await assert.rejects(
    () => submitPrediction("missing", "user-1", "ZERO_TO_FIVE", {
      match: { findUnique: async () => null },
    }),
    (error) =>
      error instanceof PredictionError &&
      error.code === "MATCH_NOT_FOUND" &&
      error.status === 404,
  );

  await assert.rejects(
    () => submitPrediction("demo", null, "ZERO_TO_FIVE", openDb()),
    (error) =>
      error instanceof PredictionError &&
      error.code === "UNAUTHENTICATED",
  );
});

test("over that has begun is locked", async () => {
  const state = await getPredictionState(
    "demo",
    "user-1",
    openDb({ deliveries: [{ seq: 1, isLegal: true, totalRuns: 1 }] }),
  );
  assert.equal(state.locked, true);
});

test("late prediction submission is rejected by the server", async () => {
  await assert.rejects(
    () => submitPrediction(
      "demo",
      "user-1",
      "ZERO_TO_FIVE",
      openDb({ deliveries: [{ seq: 1, isLegal: true, totalRuns: 1 }] }),
    ),
    (error) =>
      error instanceof PredictionError &&
      error.code === "PREDICTION_LOCKED",
  );
});

test("duplicate prediction is reported as a conflict", async () => {
  const db = openDb();
  db.prediction.create = async () => {
    const error = new Error("Duplicate prediction.");
    error.code = "P2002";
    throw error;
  };

  await assert.rejects(
    () => submitPrediction(
      "demo",
      "user-1",
      "SIX_TO_TEN",
      db,
    ),
    (error) =>
      error instanceof PredictionError &&
      error.code === "PREDICTION_DUPLICATE",
  );
});

test("prediction scope keys unique identity across cycle innings and over", () => {
  assert.deepEqual(
    predictionScope({
      userId: "user-1",
      cycleId: "cycle-1",
      inningsId: "innings-1",
      overNumber: 7,
    }),
    {
      userId_cycleId_inningsId_overNumber: {
        userId: "user-1",
        cycleId: "cycle-1",
        inningsId: "innings-1",
        overNumber: 7,
      },
    },
  );
});

test("repository lookup and create use the prediction scope", async () => {
  let lookedUpScope = null;
  let createdData = null;
  const db = {
    prediction: {
      findUnique: async ({ where }) => {
        lookedUpScope = where.userId_cycleId_inningsId_overNumber;
        return null;
      },
      create: async ({ data }) => {
        createdData = data;
        return { id: "prediction-1", points: 0, evaluatedAt: null, ...data };
      },
    },
  };

  await getPredictionByScope({
    userId: "user-1",
    cycleId: "cycle-1",
    inningsId: "innings-1",
    overNumber: 7,
  }, db);
  const created = await createPrediction({
    userId: "user-1",
    cycleId: "cycle-1",
    inningsId: "innings-1",
    overNumber: 7,
    bucket: "SIX_TO_TEN",
  }, db);

  assert.deepEqual(lookedUpScope, {
    userId: "user-1",
    cycleId: "cycle-1",
    inningsId: "innings-1",
    overNumber: 7,
  });
  assert.equal(createdData.bucket, "SIX_TO_TEN");
  assert.equal(created.bucket, "SIX_TO_TEN");
});

test("concurrent submissions create only one prediction and leave original bucket unchanged", async () => {
  const db = openDb();
  const records = new Map();
  db.prediction.findUnique = async ({ where }) => {
    const scope = where.userId_cycleId_inningsId_overNumber;
    const key = [scope.userId, scope.cycleId, scope.inningsId, scope.overNumber].join(":");
    return records.get(key) ?? null;
  };
  db.prediction.create = async ({ data }) => {
    const key = [data.userId, data.cycleId, data.inningsId, data.overNumber].join(":");
    if (records.has(key)) {
      const error = new Error("Duplicate prediction.");
      error.code = "P2002";
      throw error;
    }
    const record = { id: "prediction-1", points: 0, evaluatedAt: null, ...data };
    records.set(key, record);
    return record;
  };

  const attempts = await Promise.allSettled([
    submitPrediction("demo", "user-1", "ZERO_TO_FIVE", db),
    submitPrediction("demo", "user-1", "ELEVEN_PLUS", db),
  ]);

  assert.equal(attempts.filter((attempt) => attempt.status === "fulfilled").length, 1);
  const rejected = attempts.find((attempt) => attempt.status === "rejected");
  assert.equal(rejected.reason.code, "PREDICTION_DUPLICATE");
  assert.equal(records.size, 1);
  assert.equal([...records.values()][0].bucket, attempts.find(
    (attempt) => attempt.status === "fulfilled",
  ).value.prediction.bucket);
});

test("previous over result does not replace the current over prediction", async () => {
  const db = openDb();
  const findMatch = db.match.findUnique;
  db.match.findUnique = async (args) => {
    const result = await findMatch(args);
    if (!args.where.publicId) result.cycles[0].innings[0].legalBalls = 6;
    return result;
  };
  const evaluatedAt = new Date("2026-01-01T00:00:00Z");
  db.prediction.findUnique = async ({ where }) =>
    where.userId_cycleId_inningsId_overNumber.overNumber === 1
      ? { bucket: "ZERO_TO_FIVE", points: 10, evaluatedAt }
      : null;

  const state = await getPredictionState("demo", "user-1", db);
  assert.equal(state.upcomingOver, 2);
  assert.equal(state.locked, false);
  assert.equal(state.prediction, null);
  assert.deepEqual(state.previousPrediction, {
    overNumber: 1,
    bucket: "ZERO_TO_FIVE",
    points: 10,
    evaluatedAt,
  });
});

test("previous over is evaluated even when the next prediction exists", async () => {
  const db = openDb();
  const findMatch = db.match.findUnique;
  db.match.findUnique = async (args) => {
    const result = await findMatch(args);
    if (!args.where.publicId) result.cycles[0].innings[0].legalBalls = 6;
    return result;
  };
  db.delivery.findMany = async ({ where }) =>
    where.overNumber === 1
      ? Array.from({ length: 6 }, () => ({ isLegal: true, totalRuns: 1 }))
      : [];
  db.prediction.findUnique = async ({ where }) =>
    where.userId_cycleId_inningsId_overNumber.overNumber === 1
      ? { id: "previous", bucket: "SIX_TO_TEN", points: 0, evaluatedAt: null }
      : { id: "current", bucket: "ELEVEN_PLUS", points: 0, evaluatedAt: null };
  db.prediction.update = async ({ data }) => ({
    id: "previous",
    bucket: "SIX_TO_TEN",
    ...data,
  });

  const state = await getPredictionState("demo", "user-1", db);
  assert.equal(state.prediction.bucket, "ELEVEN_PLUS");
  assert.equal(state.previousPrediction.points, 10);
  assert.ok(state.previousPrediction.evaluatedAt);
});

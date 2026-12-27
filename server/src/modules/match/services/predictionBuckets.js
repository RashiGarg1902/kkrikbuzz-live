export const PREDICTION_BUCKETS = Object.freeze({
  ZERO_TO_FIVE: "ZERO_TO_FIVE",
  SIX_TO_TEN: "SIX_TO_TEN",
  ELEVEN_PLUS: "ELEVEN_PLUS",
});

export const PREDICTION_BUCKET_VALUES = Object.freeze([
  PREDICTION_BUCKETS.ZERO_TO_FIVE,
  PREDICTION_BUCKETS.SIX_TO_TEN,
  PREDICTION_BUCKETS.ELEVEN_PLUS,
]);

export function isPredictionBucket(value) {
  return typeof value === "string" && PREDICTION_BUCKET_VALUES.includes(value);
}

export function classifyPredictionBucket(runs) {
  if (!Number.isInteger(runs) || runs < 0) {
    throw new RangeError("Actual runs must be a non-negative integer.");
  }
  if (runs <= 5) return PREDICTION_BUCKETS.ZERO_TO_FIVE;
  if (runs <= 10) return PREDICTION_BUCKETS.SIX_TO_TEN;
  return PREDICTION_BUCKETS.ELEVEN_PLUS;
}

export function bucketContainsRuns(bucket, runs) {
  if (!isPredictionBucket(bucket)) {
    throw new TypeError("Unsupported prediction bucket.");
  }
  if (!Number.isInteger(runs) || runs < 0) {
    throw new RangeError("Actual runs must be a non-negative integer.");
  }
  return classifyPredictionBucket(runs) === bucket;
}

export function calculatePredictionPoints(bucket, actualRuns) {
  if (!isPredictionBucket(bucket)) {
    throw new TypeError("Unsupported prediction bucket.");
  }

  const actualBucket = classifyPredictionBucket(actualRuns);
  if (bucket === actualBucket) return 10;

  const bucketIndex = {
    [PREDICTION_BUCKETS.ZERO_TO_FIVE]: 0,
    [PREDICTION_BUCKETS.SIX_TO_TEN]: 1,
    [PREDICTION_BUCKETS.ELEVEN_PLUS]: 2,
  };
  return Math.abs(bucketIndex[bucket] - bucketIndex[actualBucket]) === 1 ? 3 : 0;
}

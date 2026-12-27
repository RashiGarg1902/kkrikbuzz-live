import prisma from "../../../lib/prisma.js";
import { getMatchByPublicId } from "../repositories/match.repository.js";
import {
  createPrediction,
  getPredictionByScope,
  PredictionRepositoryError,
} from "../repositories/prediction.repository.js";
import {
  PREDICTION_BUCKETS,
  PREDICTION_BUCKET_VALUES,
  isPredictionBucket,
  classifyPredictionBucket,
  bucketContainsRuns,
  calculatePredictionPoints,
} from "./predictionBuckets.js";

export {
  PREDICTION_BUCKETS,
  PREDICTION_BUCKET_VALUES,
  isPredictionBucket,
  classifyPredictionBucket,
  bucketContainsRuns,
  calculatePredictionPoints,
  derivePredictionWindow,
};
export const bucketForRuns = classifyPredictionBucket;
export const calculatePoints = calculatePredictionPoints;

function derivePredictionWindow({ cycle, innings, targetOverDeliveries = [] }) {
  if (!cycle || !innings) {
    return {
      cycleId: null,
      inningsId: null,
      upcomingOver: null,
      locked: true,
      reason: "NO_ACTIVE_INNINGS",
    };
  }

  const upcomingOver = Math.floor((innings.legalBalls ?? 0) / 6) + 1;
  const locked =
    innings.status !== "LIVE" ||
    cycle.status !== "LIVE" ||
    targetOverDeliveries.length > 0;

  return {
    cycleId: cycle.id,
    inningsId: innings.id,
    upcomingOver,
    locked,
    reason: locked ? "OVER_STARTED_OR_INNINGS_NOT_LIVE" : "OPEN",
  };
}

async function lockPredictionInnings(tx, inningsId) {
  if (!inningsId || typeof tx?.$queryRaw !== "function") return;
  await tx.$queryRaw`
    SELECT "id"
    FROM "Innings"
    WHERE "id" = ${inningsId}
    FOR UPDATE
  `;
}

export async function evaluateOverPredictions({
  cycleId,
  inningsId,
  overNumber,
  inningsStatus,
  db = prisma,
}) {
  if (!cycleId || !inningsId) {
    throw new PredictionError(
      "Cycle and innings references are required.",
      "INVALID_PREDICTION_SCOPE",
      400,
    );
  }
  if (!Number.isInteger(overNumber) || overNumber < 1) {
    throw new PredictionError(
      "A positive over number is required.",
      "INVALID_OVER_NUMBER",
      400,
    );
  }

  async function evaluate(tx) {
    const overRecord = typeof tx.overRecord?.findUnique === "function"
      ? await tx.overRecord.findUnique({
          where: { inningsId_overNumber: { inningsId, overNumber } },
        })
      : null;
    const eligible =
      overRecord?.completed === true ||
      inningsStatus === "COMPLETED";
    if (!eligible) {
      return { cycleId, inningsId, overNumber, evaluated: 0, actualRuns: null };
    }

    let actualRuns = overRecord?.teamRuns;
    if (actualRuns == null) {
      const deliveries = typeof tx.delivery?.findMany === "function"
        ? await tx.delivery.findMany({
            where: { inningsId, overNumber },
            orderBy: { seq: "asc" },
          })
        : [];
      actualRuns = (deliveries ?? []).reduce(
        (sum, delivery) => sum + Number(delivery.totalRuns ?? 0),
        0,
      );
    }
    if (!Number.isSafeInteger(actualRuns) || actualRuns < 0) {
      throw new PredictionError(
        "The authoritative over run total is invalid.",
        "INVALID_ACTUAL_RUNS",
        500,
      );
    }

    if (typeof tx.prediction?.findMany !== "function") {
      return { cycleId, inningsId, overNumber, evaluated: 0, actualRuns };
    }
    const predictions = await tx.prediction.findMany({
      where: { cycleId, inningsId, overNumber },
    });
    let evaluated = 0;
    for (const prediction of predictions ?? []) {
      if (prediction.evaluatedAt) continue;
      const points = calculatePredictionPoints(prediction.bucket, actualRuns);
      if (typeof tx.prediction.updateMany !== "function") continue;
      const result = await tx.prediction.updateMany({
        where: { id: prediction.id, evaluatedAt: null },
        data: { points, evaluatedAt: new Date() },
      });
      evaluated += Number(result?.count ?? 0);
    }
    return { cycleId, inningsId, overNumber, evaluated, actualRuns };
  }

  if (typeof db.$transaction === "function") {
    return db.$transaction(evaluate);
  }
  return evaluate(db);
}

export class PredictionError extends Error {
  constructor(message, code = "PREDICTION_ERROR", status = 400) {
    super(message);
    this.name = "PredictionError";
    this.code = code;
    this.status = status;
  }
}

export async function getPredictionState(publicId, userId, db = prisma) {
  const match = await getMatchByPublicId(publicId, db);
  if (!match) {
    throw new PredictionError("Unknown public match ID.", "MATCH_NOT_FOUND", 404);
  }

  const snapshot = await db.match.findUnique({
    where: { id: match.id },
    include: {
      cycles: {
        orderBy: { cycleNumber: "desc" },
        take: 1,
        include: { innings: { orderBy: { inningsNumber: "desc" }, take: 1 } },
      },
    },
  });
  const cycle = snapshot?.cycles?.[0] ?? null;
  const innings = cycle?.innings?.[0] ?? null;
  if (!cycle || !innings) {
    return {
      matchId: publicId,
      upcomingOver: null,
      locked: true,
      prediction: null,
      reason: "NO_ACTIVE_INNINGS",
    };
  }

  const nextOver = Math.floor((innings.legalBalls ?? 0) / 6) + 1;
  const nextOverDeliveries = await db.delivery.findMany({
    where: { matchId: match.id, inningsId: innings.id, overNumber: nextOver },
    orderBy: { seq: "asc" },
  });
  const window = derivePredictionWindow({
    cycle,
    innings,
    targetOverDeliveries: nextOverDeliveries,
  });
  const locked = window.locked;

  const prediction = userId
    ? await getPredictionByScope(
        {
          userId,
          cycleId: cycle.id,
          inningsId: innings.id,
          overNumber: nextOver,
        },
        db,
      )
    : null;

  let previousPrediction = null;
  if (userId && nextOver > 1) {
    const previousOver = nextOver - 1;
    previousPrediction = await getPredictionByScope(
      {
        userId,
        cycleId: cycle.id,
        inningsId: innings.id,
        overNumber: previousOver,
      },
      db,
    );
    if (previousPrediction && !previousPrediction.evaluatedAt) {
      const completedDeliveries = await db.delivery.findMany({
        where: { matchId: match.id, inningsId: innings.id, overNumber: previousOver },
        orderBy: { seq: "asc" },
      });
      const completedLegalBalls = completedDeliveries.filter(
        (delivery) => delivery.isLegal,
      ).length;
      if (completedLegalBalls === 6) {
        const actualRuns = completedDeliveries.reduce(
          (sum, delivery) => sum + Number(delivery.totalRuns ?? 0),
          0,
        );
        const points = calculatePoints(previousPrediction.bucket, actualRuns);
        previousPrediction = await db.prediction.update({
          where: { id: previousPrediction.id },
          data: { points, evaluatedAt: new Date() },
        });
      }
    }
  }

  return {
    matchId: publicId,
    cycleId: cycle.id,
    inningsId: innings.id,
    upcomingOver: nextOver,
    locked,
    prediction: prediction
      ? {
          bucket: prediction.bucket,
          points: prediction.points,
          evaluatedAt: prediction.evaluatedAt,
        }
      : null,
    previousPrediction: previousPrediction
      ? {
          overNumber: nextOver - 1,
          bucket: previousPrediction.bucket,
          points: previousPrediction.points,
          evaluatedAt: previousPrediction.evaluatedAt,
        }
      : null,
    reason: locked ? "OVER_STARTED_OR_INNINGS_NOT_LIVE" : "OPEN",
  };
}

export async function submitPrediction(publicId, userId, bucket, db = prisma) {
  if (!userId) {
    throw new PredictionError(
      "Authentication is required to submit predictions.",
      "UNAUTHENTICATED",
      401,
    );
  }
  if (!isPredictionBucket(bucket)) {
    throw new PredictionError("Unsupported prediction bucket.", "INVALID_BUCKET", 400);
  }

  async function submitInTransaction(tx) {
    let state = await getPredictionState(publicId, userId, tx);
    if (state.cycleId && state.inningsId) {
      await lockPredictionInnings(tx, state.inningsId);
    }
    state = state.cycleId && state.inningsId
      ? await getPredictionState(publicId, userId, tx)
      : state;
    if (!state.cycleId || !state.inningsId) {
      throw new PredictionError("Predictions are unavailable.", "PREDICTIONS_CLOSED", 409);
    }
    if (state.locked) {
      throw new PredictionError("The upcoming over is locked.", "PREDICTION_LOCKED", 409);
    }

    try {
      const existing = await getPredictionByScope(
        {
          userId,
          cycleId: state.cycleId,
          inningsId: state.inningsId,
          overNumber: state.upcomingOver,
        },
        tx,
      );
      if (existing) {
        throw new PredictionError(
          "A prediction already exists for this over.",
          "PREDICTION_DUPLICATE",
          409,
        );
      }

      const prediction = await createPrediction(
        {
          userId,
          cycleId: state.cycleId,
          inningsId: state.inningsId,
          overNumber: state.upcomingOver,
          bucket,
        },
        tx,
      );
      return {
        matchId: publicId,
        id: prediction.id,
        cycleId: state.cycleId,
        inningsId: state.inningsId,
        overNumber: state.upcomingOver,
        upcomingOver: state.upcomingOver,
        locked: true,
        status: "PENDING",
        prediction: {
          id: prediction.id,
          cycleId: state.cycleId,
          inningsId: state.inningsId,
          overNumber: state.upcomingOver,
          bucket: prediction.bucket,
          points: prediction.points,
          evaluatedAt: prediction.evaluatedAt,
        },
      };
    } catch (error) {
      if (error instanceof PredictionError) throw error;
      if (error instanceof PredictionRepositoryError) {
        if (error.code === "PREDICTION_DUPLICATE") {
          throw new PredictionError(error.message, "PREDICTION_DUPLICATE", 409);
        }
        throw error;
      }
      if (error?.code === "P2002") {
        throw new PredictionError(
          "A prediction already exists for this over.",
          "PREDICTION_DUPLICATE",
          409,
        );
      }
      throw error;
    }
  }

  if (typeof db.$transaction === "function") {
    return db.$transaction(submitInTransaction);
  }
  return submitInTransaction(db);
}

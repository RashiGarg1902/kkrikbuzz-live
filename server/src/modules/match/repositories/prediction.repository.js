import prisma from "../../../lib/prisma.js";

export class PredictionRepositoryError extends Error {
  constructor(message, code = "PREDICTION_REPOSITORY_ERROR", cause) {
    super(message);
    this.name = "PredictionRepositoryError";
    this.code = code;
    this.cause = cause;
  }
}

export function predictionScope({ userId, cycleId, inningsId, overNumber }) {
  return {
    userId_cycleId_inningsId_overNumber: {
      userId,
      cycleId,
      inningsId,
      overNumber,
    },
  };
}

export function getPredictionByScope(scope, db = prisma) {
  return db.prediction.findUnique({
    where: predictionScope(scope),
  });
}

export async function createPrediction(predictionData, db = prisma) {
  try {
    return await db.prediction.create({
      data: {
        userId: predictionData.userId,
        cycleId: predictionData.cycleId,
        inningsId: predictionData.inningsId,
        overNumber: predictionData.overNumber,
        bucket: predictionData.bucket,
      },
    });
  } catch (error) {
    if (error?.code === "P2002") {
      throw new PredictionRepositoryError(
        "A prediction already exists for this over.",
        "PREDICTION_DUPLICATE",
        error,
      );
    }
    if (error?.code === "P2003") {
      throw new PredictionRepositoryError(
        "Prediction references invalid user, cycle or innings data.",
        "INVALID_PREDICTION_REFERENCE",
        error,
      );
    }
    throw error;
  }
}

import {
  getPredictionState,
  submitPrediction,
  PredictionError,
} from "../services/prediction.service.js";
import { AppError, NotFoundError, ValidationError } from "../../../lib/errors.js";

export function predictionController({ db } = {}) {
  return {
    get: async function getPrediction(req, res, next) {
      try {
        const state = await getPredictionState(
          req.params.publicId,
          req.auth?.userId,
          db,
        );
        res.status(200).json({ data: state });
      } catch (error) {
        if (error instanceof PredictionError) {
          if (error.status === 404) {
            return next(new NotFoundError(error.message, error.code));
          }
          return next(new AppError(error.message, {
            statusCode: error.status,
            code: error.code,
          }));
        }
        return next(error);
      }
    },
    submit: async function submit(req, res, next) {
      try {
        if (!req.auth?.userId) {
          throw new PredictionError(
            "Authentication is required to submit predictions.",
            "UNAUTHENTICATED",
            401,
          );
        }
        if (req.auth.role !== "FAN") {
          throw new PredictionError(
            "Only authenticated fans can submit predictions.",
            "PREDICTIONS_FANS_ONLY",
            403,
          );
        }
        const result = await submitPrediction(
          req.params.publicId,
          req.auth.userId,
          req.body.bucket,
          db,
        );
        res.status(201).json({ data: result });
      } catch (error) {
        if (error instanceof PredictionError) {
          if (error.status === 404) {
            return next(new NotFoundError(error.message, error.code));
          }
          if (error.status === 400) {
            return next(new ValidationError(error.message, { field: "bucket" }));
          }
          return next(new AppError(error.message, {
            statusCode: error.status,
            code: error.code,
          }));
        }
        return next(error);
      }
    },
  };
}

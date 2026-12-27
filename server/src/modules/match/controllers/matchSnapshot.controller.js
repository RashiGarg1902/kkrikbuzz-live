import {
  getMatchSnapshot,
  MatchSnapshotError,
} from "../services/matchSnapshot.service.js";
import { AppError, NotFoundError } from "../../../lib/errors.js";

export function matchSnapshotController({ db } = {}) {
  return async function getMatchSnapshotHandler(req, res, next) {
    try {
      const snapshot = await getMatchSnapshot(req.params.publicId, db);
      res.status(200).json({ data: snapshot });
    } catch (error) {
      if (typeof next === "function") {
        if (error instanceof MatchSnapshotError) {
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
      if (error instanceof MatchSnapshotError) {
        res.status(error.status).json({
          error: { code: error.code, message: error.message },
        });
        return;
      }
      res.status(500).json({
        error: {
          code: "INTERNAL_ERROR",
          message: "Unable to retrieve match snapshot.",
        },
      });
    }
  };
}

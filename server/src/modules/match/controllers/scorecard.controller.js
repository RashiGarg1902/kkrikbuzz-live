import { getMatchScorecard, ScorecardError } from "../services/scorecard.service.js";
import { AppError, NotFoundError } from "../../../lib/errors.js";

export function matchScorecardController({ db } = {}) {
  return async function getMatchScorecardHandler(req, res, next) {
    try {
      const scorecard = await getMatchScorecard(req.params.publicId, db);
      res.status(200).json({ data: scorecard });
    } catch (error) {
      if (typeof next === "function") {
        if (error instanceof ScorecardError) {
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
      if (error instanceof ScorecardError) {
        res.status(error.status).json({
          error: { code: error.code, message: error.message },
        });
        return;
      }
      res.status(500).json({
        error: { code: "INTERNAL_ERROR", message: "Unable to retrieve match scorecard." },
      });
    }
  };
}

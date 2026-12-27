import {
  getLeaderboard,
  LeaderboardError,
} from "../services/leaderboard.service.js";
import { AppError, NotFoundError } from "../../../lib/errors.js";

export function leaderboardController({ db } = {}) {
  return async function getLeaderboardHandler(req, res, next) {
    try {
      const limit = Number(req.query.limit ?? 50);
      const leaderboard = await getLeaderboard(
        req.params.publicId,
        {
          limit,
          currentUserId: req.auth?.userId ?? null,
          cycleId: req.query.cycleId ?? null,
        },
        db,
      );
      res.status(200).json({ data: leaderboard });
    } catch (error) {
      if (typeof next === "function") {
        if (error instanceof LeaderboardError) {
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
      if (error instanceof LeaderboardError) {
        res.status(error.status).json({
          error: { code: error.code, message: error.message },
        });
        return;
      }
      res.status(500).json({
        error: { code: "INTERNAL_ERROR", message: "Unable to retrieve leaderboard." },
      });
    }
  };
}

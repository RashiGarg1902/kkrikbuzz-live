import { answerMatchQuestion, AskMatchError } from "../services/ask.service.js";
import { AppError, NotFoundError, ValidationError } from "../../../lib/errors.js";
import { config } from "../../../config/index.js";

export function askMatchController({
  db,
  aiAdapter = null,
  rateLimitPerMinute = config.ai.askRateLimitPerMinute,
  now = () => Date.now(),
} = {}) {
  const attempts = new Map();

  function consumeRateLimit(key) {
    const current = now();
    const windowStart = current - (current % 60_000);
    const bucket = attempts.get(key);
    const count = bucket?.windowStart === windowStart ? bucket.count : 0;
    if (count >= rateLimitPerMinute) return false;
    attempts.set(key, { windowStart, count: count + 1 });
    return true;
  }

  return async function askMatch(req, res, next) {
    try {
      const key = `${req.ip ?? "unknown"}:${req.params.publicId}`;
      if (!consumeRateLimit(key)) {
        throw new AppError(
          "Ask the Match rate limit exceeded.",
          { statusCode: 429, code: "ASK_RATE_LIMITED" },
        );
      }
      const result = await answerMatchQuestion(
        req.params.publicId,
        req.body.question,
        db,
        { adapter: aiAdapter },
      );
      res.status(200).json({
        data: {
          matchId: req.params.publicId,
          question: req.body.question.trim(),
          ...result,
        },
      });
    } catch (error) {
      if (error instanceof AskMatchError) {
        if (error.status === 404) {
          return next(new NotFoundError(error.message, error.code));
        }
        if (error.status === 400) {
          return next(new ValidationError(error.message, { field: "question" }));
        }
        return next(new AppError(error.message, {
          statusCode: error.status,
          code: error.code,
        }));
      }
      return next(error);
    }
  };
}

import { Router } from "express";
import { deliveryHistoryController } from "../controllers/deliveryHistory.controller.js";
import { matchSnapshotController } from "../controllers/matchSnapshot.controller.js";
import { validateInput } from "../../../api/middleware/validate.middleware.js";
import {
  publicMatchParamsSchema,
  deliveryHistoryQuerySchema,
  predictionBucketSchema,
  leaderboardQuerySchema,
  chatHistoryQuerySchema,
} from "../../../api/schemas/match.schemas.js";
import { matchScorecardController } from "../controllers/scorecard.controller.js";
import { predictionController } from "../controllers/prediction.controller.js";
import {
  authenticateMiddleware,
  optionalAuthenticateMiddleware,
} from "../../../api/middleware/authenticate.middleware.js";
import { z } from "zod";
import { leaderboardController } from "../controllers/leaderboard.controller.js";
import { chatController } from "../controllers/chat.controller.js";
import { askMatchController } from "../controllers/ask.controller.js";
import { openAIAdapter } from "../../ai/index.js";

export function createDeliveryHistoryRouter({
  db,
  moderateChat,
  logger,
  aiAdapter = openAIAdapter,
} = {}) {
  const router = Router();
  const predictions = predictionController({ db });
  const leaderboard = leaderboardController({ db });
  const chat = chatController({ db, moderateChat, logger });
  const ask = askMatchController({ db, aiAdapter });
  const chatSubmissionValidation = validateInput({
    params: publicMatchParamsSchema,
    body: z.object({
      content: z.string().trim().min(1).max(500).optional(),
      text: z.string().trim().min(1).max(500).optional(),
    }).strict()
      .refine(
        (body) => (body.content !== undefined) !== (body.text !== undefined),
        "Provide exactly one of content or text.",
      )
      .transform((body) => ({
        content: body.content ?? body.text,
      })),
  });
  const chatHistoryValidation = validateInput({
    params: publicMatchParamsSchema,
    query: chatHistoryQuerySchema,
  });
  const predictionRequestValidation = validateInput({
    params: publicMatchParamsSchema,
    body: z.object({
      bucket: predictionBucketSchema,
    }).strict(),
  });
  const leaderboardRequestValidation = validateInput({
    params: publicMatchParamsSchema,
    query: leaderboardQuerySchema,
  });
  const predictionStateValidation = validateInput({
    params: publicMatchParamsSchema,
  });
  router.get(
    "/api/v1/matches/:publicId/deliveries",
    validateInput({
      params: publicMatchParamsSchema,
      query: deliveryHistoryQuerySchema,
    }),
    deliveryHistoryController({ db }),
  );
  router.get(
    "/api/v1/matches/:publicId/snapshot",
    validateInput({ params: publicMatchParamsSchema }),
    matchSnapshotController({ db }),
  );
  router.get(
    "/api/v1/matches/:publicId/scorecard",
    validateInput({ params: publicMatchParamsSchema }),
    matchScorecardController({ db }),
  );
  router.get(
    "/api/v1/matches/:publicId/predictions",
    predictionStateValidation,
    authenticateMiddleware(),
    predictions.get,
  );
  router.get(
    "/api/v1/matches/:publicId/predictions/me",
    predictionStateValidation,
    authenticateMiddleware(),
    predictions.get,
  );
  router.post(
    "/api/v1/matches/:publicId/predictions",
    predictionRequestValidation,
    authenticateMiddleware(),
    predictions.submit,
  );
  router.post(
    "/api/matches/:publicId/predictions",
    predictionRequestValidation,
    authenticateMiddleware(),
    predictions.submit,
  );
  router.get(
    "/api/v1/matches/:publicId/leaderboard",
    leaderboardRequestValidation,
    optionalAuthenticateMiddleware(),
    leaderboard,
  );
  router.get(
    "/api/matches/:publicId/leaderboard",
    leaderboardRequestValidation,
    optionalAuthenticateMiddleware(),
    leaderboard,
  );
  router.post(
    "/api/v1/matches/:publicId/chat",
    authenticateMiddleware(),
    chatSubmissionValidation,
    chat.submit,
  );
  router.post(
    "/api/matches/:publicId/chat",
    authenticateMiddleware(),
    chatSubmissionValidation,
    chat.submit,
  );
  router.get(
    "/api/v1/matches/:publicId/chat",
    chatHistoryValidation,
    chat.get,
  );
  router.get(
    "/api/matches/:publicId/chat",
    chatHistoryValidation,
    chat.get,
  );
  router.post(
    "/api/v1/matches/:publicId/ask",
    validateInput({
      params: publicMatchParamsSchema,
      body: z.object({
        question: z.string().trim().min(1).max(500),
      }).strict(),
    }),
    ask,
  );
  router.post(
    "/api/matches/:publicId/ask",
    validateInput({
      params: publicMatchParamsSchema,
      body: z.object({
        question: z.string().trim().min(1).max(500),
      }).strict(),
    }),
    ask,
  );
  return router;
}

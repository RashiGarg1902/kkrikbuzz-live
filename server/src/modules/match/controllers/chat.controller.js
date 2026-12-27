import {
  consumeChatRateLimit,
  getChatHistory,
  persistChatMessage,
  ChatPersistenceError,
} from "../services/chat.service.js";
import {
  moderateChat as defaultModerateChat,
  ChatModerationUnavailableError,
  MODERATION_DECISION,
  createModerationPort,
} from "../services/chatModeration.service.js";
import { getMatchByPublicId } from "../repositories/match.repository.js";
import {
  AppError,
  DependencyUnavailableError,
  NotFoundError,
  ValidationError,
} from "../../../lib/errors.js";
import { createLogger } from "../../../lib/logger.js";
import prisma from "../../../lib/prisma.js";

export function chatController({
  db = prisma,
  moderateChat = defaultModerateChat,
  logger = createLogger(),
} = {}) {
  const moderationPort =
    typeof moderateChat?.moderate === "function"
      ? moderateChat
      : createModerationPort(moderateChat);
  return {
    get: async function getChat(req, res, next) {
      try {
        const query = req.query ?? { since: 0, limit: 50 };
        const history = await getChatHistory(
          req.params.publicId,
          query,
          db,
        );
        res.status(200).json({
          data: { messages: history.messages },
          meta: {
            publicId: history.publicId,
            since: query.since,
            limit: query.limit,
            nextCursor: history.nextCursor,
            hasMore: history.hasMore,
          },
        });
      } catch (error) {
        if (error instanceof ChatPersistenceError) {
          if (error.code === "MATCH_NOT_FOUND") {
            return next(new NotFoundError(error.message, error.code));
          }
          return next(new AppError(error.message, {
            statusCode: error.status || 400,
            code: error.code,
          }));
        }
        return next(error);
      }
    },
    submit: async function submitChat(req, res, next) {
      try {
        if (req.auth.role !== "FAN") {
          return next(new AppError("Only authenticated fans can send chat messages.", {
            statusCode: 403,
            code: "CHAT_FANS_ONLY",
          }));
        }

        const match = await getMatchByPublicId(req.params.publicId, db);
        if (!match) {
          return next(new NotFoundError("Unknown public match ID.", "MATCH_NOT_FOUND"));
        }

        await consumeChatRateLimit(req.auth.userId, db);
        logger.info("Chat rate limit check allowed", {
          requestId: req.requestId,
          outcome: "allowed",
          userId: req.auth.userId,
        });
        const moderation = await moderationPort.moderate(req.body.content);
        if (moderation?.decision === MODERATION_DECISION.REJECTED) {
          logger.warn("Chat moderation decision", {
            requestId: req.requestId,
            outcome: "rejected",
            userId: req.auth.userId,
          });
          return next(new AppError("This message cannot be posted.", {
            statusCode: 422,
            code: "MODERATION_REJECTED",
          }));
        }
        if (moderation?.decision !== MODERATION_DECISION.APPROVED) {
          throw new ChatModerationUnavailableError("invalid_response");
        }
        logger.info("Chat moderation decision", {
          requestId: req.requestId,
          outcome: "approved",
          userId: req.auth.userId,
        });

        const result = await persistChatMessage({
          matchId: match.id,
          userId: req.auth.userId,
          content: req.body.content,
          status: "APPROVED",
        }, db);

        res.status(201).json({
          data: {
            chatMessageId: result.message.id,
            chatSeq: result.message.messageSeq,
            message: {
              id: result.message.id,
              userId: req.auth.userId,
              name: result.senderName ?? null,
              content: result.message.content,
              text: result.message.content,
              createdAt: result.message.createdAt?.toISOString?.()
                ?? result.message.createdAt
                ?? null,
            },
          },
        });
      } catch (error) {
        if (error instanceof ChatModerationUnavailableError) {
          logger.warn("Chat moderation unavailable", {
            requestId: req.requestId,
            reason: error.reason,
            outcome: "failure",
            userId: req.auth?.userId,
          });
          return next(new DependencyUnavailableError("Chat moderation is temporarily unavailable."));
        }
        if (error instanceof ChatPersistenceError) {
          if (error.code === "MATCH_NOT_FOUND") {
            return next(new NotFoundError(error.message, error.code));
          }
          if (error.code === "INVALID_CHAT_CONTENT") {
            return next(new ValidationError(error.message, { field: "content" }));
          }
          if (error.code === "CHAT_RATE_LIMITED" && error.retryAfterSeconds) {
            res?.setHeader?.("Retry-After", String(error.retryAfterSeconds));
            logger.warn("Chat rate limit check blocked", {
              requestId: req.requestId,
              outcome: "blocked",
              userId: req.auth?.userId,
              retryAfterSeconds: error.retryAfterSeconds,
            });
          }
          return next(new AppError(error.message, {
            statusCode: error.status || 400,
            code: error.code,
            details: error.retryAfterSeconds
              ? { retryAfterSeconds: error.retryAfterSeconds }
              : undefined,
          }));
        }
        return next(error);
      }
    },
  };
}

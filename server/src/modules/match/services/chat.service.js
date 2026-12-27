import { randomUUID } from "node:crypto";
import prisma from "../../../lib/prisma.js";
import {
  allocateNextChatSequence,
  getMatchByPublicId,
} from "../repositories/match.repository.js";

export class ChatPersistenceError extends Error {
  constructor(message, code = "CHAT_PERSISTENCE_ERROR", cause, retryAfterSeconds = null) {
    super(message);
    this.name = "ChatPersistenceError";
    this.code = code;
    this.cause = cause;
    this.status = code === "CHAT_RATE_LIMITED" ? 429 : 400;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export class ChatRateLimitError extends ChatPersistenceError {
  constructor(retryAfterSeconds = null) {
    super(
      "Chat rate limit exceeded. Try again shortly.",
      "CHAT_RATE_LIMITED",
      undefined,
      retryAfterSeconds,
    );
    this.name = "ChatRateLimitError";
  }
}

export const CHAT_RATE_LIMIT_WINDOW_MS = 10_000;
export const CHAT_RATE_LIMIT_MAX_ATTEMPTS = 5;

function retryAfterSecondsFor(attempts, now) {
  if (!attempts.length) return 1;
  const oldest = attempts
    .map((attempt) => new Date(attempt.attemptedAt).getTime())
    .filter((timestamp) => Number.isFinite(timestamp))
    .sort((left, right) => left - right)[0];
  if (!Number.isFinite(oldest)) return 1;
  return Math.max(1, Math.ceil((oldest + CHAT_RATE_LIMIT_WINDOW_MS - now.getTime()) / 1000));
}

async function consumeFallbackChatRateLimit(userId, db) {
  const recentMessages = await db.chatMessage.findMany({
    where: {
      userId,
      createdAt: { gte: new Date(Date.now() - CHAT_RATE_LIMIT_WINDOW_MS) },
    },
    select: { id: true },
    take: CHAT_RATE_LIMIT_MAX_ATTEMPTS,
  });
  if (recentMessages.length >= CHAT_RATE_LIMIT_MAX_ATTEMPTS) {
    throw new ChatRateLimitError(10);
  }
}

export async function consumeChatRateLimit(userId, db = prisma) {
  if (!userId) {
    throw new ChatPersistenceError("Authenticated user is required.", "INVALID_CHAT_REFERENCE");
  }

  if (!db.chatRateLimitAttempt) {
    await consumeFallbackChatRateLimit(userId, db);
    return { allowed: true, retryAfterSeconds: null };
  }

  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"krikbuzz_chat_attempt"}), hashtext(${userId}))`;

    const [clock] = await tx.$queryRaw`SELECT clock_timestamp() AS "now"`;
    const now = new Date(clock?.now ?? Date.now());
    const cutoff = new Date(now.getTime() - CHAT_RATE_LIMIT_WINDOW_MS);

    await tx.chatRateLimitAttempt.deleteMany({
      where: {
        userId,
        attemptedAt: { lte: cutoff },
      },
    });

    const attempts = await tx.chatRateLimitAttempt.findMany({
      where: { userId },
      select: { attemptedAt: true },
      orderBy: { attemptedAt: "asc" },
      take: CHAT_RATE_LIMIT_MAX_ATTEMPTS,
    });

    if (attempts.length >= CHAT_RATE_LIMIT_MAX_ATTEMPTS) {
      const retryAfterSeconds = retryAfterSecondsFor(attempts, now);
      throw new ChatRateLimitError(retryAfterSeconds);
    }

    await tx.chatRateLimitAttempt.create({
      data: { userId, attemptedAt: now },
    });

    return { allowed: true, retryAfterSeconds: null };
  });
}

export async function assertChatRateLimit(userId, db = prisma) {
  if (!db.chatRateLimitAttempt) {
    await consumeFallbackChatRateLimit(userId, db);
    return { allowed: true, retryAfterSeconds: null };
  }
  return consumeChatRateLimit(userId, db);
}

export async function recheckChatRateLimit(userId, db) {
  if (!db.chatRateLimitAttempt) {
    await consumeFallbackChatRateLimit(userId, db);
    return { allowed: true, retryAfterSeconds: null };
  }

  const attempts = await db.chatRateLimitAttempt.findMany({
    where: { userId },
    select: { attemptedAt: true },
    orderBy: { attemptedAt: "asc" },
  });
  if (attempts.length > CHAT_RATE_LIMIT_MAX_ATTEMPTS) {
    const now = new Date();
    throw new ChatRateLimitError(retryAfterSecondsFor(attempts, now));
  }
  return { allowed: true, retryAfterSeconds: null };
}

export function createChatRateLimitService({ db = prisma } = {}) {
  return {
    consume: (userId) => consumeChatRateLimit(userId, db),
  };
}

export async function getChatHistory(
  publicId,
  { since = 0, limit = 50 } = {},
  db = prisma,
) {
  const match = await getMatchByPublicId(publicId, db);
  if (!match) {
    throw new ChatPersistenceError("Unknown public match ID.", "MATCH_NOT_FOUND");
  }

  const rows = await db.chatMessage.findMany({
    where: {
      matchId: match.id,
      messageSeq: { gt: since },
      status: "APPROVED",
    },
    orderBy: { messageSeq: "asc" },
    take: limit + 1,
    include: { user: { select: { id: true, name: true } } },
  });

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const messages = page.map((message) => ({
    chatSeq: message.messageSeq,
    eventId: message.id,
    message: {
      id: message.id,
      userId: message.userId,
      name: message.user?.name ?? null,
      content: message.content,
      text: message.content,
      createdAt:
        message.createdAt?.toISOString?.() ??
        message.createdAt ??
        null,
    },
  }));

  return {
    publicId: match.publicId,
    messages,
    nextCursor: page.length ? page[page.length - 1].messageSeq : since,
    hasMore,
  };
}

export async function persistChatMessage(
  { matchId, userId, content, status },
  db = prisma,
) {
  if (!matchId || !userId) {
    throw new ChatPersistenceError(
      "Match and user references are required.",
      "INVALID_CHAT_REFERENCE",
    );
  }
  if (
    typeof content !== "string" ||
    content.trim().length === 0 ||
    content.length > 500
  ) {
    throw new ChatPersistenceError(
      "Chat content must contain 1-500 characters.",
      "INVALID_CHAT_CONTENT",
    );
  }
  if (!["APPROVED", "REMOVED"].includes(status)) {
    throw new ChatPersistenceError(
      "Unsupported chat moderation status.",
      "INVALID_CHAT_STATUS",
    );
  }

  return db.$transaction(async (tx) => {
    const match = await tx.match.findUnique({
      where: { id: matchId },
      include: { cycles: false },
    });
    if (!match) {
      throw new ChatPersistenceError("Match not found.", "MATCH_NOT_FOUND");
    }
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true },
    });
    if (!user) {
      throw new ChatPersistenceError("User not found.", "USER_NOT_FOUND");
    }

    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"krikbuzz_chat_rate"}), hashtext(${userId}))`;
    await recheckChatRateLimit(userId, tx);

    const messageSeq = await allocateNextChatSequence(tx, matchId);
    const eventId = randomUUID();
    const message = await tx.chatMessage.create({
      data: {
        matchId,
        userId,
        messageSeq,
        content: content.trim(),
        status,
      },
    });

    if (status === "APPROVED") {
      await tx.outboxEvent.create({
        data: {
          id: eventId,
          matchId,
          aggregateType: "ChatMessage",
          aggregateId: message.id,
          eventType: "ChatMessageAccepted",
          payload: {
            eventId,
            eventVersion: 1,
            publicMatchId: match.publicId,
            chatMessageId: message.id,
            chatSeq: messageSeq,
            message: {
              userId,
              name: user.name,
              content: message.content,
              text: message.content,
              createdAt: message.createdAt.toISOString(),
            },
          },
        },
      });
    }

    return {
      message,
      eventPublished: status === "APPROVED",
      senderName: user.name,
    };
  });
}

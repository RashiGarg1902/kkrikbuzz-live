import { randomUUID } from "node:crypto";
import {
  claimPendingOutboxEvent,
  markOutboxFailed,
  markOutboxPublished,
  scheduleOutboxRetry,
} from "./outbox.repository.js";

export class OutboxPublisherError extends Error {
  constructor(message, code = "OUTBOX_PUBLISHER_ERROR", details = {}) {
    super(message);
    this.name = "OutboxPublisherError";
    this.code = code;
    this.details = details;
  }
}

function validateConfig(config) {
  if (
    !Number.isSafeInteger(config?.maxAttempts) ||
    config.maxAttempts <= 0 ||
    !Number.isSafeInteger(config?.baseDelayMs) ||
    config.baseDelayMs < 0 ||
    !Number.isSafeInteger(config?.maxDelayMs) ||
    config.maxDelayMs < config.baseDelayMs
  ) {
    throw new OutboxPublisherError(
      "Invalid outbox publisher retry configuration.",
      "INVALID_PUBLISHER_CONFIG",
    );
  }
}

export function calculateOutboxRetryDelay({
  attempts,
  baseDelayMs,
  maxDelayMs,
  rng = Math.random,
}) {
  const exponent = Math.max(0, attempts - 1);
  const bounded = Math.min(maxDelayMs, baseDelayMs * 2 ** exponent);
  const jitter = Math.floor(rng() * bounded);
  return Math.min(maxDelayMs, bounded + jitter);
}

export function createOutboxPublisher({
  db,
  publish,
  logger = console,
  workerId = randomUUID(),
  claimDurationMs = 30000,
  maxAttempts = 5,
  baseDelayMs = 1000,
  maxDelayMs = 60000,
  rng = Math.random,
  claimEvent = claimPendingOutboxEvent,
  markPublished = markOutboxPublished,
  retryEvent = scheduleOutboxRetry,
  failEvent = markOutboxFailed,
}) {
  validateConfig({ maxAttempts, baseDelayMs, maxDelayMs });
  if (typeof publish !== "function") {
    throw new OutboxPublisherError(
      "A publish function is required.",
      "INVALID_PUBLISHER",
    );
  }

  const log = (level, message, details) => {
    logger?.[level]?.(message, details);
  };

  async function publishOnce(matchId) {
    if (!matchId) {
      throw new OutboxPublisherError(
        "Match identifier is required.",
        "INVALID_MATCH_REFERENCE",
      );
    }

    const event = await claimEvent({
      matchId,
      workerId,
      claimDurationMs,
      db,
    });
    if (!event) return { published: false, event: null };

    const eventId = event.id;
    const correlation = {
      matchId,
      eventId,
      eventType: event.eventType,
      aggregateId: event.aggregateId,
      workerId,
      attempts: event.attempts,
    };

    try {
      await publish(event);
      const published = await markPublished({
        eventId,
        workerId,
        db,
      });
      if (!published) {
        throw new OutboxPublisherError(
          "Outbox event ownership changed before completion.",
          "OUTBOX_CLAIM_LOST",
          correlation,
        );
      }
      log("info", "Outbox event acknowledged.", correlation);
      return { published: true, event };
    } catch (error) {
      const terminal = event.attempts >= maxAttempts;
      const retryDelayMs = calculateOutboxRetryDelay({
        attempts: event.attempts,
        baseDelayMs,
        maxDelayMs,
        rng,
      });
      const errorMessage =
        error instanceof Error ? error.message : "Outbox publication failed.";

      if (terminal) {
        await failEvent({
          eventId,
          workerId,
          errorMessage,
          db,
        });
        log("error", "Outbox event moved to terminal failure.", {
          ...correlation,
          errorCode: error?.code,
          errorMessage,
        });
        return { published: false, failed: true, event, error };
      }

      await retryEvent({
        eventId,
        workerId,
        retryDelayMs,
        errorMessage,
        db,
      });
      log("warn", "Outbox event scheduled for retry.", {
        ...correlation,
        retryDelayMs,
        errorCode: error?.code,
        errorMessage,
      });
      return { published: false, retried: true, event, error };
    }
  }

  return {
    publishOnce,
    workerId,
  };
}

import prisma from "../../lib/prisma.js";

export class OutboxRepositoryError extends Error {
  constructor(message, code = "OUTBOX_REPOSITORY_ERROR", details = {}) {
    super(message);
    this.name = "OutboxRepositoryError";
    this.code = code;
    this.details = details;
  }
}

function validateClaim(input) {
  if (!input?.workerId || !input?.matchId) {
    throw new OutboxRepositoryError(
      "Worker and match identifiers are required.",
      "INVALID_OUTBOX_CLAIM",
    );
  }
  if (
    !Number.isSafeInteger(input.claimDurationMs) ||
    input.claimDurationMs <= 0
  ) {
    throw new OutboxRepositoryError(
      "Claim duration must be a positive integer.",
      "INVALID_CLAIM_DURATION",
    );
  }
}

export async function claimPendingOutboxEvent({
  matchId,
  workerId,
  claimDurationMs,
  db = prisma,
}) {
  validateClaim({ matchId, workerId, claimDurationMs });

  const rows = await db.$queryRaw`
    WITH candidate AS (
      SELECT event."id"
      FROM "OutboxEvent" AS event
      WHERE
        event."matchId" = ${matchId}
        AND (
          (event."status" = 'PENDING' AND event."availableAt" <= NOW())
          OR (
            event."status" = 'PROCESSING'
            AND event."lockedAt" + (${claimDurationMs} * interval '1 millisecond') <= NOW()
          )
        )
        AND NOT EXISTS (
          SELECT 1
          FROM "OutboxEvent" AS earlier
          WHERE earlier."matchId" = event."matchId"
            AND earlier."status" <> 'PUBLISHED'
            AND (
              (
                event."payload" ? 'ballSeq'
                AND earlier."payload" ? 'ballSeq'
                AND (earlier."payload"->>'ballSeq')::BIGINT
                  < (event."payload"->>'ballSeq')::BIGINT
              )
              OR (
                event."payload" ? 'chatSeq'
                AND earlier."payload" ? 'chatSeq'
                AND (earlier."payload"->>'chatSeq')::BIGINT
                  < (event."payload"->>'chatSeq')::BIGINT
              )
              OR (
                event."payload" ? 'deliverySeq'
                AND earlier."payload" ? 'deliverySeq'
                AND (earlier."payload"->>'deliverySeq')::BIGINT
                  < (event."payload"->>'deliverySeq')::BIGINT
              )
            )
        )
      ORDER BY event."createdAt", event."id"
      FOR UPDATE OF event SKIP LOCKED
      LIMIT 1
    )
    UPDATE "OutboxEvent"
    SET
      "status" = 'PROCESSING',
      "attempts" = "attempts" + 1,
      "lockedAt" = NOW(),
      "lockedBy" = ${workerId},
      "updatedAt" = NOW()
    WHERE "id" = (SELECT "id" FROM candidate)
    RETURNING
      "id", "matchId", "aggregateType", "aggregateId",
      "eventType", "payload", "attempts", "createdAt", "lockedAt", "lockedBy"
  `;
  return rows?.[0] ?? null;
}

export async function markOutboxPublished({
  eventId,
  workerId,
  db = prisma,
}) {
  if (!eventId || !workerId) {
    throw new OutboxRepositoryError(
      "Event and worker identifiers are required.",
      "INVALID_OUTBOX_COMPLETION",
    );
  }
  const rows = await db.$queryRaw`
    UPDATE "OutboxEvent"
    SET
      "status" = 'PUBLISHED',
      "publishedAt" = NOW(),
      "lastError" = NULL,
      "updatedAt" = NOW()
    WHERE "id" = ${eventId}
      AND "status" = 'PROCESSING'
      AND "lockedBy" = ${workerId}
    RETURNING "id", "status", "publishedAt"
  `;
  return rows?.[0] ?? null;
}

export async function scheduleOutboxRetry({
  eventId,
  workerId,
  retryDelayMs,
  errorMessage,
  db = prisma,
}) {
  if (
    !eventId ||
    !workerId ||
    !Number.isSafeInteger(retryDelayMs) ||
    retryDelayMs < 0
  ) {
    throw new OutboxRepositoryError(
      "Event, worker and retry delay are required.",
      "INVALID_OUTBOX_RETRY",
    );
  }
  const rows = await db.$queryRaw`
    UPDATE "OutboxEvent"
    SET
      "status" = 'PENDING',
      "availableAt" = NOW() + (${retryDelayMs} * interval '1 millisecond'),
      "lockedAt" = NULL,
      "lockedBy" = NULL,
      "lastError" = ${errorMessage ?? "Outbox publication failed."},
      "updatedAt" = NOW()
    WHERE "id" = ${eventId}
      AND "status" = 'PROCESSING'
      AND "lockedBy" = ${workerId}
    RETURNING "id", "status", "availableAt", "lastError"
  `;
  return rows?.[0] ?? null;
}

export async function markOutboxFailed({
  eventId,
  workerId,
  errorMessage,
  db = prisma,
}) {
  if (!eventId || !workerId) {
    throw new OutboxRepositoryError(
      "Event and worker identifiers are required.",
      "INVALID_OUTBOX_FAILURE",
    );
  }
  const rows = await db.$queryRaw`
    UPDATE "OutboxEvent"
    SET
      "status" = 'FAILED',
      "lockedAt" = NULL,
      "lockedBy" = NULL,
      "lastError" = ${errorMessage ?? "Outbox publication failed."},
      "updatedAt" = NOW()
    WHERE "id" = ${eventId}
      AND "status" = 'PROCESSING'
      AND "lockedBy" = ${workerId}
    RETURNING "id", "status", "lastError"
  `;
  return rows?.[0] ?? null;
}

import prisma from "../../lib/prisma.js";

const JOB_TYPES = new Set(["GENERATE_COMMENTARY", "ASK_MATCH"]);

export class JobRepositoryError extends Error {
  constructor(message, code = "JOB_REPOSITORY_ERROR", details = {}) {
    super(message);
    this.name = "JobRepositoryError";
    this.code = code;
    this.details = details;
  }
}

function validateEnqueue(input) {
  if (!input?.type || !input?.payload || typeof input.payload !== "object") {
    throw new JobRepositoryError(
      "Job type and payload are required.",
      "INVALID_JOB",
    );
  }
  if (
    input.maxAttempts !== undefined &&
    (!Number.isSafeInteger(input.maxAttempts) || input.maxAttempts <= 0)
  ) {
    throw new JobRepositoryError(
      "maxAttempts must be a positive integer.",
      "INVALID_MAX_ATTEMPTS",
    );
  }
}

export async function enqueueJob({
  type,
  payload,
  dedupeKey = null,
  maxAttempts = 5,
  availableAt = null,
  db = prisma,
}) {
  validateEnqueue({ type, payload, maxAttempts });
  const rows = await db.$queryRaw`
    INSERT INTO "AIJob"
      ("id", "type", "status", "payload", "dedupeKey", "attempts",
       "maxAttempts", "availableAt", "createdAt", "updatedAt")
    VALUES
      (
        md5(random()::text || clock_timestamp()::text),
        CAST(${type} AS "JobType"),
        'PENDING',
        ${JSON.stringify(payload)}::jsonb,
        ${dedupeKey},
        0,
        ${maxAttempts},
        COALESCE(${availableAt}, NOW()),
        NOW(),
        NOW()
      )
    ON CONFLICT ("dedupeKey") DO UPDATE
    SET "dedupeKey" = "AIJob"."dedupeKey"
    RETURNING
      "id", "type", "status", "payload", "dedupeKey", "attempts",
      "maxAttempts", "availableAt", "createdAt"
  `;
  return rows?.[0] ?? null;
}

export async function claimPendingJob({
  workerId,
  claimDurationMs,
  jobTypes,
  db = prisma,
}) {
  if (!workerId) {
    throw new JobRepositoryError(
      "Worker identifier is required.",
      "INVALID_JOB_CLAIM",
    );
  }
  if (
    !Number.isSafeInteger(claimDurationMs) ||
    claimDurationMs <= 0
  ) {
    throw new JobRepositoryError(
      "Claim duration must be a positive integer.",
      "INVALID_CLAIM_DURATION",
    );
  }
  if (
    jobTypes !== undefined &&
    (!Array.isArray(jobTypes) ||
      jobTypes.some((type) => !JOB_TYPES.has(type)))
  ) {
    throw new JobRepositoryError(
      "Job types must contain supported job type names.",
      "INVALID_JOB_TYPES",
    );
  }
  const types = jobTypes ?? [];
  const filterByType = jobTypes !== undefined;

  const rows = await db.$queryRaw`
    WITH exhausted AS (
      UPDATE "AIJob"
      SET
        "status" = 'FAILED',
        "lockedAt" = NULL,
        "lockedBy" = NULL,
        "lastError" = COALESCE("lastError", 'Claim expired after maximum attempts.'),
        "updatedAt" = NOW()
      WHERE "attempts" >= "maxAttempts"
        AND (${filterByType} = FALSE OR "type" = ANY(${types}::"JobType"[]))
        AND (
          ("status" = 'PENDING' AND "availableAt" <= NOW())
          OR (
            "status" = 'PROCESSING'
            AND "lockedAt" + (${claimDurationMs} * interval '1 millisecond') <= NOW()
          )
        )
      RETURNING "id", "type", "payload"
    ),
    exhausted_commentary AS (
      UPDATE "Commentary"
      SET
        "status" = 'FAILED',
        "content" = NULL,
        "model" = NULL,
        "errorMessage" = 'Commentary job exhausted after maximum attempts.',
        "updatedAt" = NOW()
      FROM exhausted
      WHERE exhausted."type" = 'GENERATE_COMMENTARY'
        AND "Commentary"."deliveryId" = exhausted."payload"->>'deliveryId'
        AND "Commentary"."status" <> 'GENERATED'
      RETURNING "Commentary"."deliveryId"
    ),
    candidate AS (
      SELECT "id"
      FROM "AIJob"
      WHERE
        (${filterByType} = FALSE OR "type" = ANY(${types}::"JobType"[]))
        AND (
          (
            "status" = 'PENDING'
            AND "availableAt" <= NOW()
            AND "attempts" < "maxAttempts"
          )
          OR (
            "status" = 'PROCESSING'
            AND "lockedAt" + (${claimDurationMs} * interval '1 millisecond') <= NOW()
            AND "attempts" < "maxAttempts"
          )
        )
      ORDER BY "availableAt", "createdAt", "id"
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    UPDATE "AIJob"
    SET
      "status" = 'PROCESSING',
      "attempts" = "attempts" + 1,
      "lockedAt" = NOW(),
      "lockedBy" = ${workerId},
      "updatedAt" = NOW()
    WHERE "id" = (SELECT "id" FROM candidate)
      AND "status" IN ('PENDING', 'PROCESSING')
    RETURNING
      "id", "type", "status", "payload", "dedupeKey",
      "attempts", "maxAttempts", "availableAt", "lockedAt", "lockedBy"
  `;
  return rows?.[0] ?? null;
}

export async function renewJobClaim({
  jobId,
  workerId,
  db = prisma,
}) {
  if (!jobId || !workerId) {
    throw new JobRepositoryError(
      "Job and worker identifiers are required.",
      "INVALID_JOB_HEARTBEAT",
    );
  }
  const rows = await db.$queryRaw`
    UPDATE "AIJob"
    SET "lockedAt" = NOW(), "updatedAt" = NOW()
    WHERE "id" = ${jobId}
      AND "status" = 'PROCESSING'
      AND "lockedBy" = ${workerId}
    RETURNING "id", "lockedAt", "lockedBy"
  `;
  return rows?.[0] ?? null;
}

export async function completeJob({
  jobId,
  workerId,
  result,
  db = prisma,
}) {
  if (!jobId || !workerId) {
    throw new JobRepositoryError(
      "Job and worker identifiers are required.",
      "INVALID_JOB_COMPLETION",
    );
  }
  const rows = await db.$queryRaw`
    UPDATE "AIJob"
    SET
      "status" = 'COMPLETED',
      "result" = ${JSON.stringify(result)}::jsonb,
      "lockedAt" = NULL,
      "lockedBy" = NULL,
      "lastError" = NULL,
      "completedAt" = NOW(),
      "updatedAt" = NOW()
    WHERE "id" = ${jobId}
      AND "status" = 'PROCESSING'
      AND "lockedBy" = ${workerId}
    RETURNING "id", "status", "result", "completedAt"
  `;
  return rows?.[0] ?? null;
}

export async function retryJob({
  jobId,
  workerId,
  retryDelayMs,
  errorMessage,
  db = prisma,
}) {
  if (
    !jobId ||
    !workerId ||
    !Number.isSafeInteger(retryDelayMs) ||
    retryDelayMs < 0
  ) {
    throw new JobRepositoryError(
      "Job, worker and retry delay are required.",
      "INVALID_JOB_RETRY",
    );
  }
  const rows = await db.$queryRaw`
    UPDATE "AIJob"
    SET
      "status" = 'PENDING',
      "availableAt" = NOW() + (${retryDelayMs} * interval '1 millisecond'),
      "lockedAt" = NULL,
      "lockedBy" = NULL,
      "lastError" = ${errorMessage ?? "Job execution failed."},
      "updatedAt" = NOW()
    WHERE "id" = ${jobId}
      AND "status" = 'PROCESSING'
      AND "lockedBy" = ${workerId}
    RETURNING "id", "status", "availableAt", "lastError"
  `;
  return rows?.[0] ?? null;
}

export async function failJob({
  jobId,
  workerId,
  errorMessage,
  db = prisma,
}) {
  if (!jobId || !workerId) {
    throw new JobRepositoryError(
      "Job and worker identifiers are required.",
      "INVALID_JOB_FAILURE",
    );
  }
  const rows = await db.$queryRaw`
    UPDATE "AIJob"
    SET
      "status" = 'FAILED',
      "lockedAt" = NULL,
      "lockedBy" = NULL,
      "lastError" = ${errorMessage ?? "Job execution failed."},
      "updatedAt" = NOW()
    WHERE "id" = ${jobId}
      AND "status" = 'PROCESSING'
      AND "lockedBy" = ${workerId}
    RETURNING "id", "status", "lastError"
  `;
  return rows?.[0] ?? null;
}

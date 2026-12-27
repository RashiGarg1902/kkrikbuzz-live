import { randomUUID } from "node:crypto";
import {
  claimPendingJob,
  completeJob,
  failJob,
  renewJobClaim,
  retryJob,
} from "./job.repository.js";
import { recordAIJobMetric } from "../ai/index.js";

export class JobWorkerError extends Error {
  constructor(message, code = "JOB_WORKER_ERROR", details = {}) {
    super(message);
    this.name = "JobWorkerError";
    this.code = code;
    this.details = details;
  }
}

const PERMANENT_CODES = new Set([
  "INVALID_JOB",
  "INVALID_PAYLOAD",
  "UNSUPPORTED_JOB_TYPE",
  "PERMANENT_FAILURE",
  "INVALID_RESPONSE",
  "AI_NOT_CONFIGURED",
  "PROVIDER_CONFIGURATION",
  "PROVIDER_PERMANENT_ERROR",
]);

export function classifyJobError(error) {
  if (PERMANENT_CODES.has(error?.code)) return "PERMANENT";
  return "TRANSIENT";
}

export function calculateJobRetryDelay({
  attempts,
  baseDelayMs,
  maxDelayMs,
  rng = Math.random,
}) {
  if (
    !Number.isSafeInteger(attempts) ||
    attempts < 1 ||
    !Number.isSafeInteger(baseDelayMs) ||
    baseDelayMs < 0 ||
    !Number.isSafeInteger(maxDelayMs) ||
    maxDelayMs < baseDelayMs
  ) {
    throw new JobWorkerError(
      "Invalid retry delay configuration.",
      "INVALID_RETRY_CONFIG",
    );
  }
  const capped = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempts - 1));
  return Math.min(maxDelayMs, capped + Math.floor(rng() * capped));
}

function validatePayload(type, payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new JobWorkerError(
      "Job payload must be an object.",
      "INVALID_PAYLOAD",
      { jobType: type },
    );
  }
  if (type === "GENERATE_COMMENTARY") {
    for (const field of ["matchId", "cycleId", "inningsId", "deliveryId"]) {
      if (typeof payload[field] !== "string" || !payload[field].trim()) {
        throw new JobWorkerError(
          `Commentary payload requires ${field}.`,
          "INVALID_PAYLOAD",
          { jobType: type, field },
        );
      }
    }
  }
  if (type === "ASK_MATCH") {
    for (const field of ["matchId", "question"]) {
      if (typeof payload[field] !== "string" || !payload[field].trim()) {
        throw new JobWorkerError(
          `Ask-match payload requires ${field}.`,
          "INVALID_PAYLOAD",
          { jobType: type, field },
        );
      }
    }
  }
}

export function createJobWorker({
  db,
  handlers,
  logger = console,
  workerId = randomUUID(),
  claimDurationMs = 30000,
  heartbeatIntervalMs = 10000,
  baseDelayMs = 1000,
  maxDelayMs = 60000,
  rng = Math.random,
  claimJob = claimPendingJob,
  heartbeatJob = renewJobClaim,
  complete = completeJob,
  retry = retryJob,
  fail = failJob,
  onTerminalFailure = null,
}) {
  if (!handlers || typeof handlers !== "object") {
    throw new JobWorkerError(
      "Job handlers are required.",
      "INVALID_HANDLERS",
    );
  }

  const log = (level, message, details) => {
    logger?.[level]?.(message, details);
  };

  async function executeOne() {
    const job = await claimJob({
      workerId,
      claimDurationMs,
      jobTypes: Object.keys(handlers),
      db,
    });
    if (!job) return { executed: false, job: null };

    const correlation = {
      jobId: job.id,
      jobType: job.type,
      attempt: job.attempts,
      workerId,
      dedupeKey: job.dedupeKey,
    };
    let heartbeatTimer = null;
    try {
      validatePayload(job.type, job.payload);
      const handler = handlers[job.type];
      if (typeof handler !== "function") {
        throw new JobWorkerError(
          `Unsupported job type: ${job.type}`,
          "UNSUPPORTED_JOB_TYPE",
          { jobType: job.type },
        );
      }

      heartbeatTimer = setInterval(async () => {
        try {
          await heartbeatJob({ jobId: job.id, workerId, db });
        } catch (error) {
          log("error", "Job claim heartbeat failed.", {
            ...correlation,
            errorCode: error?.code,
            errorMessage: error?.message,
          });
        }
      }, heartbeatIntervalMs);

      const result = await handler(job.payload, {
        job,
        workerId,
        correlation,
      });
      const completed = await complete({
        jobId: job.id,
        workerId,
        result,
        db,
      });
      if (!completed) {
        throw new JobWorkerError(
          "Job ownership changed before completion.",
          "JOB_CLAIM_LOST",
          correlation,
        );
      }
      recordAIJobMetric("succeeded");
      log("info", "Background job completed.", correlation);
      return { executed: true, completed: true, job, result };
    } catch (error) {
      const terminal =
        classifyJobError(error) === "PERMANENT" ||
        job.attempts >= job.maxAttempts;
      const errorMessage =
        error instanceof Error ? error.message : "Job execution failed.";

      if (terminal) {
        recordAIJobMetric("terminalFailed");
        if (typeof onTerminalFailure === "function") {
          try {
            await onTerminalFailure({
              job,
              error,
              errorMessage,
              correlation,
            });
          } catch (terminalError) {
            log("error", "Terminal failure handler failed.", {
              ...correlation,
              errorCode: terminalError?.code,
              errorMessage: terminalError?.message,
            });
          }
        }
        await fail({
          jobId: job.id,
          workerId,
          errorMessage,
          db,
        });
        log("error", "Background job moved to terminal failure.", {
          ...correlation,
          errorCode: error?.code,
          errorMessage,
        });
        return { executed: true, failed: true, job, error };
      }

      const retryDelayMs = calculateJobRetryDelay({
        attempts: job.attempts,
        baseDelayMs,
        maxDelayMs,
        rng,
      });
      await retry({
        jobId: job.id,
        workerId,
        retryDelayMs,
        errorMessage,
        db,
      });
      recordAIJobMetric("retried");
      log("warn", "Background job scheduled for retry.", {
        ...correlation,
        retryDelayMs,
        errorCode: error?.code,
        errorMessage,
      });
      return { executed: true, retried: true, job, error };
    } finally {
      if (heartbeatTimer) clearInterval(heartbeatTimer);
    }
  }

  return {
    executeOne,
    workerId,
  };
}

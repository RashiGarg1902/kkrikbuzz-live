import { randomUUID } from "node:crypto";
import prisma from "../../lib/prisma.js";
import { openAIAdapter } from "../ai/openai.adapter.js";
import { createJobWorker } from "./job-worker.js";
import { getDeliveryById } from "../match/repositories/delivery.repository.js";
import { persistAcceptedCommentary } from "../match/services/commentary.service.js";

export function createCommentaryJobHandler({
  db = prisma,
  adapter = openAIAdapter,
} = {}) {
  return async function generateCommentary(payload) {
    const delivery = await getDeliveryById(payload.deliveryId, db);
    if (!delivery) {
      const error = new Error("The delivery fact snapshot is unavailable.");
      error.code = "PERMANENT_FAILURE";
      throw error;
    }

    const dismissed = delivery.dismissals?.[0] ?? null;
    const result = await adapter.generateCommentary({
      deliveryId: delivery.id,
      seq: delivery.seq,
      overNumber: delivery.overNumber,
      attemptNumber: delivery.attemptNumber,
      batterRuns: delivery.batterRuns,
      totalRuns: delivery.totalRuns,
      isLegal: delivery.isLegal,
      extras: (delivery.extras ?? []).map(({ type, runs }) => ({ type, runs })),
      dismissal: dismissed
        ? {
            dismissedPlayerId: dismissed.dismissedPlayerId,
            type: dismissed.type,
            primaryFielderId: dismissed.primaryFielderId,
            assistingFielderId: dismissed.assistingFielderId,
            isBowlerCredited: dismissed.isBowlerCredited,
          }
        : null,
    });

    await persistAcceptedCommentary({
      deliveryId: delivery.id,
      content: result.text,
      status: "GENERATED",
      model: result.model,
    }, db);
    return {
      commentaryStatus: "GENERATED",
      deliveryId: delivery.id,
      model: result.model,
    };
  };
}

export function startCommentaryJobWorker({
  db = prisma,
  adapter = openAIAdapter,
  logger = console,
  intervalMs = 250,
  claimDurationMs = 30000,
  heartbeatIntervalMs = 10000,
  baseDelayMs = 1000,
  maxDelayMs = 60000,
  workerId = randomUUID(),
} = {}) {
  const worker = createJobWorker({
    db,
    handlers: {
      GENERATE_COMMENTARY: createCommentaryJobHandler({ db, adapter }),
    },
    logger,
    workerId,
    claimDurationMs,
    heartbeatIntervalMs,
    baseDelayMs,
    maxDelayMs,
    onTerminalFailure: async ({ job, error }) => {
      const deliveryId = job?.payload?.deliveryId;
      if (!deliveryId) return;
      await persistAcceptedCommentary({
        deliveryId,
        status: "FAILED",
        model: null,
        errorMessage: String(error?.reason ?? error?.code ?? "AI commentary generation failed").slice(0, 500),
      }, db);
    },
  });

  let stopped = false;
  let inFlight = null;
  const poll = async () => {
    if (stopped || inFlight) return;
    inFlight = (async () => {
      try {
        await worker.executeOne();
      } catch (error) {
        logger?.error?.("Commentary job worker poll failed.", {
          code: error?.code,
          errorMessage: error?.message,
        });
      }
    })();
    await inFlight;
    inFlight = null;
  };
  const timer = setInterval(poll, intervalMs);
  timer.unref?.();
  poll();

  return {
    worker,
    stop: async () => {
      stopped = true;
      if (timer) clearInterval(timer);
      if (inFlight) await inFlight;
    },
  };
}

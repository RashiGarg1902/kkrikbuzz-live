import prisma from "../../../lib/prisma.js";
import { randomUUID } from "node:crypto";
import { applyDelivery, getDismissalDetails } from "../../cricket/index.js";
import {
  DeliveryRepositoryError,
  allocateNextBallSequence,
  createDelivery,
} from "../repositories/delivery.repository.js";
import { applyStatisticsDeltas } from "../../statistics/services/statistics.service.js";
import { evaluateOverPredictions } from "./prediction.service.js";
import { enqueueJob } from "../../jobs/index.js";
import { recordAIJobMetric } from "../../ai/index.js";
import { config } from "../../../config/index.js";

export function commentaryJobDedupeKey(deliveryId) {
  if (typeof deliveryId !== "string" || !deliveryId.trim()) {
    throw new DeliveryRepositoryError(
      "A delivery reference is required.",
      "INVALID_DELIVERY_REFERENCE",
    );
  }
  return `commentary:${deliveryId}`;
}

export async function persistAcceptedDelivery({ matchId, cycleId, inningsId, inningsState, command }, db = prisma) {
  if (!matchId || !cycleId || !inningsId) {
    throw new DeliveryRepositoryError("Match, cycle and innings references are required.", "INVALID_DELIVERY_REFERENCE");
  }
  if (!inningsState || typeof inningsState !== "object") {
    throw new DeliveryRepositoryError("Authoritative innings state is required.", "INVALID_INNINGS_STATE");
  }

  return db.$transaction(async (tx) => {
    if (typeof tx.$queryRaw === "function") {
      await tx.$queryRaw`
        SELECT "id"
        FROM "Innings"
        WHERE "id" = ${inningsId}
        FOR UPDATE
      `;
    }
    const [match, cycle, innings] = await Promise.all([
      tx.match.findUnique({ where: { id: matchId } }),
      tx.matchCycle.findUnique({ where: { id: cycleId } }),
      tx.innings.findUnique({ where: { id: inningsId } }),
    ]);

    if (!match) throw new DeliveryRepositoryError("Match not found.", "MATCH_NOT_FOUND");
    if (!cycle || cycle.matchId !== matchId) throw new DeliveryRepositoryError("Cycle does not belong to match.", "INVALID_DELIVERY_REFERENCE");
    if (!innings || innings.cycleId !== cycleId) throw new DeliveryRepositoryError("Innings does not belong to cycle.", "INVALID_DELIVERY_REFERENCE");
    if (cycle.status === "COMPLETED" || cycle.status === "ABANDONED") {
      throw new DeliveryRepositoryError("Deliveries cannot be processed against a terminal cycle.", "CYCLE_NOT_ACTIVE");
    }
    if (innings.status === "COMPLETED" || innings.status === "ABANDONED") {
      throw new DeliveryRepositoryError("Deliveries cannot be processed after innings completion.", "INNINGS_NOT_ACTIVE");
    }

    const persistedState = {
      ...inningsState,
      id: innings.id,
      inningsNumber: innings.inningsNumber,
      battingTeamId: innings.battingTeamId,
      bowlingTeamId: innings.bowlingTeamId,
      status: innings.status,
      runs: innings.runs,
      wickets: innings.wickets,
      legalBalls: innings.legalBalls,
      target: innings.target,
      currentStrikerId: innings.currentStrikerId,
      currentNonStrikerId: innings.currentNonStrikerId,
      currentBowlerId: innings.currentBowlerId,
      freeHitPending: innings.freeHitPending,
      version: innings.version,
    };

    const engineResult = applyDelivery(persistedState, command);
    if (!engineResult.accepted) {
      throw new DeliveryRepositoryError("Cricket engine rejected the delivery.", "DELIVERY_REJECTED");
    }

    const seq = await allocateNextBallSequence(tx, matchId);

    const dismissal = engineResult.delivery.dismissal
      ? {
          ...engineResult.delivery.dismissal,
          ...getDismissalDetails(engineResult.delivery.dismissal),
        }
      : null;

    const deliveryData = {
      matchId,
      cycleId,
      inningsId,
      seq,
      eventId: null,
      overNumber: engineResult.delivery.overNumber,
      attemptNumber: engineResult.delivery.attemptNumber,
      strikerId: engineResult.delivery.strikerId,
      nonStrikerId: engineResult.delivery.nonStrikerId,
      bowlerId: engineResult.delivery.bowlerId,
      batterRuns: engineResult.delivery.batterRuns,
      extras: engineResult.delivery.extras,
      totalRuns: engineResult.delivery.totalRuns,
      isLegal: engineResult.delivery.isLegal,
      isFreeHit: engineResult.delivery.isFreeHit,
      dismissal,
      incident: engineResult.delivery.incident,
    };

    const delivery = await createDelivery(tx, deliveryData);

    const updated = await tx.innings.updateMany({
      where: { id: inningsId, version: innings.version },
      data: {
        runs: engineResult.innings.runs,
        wickets: engineResult.innings.wickets,
        legalBalls: engineResult.innings.legalBalls,
        status: engineResult.innings.status,
        currentStrikerId: engineResult.innings.currentStrikerId,
        currentNonStrikerId: engineResult.innings.currentNonStrikerId,
        currentBowlerId: engineResult.innings.currentBowlerId,
        freeHitPending: engineResult.innings.freeHitPending,
        version: { increment: 1 },
        startedAt: innings.startedAt ?? new Date(),
        completedAt: engineResult.innings.status === "COMPLETED" ? new Date() : null,
      },
    });

    if (updated.count !== 1) {
      throw new DeliveryRepositoryError("Innings changed concurrently.", "CONCURRENT_INNINGS_UPDATE");
    }

    await applyStatisticsDeltas(tx, inningsId, engineResult.innings);

    if (
      engineResult.overTransition?.completed ||
      engineResult.inningsTransition?.completed
    ) {
      await evaluateOverPredictions({
        cycleId,
        inningsId,
        overNumber: engineResult.delivery.overNumber,
        inningsStatus: engineResult.innings.status,
        db: tx,
      });
    }

    const eventId = randomUUID();
    const committedAt =
      delivery.createdAt instanceof Date
        ? delivery.createdAt.toISOString()
        : new Date().toISOString();
    await tx.outboxEvent.create({
      data: {
        id: eventId,
        matchId,
        aggregateType: "Delivery",
        aggregateId: delivery.id,
        eventType: "DeliveryAccepted",
        payload: {
          eventId,
          eventVersion: 1,
          committedAt,
          deliveryId: delivery.id,
          publicMatchId: match.publicId,
          ballSeq: seq,
          cycleId,
          inningsId,
          seq,
          delivery: {
            overNumber: engineResult.delivery.overNumber,
            attemptNumber: engineResult.delivery.attemptNumber,
            strikerId: engineResult.delivery.strikerId,
            nonStrikerId: engineResult.delivery.nonStrikerId,
            bowlerId: engineResult.delivery.bowlerId,
            striker: delivery.striker,
            bowler: delivery.bowler,
            batterRuns: engineResult.delivery.batterRuns,
            extras: engineResult.delivery.extras,
            totalRuns: engineResult.delivery.totalRuns,
            isLegal: engineResult.delivery.isLegal,
            isFreeHit: engineResult.delivery.isFreeHit,
            dismissal,
            incident: engineResult.delivery.incident,
          },
          score: {
            runs: engineResult.innings.runs,
            wickets: engineResult.innings.wickets,
            legalBalls: engineResult.innings.legalBalls,
            target: engineResult.innings.target,
            status: engineResult.innings.status,
            strikerId: engineResult.innings.currentStrikerId,
            nonStrikerId: engineResult.innings.currentNonStrikerId,
            bowlerId: engineResult.innings.currentBowlerId,
          },
        },
      },
    });
    if (engineResult.inningsTransition.completed) {
      const transitionEventId = randomUUID();
      await tx.outboxEvent.create({
        data: {
          id: transitionEventId,
          matchId,
          aggregateType: "Innings",
          aggregateId: inningsId,
          eventType: "InningsCompleted",
          payload: {
            eventId: transitionEventId,
            eventVersion: 1,
            matchId,
            cycleId,
            inningsId,
            inningsNumber: engineResult.innings.inningsNumber,
            status: engineResult.innings.status,
            reason: engineResult.inningsTransition.reason,
            nextInningsTarget:
              engineResult.inningsTransition.nextInningsTarget,
          },
        },
      });
    }

    await enqueueJob({
      type: "GENERATE_COMMENTARY",
      payload: {
        matchId,
        cycleId,
        inningsId,
        deliveryId: delivery.id,
        deliverySeq: seq,
      },
      dedupeKey: commentaryJobDedupeKey(delivery.id),
      maxAttempts: config.ai.maxRetries + 1,
      db: tx,
    });
    recordAIJobMetric("queued");

    if (tx.commentary?.upsert) {
      await tx.commentary.upsert({
        where: { deliveryId: delivery.id },
        create: {
          deliveryId: delivery.id,
          content: null,
          status: "PENDING",
          model: null,
          errorMessage: null,
        },
        update: {},
      });
    }

    const committedInnings = {
      ...engineResult.innings,
      version: innings.version + 1,
    };
    return {
      delivery,
      engineResult: { ...engineResult, innings: committedInnings },
      committedInnings,
      batterChanges: engineResult.batterChanges,
      bowlerChanges: engineResult.bowlerChanges,
      version: committedInnings.version,
      seq,
    };
  });
}

export { DeliveryRepositoryError };

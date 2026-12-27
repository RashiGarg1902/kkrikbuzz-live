import prisma from "../../../lib/prisma.js";
import { getMatchByPublicId } from "../repositories/match.repository.js";
import { getDeliveriesAfterSequence, getDeliveriesBeforeSequence } from "../repositories/delivery.repository.js";

export class DeliveryHistoryError extends Error {
  constructor(message, code = "DELIVERY_HISTORY_ERROR", status = 500) {
    super(message);
    this.name = "DeliveryHistoryError";
    this.code = code;
    this.status = status;
  }
}

export function mapDeliveryHistory(delivery) {
  const dismissal = delivery.dismissals?.[0] ?? null;
  return {
    id: delivery.id,
    seq: delivery.seq,
    cycleId: delivery.cycleId,
    inningsId: delivery.inningsId,
    inningsNumber: delivery.innings?.inningsNumber ?? null,
    overNumber: delivery.overNumber,
    attemptNumber: delivery.attemptNumber,
    strikerId: delivery.strikerId,
    nonStrikerId: delivery.nonStrikerId,
    bowlerId: delivery.bowlerId,
    striker: delivery.striker ?? null,
    nonStriker: delivery.nonStriker ?? null,
    bowler: delivery.bowler ?? null,
    batterRuns: delivery.batterRuns,
    totalRuns: delivery.totalRuns,
    isLegal: delivery.isLegal,
    isFreeHit: delivery.isFreeHit,
    commentary: delivery.commentary ?? null,
    extras: (delivery.extras ?? []).map((extra) => ({
      type: extra.type,
      runs: extra.runs,
    })),
    dismissal: dismissal
      ? {
          dismissedPlayerId: dismissal.dismissedPlayerId,
          type: dismissal.type,
          primaryFielderId: dismissal.primaryFielderId,
          assistingFielderId: dismissal.assistingFielderId,
          isBowlerCredited: dismissal.isBowlerCredited,
          incidentContext: dismissal.incidentContext,
        }
      : null,
  };
}

export async function getDeliveryHistory(
  publicId,
  { afterSeq = 0, beforeSeq, limit = 20 },
  db = prisma,
) {
  const match = await getMatchByPublicId(publicId, db);
  if (!match) {
    throw new DeliveryHistoryError(
      "Unknown public match ID.",
      "MATCH_NOT_FOUND",
      404,
    );
  }

  const deliveries = beforeSeq === undefined
    ? await getDeliveriesAfterSequence(match.id, afterSeq, limit, db)
    : (await getDeliveriesBeforeSequence(match.id, beforeSeq, limit, db)).reverse();
  return {
    matchId: match.id,
    publicId: match.publicId,
    deliveries: deliveries.map(mapDeliveryHistory),
  };
}

import prisma from "../../../lib/prisma.js";

export class DeliveryRepositoryError extends Error {
  constructor(message, code = "DELIVERY_REPOSITORY_ERROR", cause) {
    super(message);
    this.name = "DeliveryRepositoryError";
    this.code = code;
    this.cause = cause;
  }
}

export async function allocateNextBallSequence(tx, matchId) {
  const rows = await tx.$queryRaw`
    UPDATE "Match"
    SET "nextBallSeq" = "nextBallSeq" + 1
    WHERE "id" = ${matchId}
    RETURNING "nextBallSeq" - 1 AS seq
  `;
  if (!rows?.length)
    throw new DeliveryRepositoryError("Match not found.", "MATCH_NOT_FOUND");
  return Number(rows[0].seq);
}

export async function createDelivery(tx, deliveryData) {
  try {
    const delivery = await tx.delivery.create({
      data: {
        matchId: deliveryData.matchId,
        cycleId: deliveryData.cycleId,
        inningsId: deliveryData.inningsId,
        seq: deliveryData.seq,
        overNumber: deliveryData.overNumber,
        attemptNumber: deliveryData.attemptNumber,
        strikerId: deliveryData.strikerId,
        nonStrikerId: deliveryData.nonStrikerId,
        bowlerId: deliveryData.bowlerId,
        batterRuns: deliveryData.batterRuns,
        totalRuns: deliveryData.totalRuns,
        isLegal: deliveryData.isLegal,
        isFreeHit: deliveryData.isFreeHit ?? false,
      },
      include: {
        extras: true,
        dismissals: true,
        striker: { select: { id: true, name: true } },
        bowler: { select: { id: true, name: true } },
      },
    });

    if (deliveryData.extras?.length) {
      await tx.deliveryExtra.createMany({
        data: deliveryData.extras
          .filter((extra) => extra.type !== "NONE" && extra.runs > 0)
          .map((extra) => ({
            deliveryId: delivery.id,
            type: extra.type,
            runs: extra.runs,
          })),
      });
    }

    if (deliveryData.dismissal) {
      await tx.dismissal.create({
        data: {
          deliveryId: delivery.id,
          dismissedPlayerId: deliveryData.dismissal.dismissedPlayerId,
          type: deliveryData.dismissal.type,
          primaryFielderId: deliveryData.dismissal.primaryFielderId ?? null,
          assistingFielderId: deliveryData.dismissal.assistingFielderId ?? null,
          isBowlerCredited: deliveryData.dismissal.isBowlerCredited ?? false,
          incidentContext: deliveryData.incident ?? undefined,
        },
      });
    }

    return delivery;
  } catch (error) {
    if (error?.code === "P2002") {
      throw new DeliveryRepositoryError(
        "Duplicate delivery sequence or attempt.",
        "DELIVERY_CONFLICT",
        error,
      );
    }
    if (error?.code === "P2003") {
      throw new DeliveryRepositoryError(
        "Delivery references invalid match data.",
        "INVALID_DELIVERY_REFERENCE",
        error,
      );
    }
    throw error;
  }
}

export function getDeliveryById(deliveryId, db = prisma) {
  return db.delivery.findUnique({
    where: { id: deliveryId },
    include: {
      extras: true,
      dismissals: true,
      match: true,
      cycle: true,
      innings: true,
    },
  });
}

export function getDeliveryBySequence(matchId, seq, db = prisma) {
  return db.delivery.findUnique({
    where: { matchId_seq: { matchId, seq } },
    include: { extras: true, dismissals: true, cycle: true, innings: true },
  });
}

export function getDeliveriesByInnings(inningsId, db = prisma) {
  return db.delivery.findMany({
    where: { inningsId },
    orderBy: [{ overNumber: "asc" }, { attemptNumber: "asc" }],
    include: { extras: true, dismissals: true },
  });
}

export function getDeliveriesAfterSequence(
  matchId,
  afterSeq,
  limit = 20,
  db = prisma,
) {
  return db.delivery.findMany({
    where: { matchId, seq: { gt: afterSeq } },
    orderBy: { seq: "asc" },
    take: limit,
    include: {
      extras: true,
      dismissals: true,
      cycle: true,
      innings: true,
      striker: { select: { id: true, name: true } },
      nonStriker: { select: { id: true, name: true } },
      bowler: { select: { id: true, name: true } },
      commentary: { select: { content: true, status: true, model: true } },
    },
  });
}

export function getDeliveriesBeforeSequence(matchId, beforeSeq, limit = 20, db = prisma) {
  return db.delivery.findMany({
    where: {
      matchId,
      ...(beforeSeq <= 2147483647 ? { seq: { lt: beforeSeq } } : {}),
    },
    orderBy: { seq: "desc" },
    take: limit,
    include: {
      extras: true, dismissals: true, cycle: true, innings: true,
      striker: { select: { id: true, name: true } },
      nonStriker: { select: { id: true, name: true } },
      bowler: { select: { id: true, name: true } },
      commentary: { select: { content: true, status: true } },
    },
  });
}

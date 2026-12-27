import prisma from "../../../lib/prisma.js";
import { getMatchByPublicId } from "../repositories/match.repository.js";

export class DeliveryReplayError extends Error {
  constructor(message, code = "DELIVERY_REPLAY_ERROR", cause) {
    super(message);
    this.name = "DeliveryReplayError";
    this.code = code;
    this.cause = cause;
  }
}

export async function getDeliveryReplay(
  publicId,
  { afterSeq = 0, throughSeq = afterSeq },
  db = prisma,
) {
  if (
    !Number.isSafeInteger(afterSeq) ||
    afterSeq < 0 ||
    !Number.isSafeInteger(throughSeq) ||
    throughSeq < afterSeq
  ) {
    throw new DeliveryReplayError(
      "Replay sequence range is invalid.",
      "INVALID_REPLAY_RANGE",
    );
  }

  const match = await getMatchByPublicId(publicId, db);
  if (!match) {
    throw new DeliveryReplayError(
      "Unknown public match ID.",
      "MATCH_NOT_FOUND",
    );
  }

  const rows = await db.$queryRaw`
    SELECT "payload"
    FROM "OutboxEvent"
    WHERE
      "matchId" = ${match.id}
      AND "eventType" = 'DeliveryAccepted'
      AND ("payload"->>'ballSeq')::BIGINT > ${afterSeq}
      AND ("payload"->>'ballSeq')::BIGINT <= ${throughSeq}
    ORDER BY ("payload"->>'ballSeq')::BIGINT ASC
  `;
  const oldestRows = await db.$queryRaw`
    SELECT MIN(("payload"->>'ballSeq')::BIGINT) AS "oldestBallSeq"
    FROM "OutboxEvent"
    WHERE
      "matchId" = ${match.id}
      AND "eventType" = 'DeliveryAccepted'
  `;

  return {
    events: (rows ?? []).map((row) => ({
      eventType: "DeliveryAccepted",
      payload: row.payload,
    })),
    oldestBallSeq:
      oldestRows?.[0]?.oldestBallSeq === null
        ? null
        : Number(oldestRows?.[0]?.oldestBallSeq ?? 0),
  };
}

import prisma from "../../../lib/prisma.js";
import { getMatchByPublicId } from "../repositories/match.repository.js";

export async function getCommentaryReplay(
  publicId,
  { throughSeq = 2_147_483_647 },
  db = prisma,
) {
  const match = await getMatchByPublicId(publicId, db);
  if (!match) return null;

  // Commentary uses delivery references, not a contiguous stream cursor.
  const rows = await db.commentary.findMany({
    where: {
      status: "GENERATED",
      delivery: {
        matchId: match.id,
        seq: { lte: throughSeq },
      },
    },
    orderBy: { delivery: { seq: "asc" } },
    include: { delivery: true },
  });

  return {
    events: rows.map((commentary) => ({
      eventType: "CommentaryAccepted",
      payload: {
        eventId: commentary.id,
        eventVersion: 1,
        publicMatchId: match.publicId,
        commentaryId: commentary.id,
        deliveryId: commentary.deliveryId,
        deliverySeq: commentary.delivery.seq,
        content: commentary.content,
      },
    })),
  };
}

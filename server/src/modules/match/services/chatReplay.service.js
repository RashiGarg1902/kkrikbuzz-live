import prisma from "../../../lib/prisma.js";
import { getMatchByPublicId } from "../repositories/match.repository.js";

export async function getChatReplay(
  publicId,
  { afterSeq = 0, throughSeq = afterSeq },
  db = prisma,
) {
  const match = await getMatchByPublicId(publicId, db);
  if (!match) return null;

  const rows = await db.chatMessage.findMany({
    where: {
      matchId: match.id,
      messageSeq: { gt: afterSeq, lte: throughSeq },
      status: "APPROVED",
    },
    orderBy: { messageSeq: "asc" },
    include: { user: { select: { id: true, name: true } } },
  });

  return {
    events: rows.map((message) => ({
      eventType: "ChatMessageAccepted",
      payload: {
        eventId: message.id,
        eventVersion: 1,
        publicMatchId: match.publicId,
        chatMessageId: message.id,
        chatSeq: message.messageSeq,
        message: {
          userId: message.userId,
          name: message.user?.name ?? null,
          content: message.content,
          text: message.content,
          createdAt:
            message.createdAt?.toISOString?.() ??
            message.createdAt ??
            null,
        },
      },
    })),
  };
}

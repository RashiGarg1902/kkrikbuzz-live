import prisma from "../../../lib/prisma.js";
import {
  MatchRepositoryError,
  createOrGetMatch,
  getMatchById,
  getMatchByPublicId,
  allocateNextBallSequence,
  allocateNextChatSequence,
} from "../repositories/match.repository.js";

export async function createDemoMatch(db = prisma) {
  return createOrGetMatch(
    { publicId: "demo", nextBallSeq: 1, nextChatSeq: 1 },
    db,
  );
}

export async function getMatchByPublicIdOrThrow(publicId, db = prisma) {
  const match = await getMatchByPublicId(publicId, db);
  if (!match) {
    throw new MatchRepositoryError("Unknown public match ID.", "MATCH_NOT_FOUND");
  }
  return match;
}

export async function getMatchSubscriptionCursors(publicId, db = prisma) {
  const match = await getMatchByPublicIdOrThrow(publicId, db);
  let currentCommentarySeq = null;
  if (db.commentary?.findFirst) {
    const latest = await db.commentary.findFirst({
      where: {
        status: "GENERATED",
        delivery: { matchId: match.id },
      },
      orderBy: { delivery: { seq: "desc" } },
      select: { delivery: { select: { seq: true } } },
    });
    currentCommentarySeq = Number(latest?.delivery?.seq ?? 0);
  }
  const cursors = {
    matchId: match.publicId,
    currentBallSeq: Math.max(0, Number(match.nextBallSeq) - 1),
    currentChatSeq: Math.max(0, Number(match.nextChatSeq) - 1),
  };
  if (currentCommentarySeq !== null) {
    cursors.currentCommentarySeq = currentCommentarySeq;
  }
  return cursors;
}

export {
  MatchRepositoryError,
  getMatchById,
  getMatchByPublicId,
  allocateNextBallSequence,
  allocateNextChatSequence,
};

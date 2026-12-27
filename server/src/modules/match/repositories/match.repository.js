import prisma from "../../../lib/prisma.js";

export class MatchRepositoryError extends Error {
  constructor(message, code = "MATCH_REPOSITORY_ERROR", cause) {
    super(message);
    this.name = "MatchRepositoryError";
    this.code = code;
    this.cause = cause;
  }
}

function normalizePublicId(publicId) {
  return typeof publicId === "string" ? publicId.trim().toLowerCase() : "";
}

export async function createOrGetMatch(input, db = prisma) {
  const publicId = normalizePublicId(input?.publicId);
  if (!publicId) {
    throw new MatchRepositoryError("Public match ID must be non-empty.", "INVALID_PUBLIC_ID");
  }

  try {
    return await db.match.upsert({
      where: { publicId },
      update: {},
      create: {
        publicId,
        nextBallSeq: input.nextBallSeq ?? 1,
        nextChatSeq: input.nextChatSeq ?? 1,
      },
      include: { cycles: true },
    });
  } catch (error) {
    if (error?.code === "P2002") {
      return db.match.findUnique({
        where: { publicId },
        include: { cycles: true },
      });
    }
    throw error;
  }
}

export function getMatchById(matchId, db = prisma) {
  return db.match.findUnique({
    where: { id: matchId },
    include: { cycles: true },
  });
}

export function getMatchByPublicId(publicId, db = prisma) {
  const normalized = normalizePublicId(publicId);
  if (!normalized) return Promise.resolve(null);
  return db.match.findUnique({
    where: { publicId: normalized },
    include: { cycles: true },
  });
}

export async function allocateNextBallSequence(tx, matchId) {
  if (!matchId) {
    throw new MatchRepositoryError("Match ID is required for sequence allocation.", "INVALID_MATCH_REFERENCE");
  }
  const rows = await tx.$queryRaw`
    UPDATE "Match"
    SET "nextBallSeq" = "nextBallSeq" + 1
    WHERE "id" = ${matchId}
    RETURNING "nextBallSeq" - 1 AS seq
  `;
  if (!rows?.length) {
    throw new MatchRepositoryError("The referenced match does not exist.", "MATCH_NOT_FOUND");
  }
  return Number(rows[0].seq);
}

export async function allocateNextChatSequence(tx, matchId) {
  if (!matchId) {
    throw new MatchRepositoryError("Match ID is required for sequence allocation.", "INVALID_MATCH_REFERENCE");
  }
  const rows = await tx.$queryRaw`
    UPDATE "Match"
    SET "nextChatSeq" = "nextChatSeq" + 1
    WHERE "id" = ${matchId}
    RETURNING "nextChatSeq" - 1 AS seq
  `;
  if (!rows?.length) {
    throw new MatchRepositoryError("The referenced match does not exist.", "MATCH_NOT_FOUND");
  }
  return Number(rows[0].seq);
}

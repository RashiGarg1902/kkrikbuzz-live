import prisma from "../../../lib/prisma.js";
import { getMatchByPublicId } from "../repositories/match.repository.js";

export class MatchSnapshotError extends Error {
  constructor(message, code = "MATCH_SNAPSHOT_ERROR", status = 500) {
    super(message);
    this.name = "MatchSnapshotError";
    this.code = code;
    this.status = status;
  }
}

export async function getMatchSnapshot(publicId, db = prisma) {
  const match = await getMatchByPublicId(publicId, db);
  if (!match) {
    throw new MatchSnapshotError(
      "Unknown public match ID.",
      "MATCH_NOT_FOUND",
      404,
    );
  }

  const snapshot = await db.match.findUnique({
    where: { id: match.id },
    include: {
      cycles: {
        orderBy: { cycleNumber: "desc" },
        take: 1,
        include: {
          homeTeam: {
            select: { id: true, name: true, shortName: true },
          },
          awayTeam: {
            select: { id: true, name: true, shortName: true },
          },
          innings: {
            orderBy: { inningsNumber: "desc" },
            take: 1,
            include: {
              currentStriker: {
                select: { id: true, name: true },
              },
              currentNonStriker: {
                select: { id: true, name: true },
              },
              currentBowler: {
                select: { id: true, name: true },
              },
              battingTeam: {
                select: { id: true, name: true, shortName: true },
              },
            },
          },
        },
      },
    },
  });
  const cycle = snapshot?.cycles?.[0] ?? null;
  const innings = cycle?.innings?.[0] ?? null;
  let currentCommentarySeq = null;
  if (db.commentary?.findFirst) {
    const latestCommentary = await db.commentary.findFirst({
      where: {
        status: "GENERATED",
        delivery: { matchId: match.id },
      },
      orderBy: { delivery: { seq: "desc" } },
      select: { delivery: { select: { seq: true } } },
    });
    currentCommentarySeq = Number(latestCommentary?.delivery?.seq ?? 0);
  }

  const result = {
    matchId: match.publicId,
    currentBallSeq: Math.max(0, Number(match.nextBallSeq) - 1),
    currentChatSeq: Math.max(0, Number(match.nextChatSeq) - 1),
    match: {
      publicId: match.publicId,
      cycle: cycle
        ? {
            cycleNumber: cycle.cycleNumber ?? null,
            cycleId: cycle.id ?? null,
            status: cycle.status ?? null,
            homeTeam: cycle.homeTeam
              ? {
                  id: cycle.homeTeam.id,
                  name: cycle.homeTeam.name,
                  shortName: cycle.homeTeam.shortName,
                }
              : null,
            awayTeam: cycle.awayTeam
              ? {
                  id: cycle.awayTeam.id,
                  name: cycle.awayTeam.name,
                  shortName: cycle.awayTeam.shortName,
                }
              : null,
          }
        : null,
    },
    score: innings
      ? {
          inningsId: innings.id,
          runs: innings.runs,
          wickets: innings.wickets,
          legalBalls: innings.legalBalls,
          target: innings.target,
          status: innings.status,
          strikerId: innings.currentStrikerId,
          nonStrikerId: innings.currentNonStrikerId,
          bowlerId: innings.currentBowlerId,
          battingTeam: innings.battingTeam
            ? {
                id: innings.battingTeam.id,
                name: innings.battingTeam.name,
                shortName: innings.battingTeam.shortName,
              }
            : null,
          striker: innings.currentStriker
            ? { id: innings.currentStriker.id, name: innings.currentStriker.name }
            : null,
          nonStriker: innings.currentNonStriker
            ? { id: innings.currentNonStriker.id, name: innings.currentNonStriker.name }
            : null,
          bowler: innings.currentBowler
            ? { id: innings.currentBowler.id, name: innings.currentBowler.name }
            : null,
        }
      : null,
  };
  if (currentCommentarySeq !== null) {
    result.currentCommentarySeq = currentCommentarySeq;
  }
  return result;
}

import prisma from "../../../lib/prisma.js";
import { getMatchByPublicId } from "../repositories/match.repository.js";

export class ScorecardError extends Error {
  constructor(message, code = "SCORECARD_ERROR", status = 500) {
    super(message);
    this.name = "ScorecardError";
    this.code = code;
    this.status = status;
  }
}

export async function getMatchScorecard(publicId, db = prisma) {
  const match = await getMatchByPublicId(publicId, db);
  if (!match) {
    throw new ScorecardError("Unknown public match ID.", "MATCH_NOT_FOUND", 404);
  }

  const snapshot = await db.match.findUnique({
    where: { id: match.id },
    include: {
      cycles: {
        orderBy: { cycleNumber: "desc" },
        take: 1,
        include: {
          homeTeam: { select: { id: true, name: true, shortName: true } },
          awayTeam: { select: { id: true, name: true, shortName: true } },
          innings: {
            orderBy: { inningsNumber: "asc" },
            include: {
              battingTeam: { select: { id: true, name: true, shortName: true } },
              bowlingTeam: { select: { id: true, name: true, shortName: true } },
              battingStats: {
                include: { player: { select: { id: true, name: true, role: true } } },
              },
              bowlingStats: {
                include: { player: { select: { id: true, name: true, role: true } } },
              },
              fieldingStats: {
                include: { player: { select: { id: true, name: true, role: true } } },
              },
              deliveries: {
                orderBy: { seq: "asc" },
                include: {
                  extras: true,
                  dismissals: true,
                },
              },
            },
          },
        },
      },
    },
  });

  const cycle = snapshot?.cycles?.[0] ?? null;
  const innings = (cycle?.innings ?? []).map((entry) => {
    const extras = [];
    const fallOfWickets = [];
    let inningsScore = 0;
    for (const delivery of entry.deliveries ?? []) {
      inningsScore += Number(delivery.totalRuns ?? 0);
      for (const extra of delivery.extras ?? []) {
        extras.push({ type: extra.type, runs: extra.runs, deliverySeq: delivery.seq });
      }
      for (const dismissal of delivery.dismissals ?? []) {
        fallOfWickets.push({
          playerId: dismissal.dismissedPlayerId,
          type: dismissal.type,
          score: inningsScore,
          wicket: fallOfWickets.length + 1,
          deliverySeq: delivery.seq,
          overNumber: delivery.overNumber,
          attemptNumber: delivery.attemptNumber,
        });
      }
    }

    return {
      inningsId: entry.id,
      inningsNumber: entry.inningsNumber,
      status: entry.status,
      battingTeam: entry.battingTeam,
      bowlingTeam: entry.bowlingTeam,
      runs: entry.runs,
      wickets: entry.wickets,
      legalBalls: entry.legalBalls,
      target: entry.target,
      batting: entry.battingStats,
      bowling: entry.bowlingStats,
      fielding: entry.fieldingStats,
      extras,
      fallOfWickets,
    };
  });

  return {
    matchId: match.publicId,
    cycle: cycle
      ? {
          cycleId: cycle.id,
          cycleNumber: cycle.cycleNumber,
          status: cycle.status,
          homeTeam: cycle.homeTeam,
          awayTeam: cycle.awayTeam,
        }
      : null,
    innings,
  };
}

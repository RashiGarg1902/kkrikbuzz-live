import prisma from "../../../lib/prisma.js";
import { getMatchByPublicId } from "../repositories/match.repository.js";

export class LeaderboardError extends Error {
  constructor(message, code = "LEADERBOARD_ERROR", status = 500) {
    super(message);
    this.name = "LeaderboardError";
    this.code = code;
    this.status = status;
  }
}

export const LEADERBOARD_TIE_POLICY =
  "Points-only competition ranking: equal totals share rank and the next rank skips tied positions (1, 2, 2, 4); display ties by normalized username ascending, then immutable user ID.";

export async function getLeaderboard(
  publicId,
  { limit = 50, currentUserId = null, cycleId = null } = {},
  db = prisma,
) {
  const safeLimit =
    Number.isSafeInteger(limit) && limit >= 1 && limit <= 100 ? limit : 50;
  const match = await getMatchByPublicId(publicId, db);
  if (!match) {
    throw new LeaderboardError("Unknown public match ID.", "MATCH_NOT_FOUND", 404);
  }

  const cycle = cycleId
    ? await db.matchCycle.findFirst({
        where: { id: cycleId, matchId: match.id },
        select: { id: true, cycleNumber: true, status: true },
      })
    : await db.matchCycle.findFirst({
        where: { matchId: match.id },
        orderBy: { cycleNumber: "desc" },
        select: { id: true, cycleNumber: true, status: true },
      });
  if (cycleId && !cycle) {
    throw new LeaderboardError(
      "Unknown match cycle ID.",
      "CYCLE_NOT_FOUND",
      404,
    );
  }
  if (!cycle) {
    return {
      matchId: publicId,
      cycle: null,
      entries: [],
      currentUserRank: null,
    };
  }

  const predictions = await db.prediction.findMany({
    where: { cycleId: cycle.id },
    include: {
      user: { select: { id: true, name: true } },
    },
  });

  const totals = new Map();
  for (const prediction of predictions) {
    if (!prediction.evaluatedAt) continue;
    const userId = prediction.user?.id ?? prediction.userId;
    if (!totals.has(userId)) {
      totals.set(userId, {
        userId,
        name: prediction.user?.name ?? "Fan",
        points: 0,
        evaluatedPredictions: 0,
      });
    }
    const entry = totals.get(userId);
    entry.points += Number(prediction.points ?? 0);
    entry.evaluatedPredictions += 1;
  }

  const sortedEntries = [...totals.values()]
    .sort((a, b) => {
      const pointsOrder = b.points - a.points;
      if (pointsOrder !== 0) return pointsOrder;

      const nameA = a.name.trim().normalize("NFC").toLowerCase();
      const nameB = b.name.trim().normalize("NFC").toLowerCase();
      if (nameA !== nameB) return nameA < nameB ? -1 : 1;
      if (a.userId === b.userId) return 0;
      return a.userId < b.userId ? -1 : 1;
    });

  const entries = sortedEntries.map((entry) => ({
    rank: 1 + sortedEntries.filter(
      (candidate) => candidate.points > entry.points,
    ).length,
    ...entry,
  }));

  const currentUserRank =
    currentUserId
      ? entries.find((entry) => entry.userId === currentUserId)?.rank ?? null
      : null;

  return {
    matchId: publicId,
    cycle: {
      cycleId: cycle.id,
      cycleNumber: cycle.cycleNumber,
      status: cycle.status,
    },
    entries: entries.slice(0, safeLimit),
    currentUserRank,
  };
}

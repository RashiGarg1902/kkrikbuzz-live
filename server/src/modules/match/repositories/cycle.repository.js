import prisma from "../../../lib/prisma.js";

export const CYCLE_STATUSES = Object.freeze({
  SCHEDULED: "SCHEDULED",
  LIVE: "LIVE",
  COMPLETED: "COMPLETED",
  ABANDONED: "ABANDONED",
});

export class CycleRepositoryError extends Error {
  constructor(message, code = "CYCLE_REPOSITORY_ERROR", cause) {
    super(message);
    this.name = "CycleRepositoryError";
    this.code = code;
    this.cause = cause;
  }
}

export async function getMatchCycleById(cycleId, db = prisma) {
  if (!cycleId) return null;
  return db.matchCycle.findUnique({
    where: { id: cycleId },
    include: {
      match: true,
      homeTeam: { include: { players: true } },
      awayTeam: { include: { players: true } },
      winnerTeam: true,
      players: true,
      innings: true,
    },
  });
}

export function getHistoricalCycles(matchId, db = prisma) {
  return db.matchCycle.findMany({
    where: { matchId, status: { in: [CYCLE_STATUSES.COMPLETED, CYCLE_STATUSES.ABANDONED] } },
    orderBy: { cycleNumber: "desc" },
    include: { homeTeam: true, awayTeam: true, winnerTeam: true, innings: true },
  });
}

export async function getCompletedCycle(cycleId, db = prisma) {
  if (!cycleId) return null;
  const cycle = await db.matchCycle.findUnique({
    where: { id: cycleId },
    include: {
      homeTeam: true,
      awayTeam: true,
      winnerTeam: true,
      innings: true,
      players: true,
      deliveries: { orderBy: { seq: "asc" } },
      match: true,
    },
  });
  return cycle?.status === CYCLE_STATUSES.COMPLETED ? cycle : null;
}

export async function getHistoricalScorecard(cycleId, db = prisma) {
  if (!cycleId) return null;
  const cycle = await db.matchCycle.findUnique({
    where: { id: cycleId },
    include: {
      match: true,
      homeTeam: true,
      awayTeam: true,
      winnerTeam: true,
      innings: {
        include: {
          battingStats: true,
          bowlingStats: true,
          fieldingStats: true,
          overRecords: true,
        },
      },
      players: true,
      deliveries: { orderBy: { seq: "asc" } },
    },
  });
  if (!cycle || cycle.status !== CYCLE_STATUSES.COMPLETED) return null;

  return {
    cycleId: cycle.id,
    publicId: cycle.match?.publicId ?? null,
    cycleNumber: cycle.cycleNumber,
    status: cycle.status,
    completedAt: cycle.completedAt,
    finalResult: cycle.finalResult,
    winnerTeamId: cycle.winnerTeamId,
    teams: { home: cycle.homeTeam, away: cycle.awayTeam },
    innings: cycle.innings,
    squad: cycle.players,
    deliveries: cycle.deliveries,
  };
}

export function getCyclesByMatch(matchId, db = prisma) {
  return db.matchCycle.findMany({
    where: { matchId },
    orderBy: { cycleNumber: "asc" },
    include: { homeTeam: true, awayTeam: true, winnerTeam: true },
  });
}

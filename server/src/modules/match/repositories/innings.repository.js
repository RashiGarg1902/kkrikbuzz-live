import prisma from "../../../lib/prisma.js";

export class InningsRepositoryError extends Error {
  constructor(message, code = "INNINGS_REPOSITORY_ERROR", cause) {
    super(message);
    this.name = "InningsRepositoryError";
    this.code = code;
    this.cause = cause;
  }
}

export function getInningsById(inningsId, db = prisma) {
  return db.innings.findUnique({
    where: { id: inningsId },
    include: {
      cycle: true,
      battingTeam: { include: { players: true } },
      bowlingTeam: { include: { players: true } },
      battingStats: true,
      bowlingStats: true,
      fieldingStats: true,
      overRecords: true,
    },
  });
}

export function getInningsByCycle(cycleId, db = prisma) {
  return db.innings.findMany({
    where: { cycleId },
    orderBy: { inningsNumber: "asc" },
  });
}

export async function getCycleInnings(cycleId, inningsNumber, db = prisma) {
  return db.innings.findUnique({
    where: { cycleId_inningsNumber: { cycleId, inningsNumber } },
  });
}

import prisma from "../../../lib/prisma.js";
import { InningsRepositoryError, getInningsById, getInningsByCycle, getCycleInnings } from "../repositories/innings.repository.js";

function validateRequiredId(value, field) {
  if (typeof value !== "string" || !value.trim()) {
    throw new InningsRepositoryError(`${field} is required.`, `INVALID_${field.toUpperCase()}`);
  }
}

function getOpeningBatters(squad, strikerId, nonStrikerId) {
  const isPlaying = squad
    .filter((entry) => entry.isPlaying !== false)
    .sort((left, right) => (left.battingPosition ?? 99) - (right.battingPosition ?? 99));

  const striker = strikerId
    ? isPlaying.find((entry) => entry.playerId === strikerId)
    : isPlaying.find((entry) => entry.battingPosition === 1);
  const nonStriker = nonStrikerId
    ? isPlaying.find((entry) => entry.playerId === nonStrikerId)
    : isPlaying.find((entry) => entry.battingPosition === 2);

  if (!striker || !nonStriker || striker.playerId === nonStriker.playerId) {
    throw new InningsRepositoryError(
      "Two distinct eligible opening batters are required.",
      "INVALID_OPENING_BATTERS",
    );
  }

  return { strikerId: striker.playerId, nonStrikerId: nonStriker.playerId };
}

export async function initializeInnings(input, db = prisma) {
  validateRequiredId(input?.cycleId, "cycleId");

  if (!Number.isInteger(input.inningsNumber) || (input.inningsNumber !== 1 && input.inningsNumber !== 2)) {
    throw new InningsRepositoryError("Innings number must be 1 or 2.", "INVALID_INNINGS_NUMBER");
  }
  validateRequiredId(input?.battingTeamId, "battingTeamId");
  validateRequiredId(input?.bowlingTeamId, "bowlingTeamId");

  if (input.battingTeamId === input.bowlingTeamId) {
    throw new InningsRepositoryError("Batting and bowling teams must be different.", "INVALID_INNINGS_TEAMS");
  }

  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "MatchCycle" WHERE "id" = ${input.cycleId} FOR UPDATE`;

    const cycle = await tx.matchCycle.findUnique({
      where: { id: input.cycleId },
      include: { players: true },
    });
    if (!cycle) throw new InningsRepositoryError("The referenced match cycle does not exist.", "CYCLE_NOT_FOUND");

    if (cycle.status === "COMPLETED" || cycle.status === "ABANDONED") {
      throw new InningsRepositoryError("Innings cannot be initialized for a terminal cycle.", "INVALID_CYCLE_STATUS");
    }

    const cycleTeamIds = new Set([cycle.homeTeamId, cycle.awayTeamId]);
    if (!cycleTeamIds.has(input.battingTeamId) || !cycleTeamIds.has(input.bowlingTeamId)) {
      throw new InningsRepositoryError("Both innings teams must participate in the match cycle.", "INVALID_INNINGS_TEAMS");
    }

    const existing = await tx.innings.findUnique({
      where: { cycleId_inningsNumber: { cycleId: input.cycleId, inningsNumber: input.inningsNumber } },
    });
    if (existing) {
      throw new InningsRepositoryError("This innings is already initialized.", "INNINGS_ALREADY_INITIALIZED");
    }

    let target = null;
    if (input.inningsNumber === 2) {
      const firstInnings = await tx.innings.findUnique({
        where: { cycleId_inningsNumber: { cycleId: input.cycleId, inningsNumber: 1 } },
      });
      if (!firstInnings || firstInnings.status !== "COMPLETED") {
        throw new InningsRepositoryError("The second innings cannot start before the first innings completes.", "FIRST_INNINGS_NOT_COMPLETED");
      }
      if (
        input.battingTeamId !== firstInnings.bowlingTeamId ||
        input.bowlingTeamId !== firstInnings.battingTeamId
      ) {
        throw new InningsRepositoryError(
          "The second innings teams must be reversed from the first innings.",
          "INVALID_INNINGS_TEAMS",
        );
      }
      target = firstInnings.runs + 1;
      if (!Number.isInteger(target) || target < 1) {
        throw new InningsRepositoryError("The second-innings target could not be calculated.", "INVALID_TARGET");
      }
    }

    const battingSquad = cycle.players.filter(
      (entry) => entry.teamId === input.battingTeamId,
    );
    const activeBattingSquad = battingSquad.filter((entry) => entry.isPlaying !== false);

    if (activeBattingSquad.length !== 11) {
      throw new InningsRepositoryError("The batting team must have exactly eleven active squad members.", "INVALID_PLAYING_XI");
    }

    const playerIds = activeBattingSquad.map((entry) => entry.playerId);
    if (new Set(playerIds).size !== playerIds.length) {
      throw new InningsRepositoryError("The batting squad contains duplicate players.", "DUPLICATE_SQUAD_PLAYER");
    }

    const positions = activeBattingSquad.map((entry) => entry.battingPosition);
    if (
      positions.some((position) => !Number.isInteger(position) || position < 1 || position > 11) ||
      new Set(positions).size !== 11
    ) {
      throw new InningsRepositoryError("Batting positions must be unique from 1 to 11.", "INVALID_BATTING_POSITIONS");
    }

    const { strikerId, nonStrikerId } = getOpeningBatters(
      activeBattingSquad,
      input.strikerId,
      input.nonStrikerId,
    );

    const striker = await tx.player.findUnique({
      where: { id: strikerId },
      select: { id: true, teamId: true },
    });
    const nonStriker = await tx.player.findUnique({
      where: { id: nonStrikerId },
      select: { id: true, teamId: true },
    });
    if (!striker || !nonStriker || striker.teamId !== input.battingTeamId || nonStriker.teamId !== input.battingTeamId) {
      throw new InningsRepositoryError("Opening batters must belong to the batting team.", "INVALID_OPENING_BATTERS");
    }

    return tx.innings.create({
      data: {
        cycleId: input.cycleId,
        inningsNumber: input.inningsNumber,
        battingTeamId: input.battingTeamId,
        bowlingTeamId: input.bowlingTeamId,
        status: "NOT_STARTED",
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        target,
        currentStrikerId: strikerId,
        currentNonStrikerId: nonStrikerId,
        currentBowlerId: null,
        version: 0,
      },
      include: {
        cycle: true,
        battingTeam: true,
        bowlingTeam: true,
        currentStriker: true,
        currentNonStriker: true,
      },
    });
  }, { isolationLevel: "Serializable" });
}

export { InningsRepositoryError, getInningsById, getInningsByCycle, getCycleInnings };

import prisma from "../../../lib/prisma.js";
import { randomUUID } from "node:crypto";
import { completeMatch, MatchResultValidationError } from "../../cricket/index.js";
import {
  CYCLE_STATUSES,
  CycleRepositoryError,
  getMatchCycleById,
  getHistoricalCycles,
  getCyclesByMatch,
} from "../repositories/cycle.repository.js";
import { SquadValidationError, validateSquad } from "../validators/squad.validator.js";

function validateRequiredId(value, field) {
  if (typeof value !== "string" || !value.trim()) {
    throw new CycleRepositoryError(`${field} is required.`, `INVALID_${field.toUpperCase()}`);
  }
}

function validateCycleReady(cycle) {
  const players = cycle.players ?? [];
  if (players.length !== 22) {
    throw new CycleRepositoryError(
      "A cycle requires complete playing squads before it can start.",
      "INVALID_CYCLE_SQUAD",
    );
  }

  const playerIds = players.map((player) => player.playerId);
  if (new Set(playerIds).size !== 22) {
    throw new CycleRepositoryError(
      "A player cannot appear more than once in a cycle squad.",
      "INVALID_CYCLE_SQUAD",
    );
  }

  for (const teamId of [cycle.homeTeamId, cycle.awayTeamId]) {
    const squad = players
      .filter((player) => player.teamId === teamId)
      .map((player) => ({ ...player, teamId }));
    try {
      validateSquad(squad, teamId);
    } catch (error) {
      if (!(error instanceof SquadValidationError)) throw error;
      throw new CycleRepositoryError(
        error.message,
        "INVALID_CYCLE_SQUAD",
        error,
      );
    }
  }

  const firstInnings = (cycle.innings ?? []).find(
    (innings) => innings.inningsNumber === 1,
  );
  if (
    !firstInnings ||
    firstInnings.battingTeamId === firstInnings.bowlingTeamId ||
    ![cycle.homeTeamId, cycle.awayTeamId].includes(
      firstInnings.battingTeamId,
    ) ||
    ![cycle.homeTeamId, cycle.awayTeamId].includes(
      firstInnings.bowlingTeamId,
    )
  ) {
    throw new CycleRepositoryError(
      "The first innings must be initialized with the participating teams before the cycle can start.",
      "CYCLE_NOT_INITIALIZED",
    );
  }
}

export async function createMatchCycle(input, db = prisma) {
  validateRequiredId(input?.matchId, "matchId");
  validateRequiredId(input?.homeTeamId, "homeTeamId");
  validateRequiredId(input?.awayTeamId, "awayTeamId");

  if (input.homeTeamId === input.awayTeamId) {
    throw new CycleRepositoryError("A match cycle requires two different teams.", "INVALID_CYCLE_TEAMS");
  }

  const ruleset = typeof input.ruleset === "string" ? input.ruleset.trim() : "ICC_T20I";
  const rulesVersion = typeof input.rulesVersion === "string" ? input.rulesVersion.trim() : "";
  if (!ruleset) throw new CycleRepositoryError("Ruleset is required.", "INVALID_RULESET");
  if (!rulesVersion) throw new CycleRepositoryError("Rules version is required.", "INVALID_RULES_VERSION");

  try {
    return await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Match" WHERE "id" = ${input.matchId} FOR UPDATE`;

    const match = await tx.match.findUnique({ where: { id: input.matchId } });
    if (!match) throw new CycleRepositoryError("The referenced match does not exist.", "MATCH_NOT_FOUND");

    const [homeTeam, awayTeam, activeCycle, highestCycle] = await Promise.all([
      tx.team.findUnique({ where: { id: input.homeTeamId } }),
      tx.team.findUnique({ where: { id: input.awayTeamId } }),
      tx.matchCycle.findFirst({
        where: { matchId: input.matchId, status: { in: [CYCLE_STATUSES.SCHEDULED, CYCLE_STATUSES.LIVE] } },
      }),
      tx.matchCycle.findFirst({
        where: { matchId: input.matchId },
        orderBy: { cycleNumber: "desc" },
        select: { cycleNumber: true },
      }),
    ]);

    if (!homeTeam || !awayTeam) {
      throw new CycleRepositoryError("Both referenced teams must exist.", "INVALID_CYCLE_TEAMS");
    }
    if (activeCycle) {
      throw new CycleRepositoryError("Only one match cycle can be active at a time.", "ACTIVE_CYCLE_EXISTS");
    }

    const cycleNumber = (highestCycle?.cycleNumber ?? 0) + 1;
      return tx.matchCycle.create({
      data: {
        matchId: input.matchId,
        cycleNumber,
        homeTeamId: input.homeTeamId,
        awayTeamId: input.awayTeamId,
        ruleset,
        rulesVersion,
        status: CYCLE_STATUSES.SCHEDULED,
        transitionKey: input.transitionKey ?? null,
      },
      include: { match: true, homeTeam: true, awayTeam: true, players: true },
    });
    });
  } catch (error) {
    if (error?.code === "P2002" && input.transitionKey) {
      const existing = await db.matchCycle.findUnique({
        where: { transitionKey: input.transitionKey },
      });
      if (existing) return existing;
    }
    throw error;
  }
}

export async function startMatchCycle(cycleId, db = prisma) {
  validateRequiredId(cycleId, "cycleId");
  const cycle = await db.matchCycle.findUnique({
    where: { id: cycleId },
    include: {
      players: true,
      innings: { where: { inningsNumber: 1 } },
    },
  });
  if (!cycle) throw new CycleRepositoryError("Match cycle not found.", "CYCLE_NOT_FOUND");
  if (cycle.status === CYCLE_STATUSES.COMPLETED) {
    throw new CycleRepositoryError("A completed cycle cannot be started again.", "INVALID_CYCLE_TRANSITION");
  }
  if (cycle.status === CYCLE_STATUSES.ABANDONED) {
    throw new CycleRepositoryError("An abandoned cycle cannot be started again.", "INVALID_CYCLE_TRANSITION");
  }
  validateCycleReady(cycle);
  if (cycle.status === CYCLE_STATUSES.LIVE) return cycle;

  const activeCycle = await db.matchCycle.findFirst({
    where: {
      matchId: cycle.matchId,
      id: { not: cycleId },
      status: CYCLE_STATUSES.LIVE,
    },
  });
  if (activeCycle) {
    throw new CycleRepositoryError("Another cycle is already live for this match.", "ACTIVE_CYCLE_EXISTS");
  }

  return db.matchCycle.update({
    where: { id: cycleId },
    data: { status: CYCLE_STATUSES.LIVE, startedAt: cycle.startedAt ?? new Date() },
  });
}

export async function completeMatchCycle(cycleId, winnerTeamId = null, db = prisma) {
  validateRequiredId(cycleId, "cycleId");

  return db.$transaction(async (tx) => {
    const cycle = await tx.matchCycle.findUnique({
      where: { id: cycleId },
      include: tx.innings ? { innings: true } : undefined,
    });
    if (!cycle) throw new CycleRepositoryError("Match cycle not found.", "CYCLE_NOT_FOUND");
    if (cycle.status === CYCLE_STATUSES.COMPLETED) return cycle;
    if (cycle.status === CYCLE_STATUSES.ABANDONED) {
      throw new CycleRepositoryError("An abandoned cycle cannot be completed.", "INVALID_CYCLE_TRANSITION");
    }
    if (cycle.status !== CYCLE_STATUSES.LIVE) {
      throw new CycleRepositoryError("Only a live cycle can be completed.", "INVALID_CYCLE_TRANSITION");
    }

    const innings = tx.innings
      ? await tx.innings.findMany({ where: { cycleId }, orderBy: { inningsNumber: "asc" } })
      : (cycle.innings ?? []);
    const firstInnings = innings.find((item) => item.inningsNumber === 1);
    const secondInnings = innings.find((item) => item.inningsNumber === 2);

    let completed;
    try {
      completed = completeMatch(cycle, firstInnings, secondInnings);
    } catch (error) {
      if (error instanceof MatchResultValidationError) {
        throw new CycleRepositoryError(error.message, "INCOMPLETE_MATCH_INNINGS");
      }
      throw error;
    }

    const result = completed.result;
    if (winnerTeamId !== null && winnerTeamId !== result.winnerTeamId) {
      throw new CycleRepositoryError("Stored winner conflicts with the final innings scores.", "INVALID_WINNER_TEAM");
    }

    const completedCycle = await tx.matchCycle.update({
      where: { id: cycleId },
      data: {
        status: CYCLE_STATUSES.COMPLETED,
        winnerTeamId: result.winnerTeamId,
        completedAt: cycle.completedAt ?? new Date(),
        finalResult: result,
      },
    });
    if (tx.outboxEvent) {
      const eventId = randomUUID();
      await tx.outboxEvent.create({
        data: {
          id: eventId,
          matchId: cycle.matchId,
          aggregateType: "MatchCycle",
          aggregateId: cycleId,
          eventType: "CycleCompleted",
          payload: {
            eventId,
            eventVersion: 1,
            matchId: cycle.matchId,
            cycleId,
            status: CYCLE_STATUSES.COMPLETED,
            finalResult: result,
          },
        },
      });
    }
    return completedCycle;
  });
}

export async function abandonMatchCycle(cycleId, db = prisma) {
  validateRequiredId(cycleId, "cycleId");
  const cycle = await db.matchCycle.findUnique({ where: { id: cycleId } });
  if (!cycle) throw new CycleRepositoryError("Match cycle not found.", "CYCLE_NOT_FOUND");
  if (cycle.status === CYCLE_STATUSES.COMPLETED) {
    throw new CycleRepositoryError("A completed cycle cannot be abandoned.", "INVALID_CYCLE_TRANSITION");
  }
  if (cycle.status === CYCLE_STATUSES.ABANDONED) return cycle;

  return db.matchCycle.update({
    where: { id: cycleId },
    data: { status: CYCLE_STATUSES.ABANDONED, winnerTeamId: null, completedAt: cycle.completedAt ?? new Date() },
  });
}

export { CYCLE_STATUSES, CycleRepositoryError, getMatchCycleById, getHistoricalCycles, getCyclesByMatch };

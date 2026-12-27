import prisma from "../../../lib/prisma.js";
import {
  SquadValidationError,
  validateSquad,
} from "../validators/squad.validator.js";

export async function createMatchCycleSquad({ cycleId, squads }, db = prisma) {
  if (!cycleId) {
    throw new SquadValidationError(
      "A match cycle is required to create a squad.",
      "cycleId",
    );
  }
  if (!squads || typeof squads !== "object") {
    throw new SquadValidationError(
      "Squads must be provided by team.",
      "squads",
    );
  }

  const teamEntries = Object.entries(squads);
  if (teamEntries.length !== 2) {
    throw new SquadValidationError(
      "A match squad must provide exactly two teams.",
      "squads",
    );
  }

  for (const [teamId, entries] of teamEntries) {
    validateSquad(entries, teamId);
  }

  const cycle = await db.matchCycle.findUnique({
    where: { id: cycleId },
    include: { players: true },
  });
  if (!cycle) {
    throw new SquadValidationError(
      "The referenced match cycle does not exist.",
      "cycleId",
    );
  }
  if (cycle.status === "COMPLETED" || cycle.status === "ABANDONED") {
    throw new SquadValidationError(
      "A terminal cycle's squad snapshot is immutable.",
      "cycleId",
    );
  }

  const allowedTeamIds = new Set([cycle.homeTeamId, cycle.awayTeamId]);
  for (const teamId of Object.keys(squads)) {
    if (!allowedTeamIds.has(teamId)) {
      throw new SquadValidationError(
        "The squad team is not participating in this match cycle.",
        `${teamId}.teamId`,
      );
    }
  }

  const allEntries = teamEntries.flatMap(([teamId, entries]) =>
    entries.map((entry) => ({
      cycleId,
      teamId,
      playerId: entry.playerId,
      isPlaying: entry.isPlaying !== false,
      isCaptain: entry.isCaptain === true,
      isWicketKeeper: entry.isWicketKeeper === true,
      battingPosition: entry.battingPosition,
    })),
  );

  if (cycle.players?.length) {
    const existing = cycle.players.map((entry) => ({
      playerId: entry.playerId,
      teamId: entry.teamId,
      isPlaying: entry.isPlaying,
      isCaptain: entry.isCaptain,
      isWicketKeeper: entry.isWicketKeeper,
      battingPosition: entry.battingPosition,
    }));
    const requested = allEntries.map((entry) => ({
      playerId: entry.playerId,
      teamId: entry.teamId,
      isPlaying: entry.isPlaying,
      isCaptain: entry.isCaptain,
      isWicketKeeper: entry.isWicketKeeper,
      battingPosition: entry.battingPosition,
    }));
    const sortByPlayer = (left, right) =>
      left.playerId.localeCompare(right.playerId);
    const same =
      existing.length === requested.length &&
      [...existing].sort(sortByPlayer).every((entry, index) => {
        const other = [...requested].sort(sortByPlayer)[index];
        return JSON.stringify(entry) === JSON.stringify(other);
      });
    if (same) {
      return db.matchCyclePlayer.findMany({
        where: { cycleId },
        orderBy: [{ teamId: "asc" }, { battingPosition: "asc" }],
      });
    }
    throw new SquadValidationError(
      "The cycle already has a different squad snapshot.",
      "cycleId",
    );
  }

  const playerIds = allEntries.map((entry) => entry.playerId);
  const players = await db.player.findMany({
    where: { id: { in: playerIds } },
    select: { id: true, teamId: true },
  });
  const playerById = new Map(
    players.map((player) => [player.id, player.teamId]),
  );

  for (const entry of allEntries) {
    if (playerById.get(entry.playerId) !== entry.teamId) {
      throw new SquadValidationError(
        "A squad member is not a player for the assigned team.",
        `${entry.teamId}.players`,
      );
    }
  }

  await db.matchCyclePlayer.createMany({ data: allEntries });
  return db.matchCyclePlayer.findMany({
    where: { cycleId },
    orderBy: [{ teamId: "asc" }, { battingPosition: "asc" }],
  });
}

export { validateSquad, SquadValidationError };

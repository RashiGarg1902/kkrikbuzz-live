import prisma from "../../../lib/prisma.js";

export class PlayerRepositoryError extends Error {
  constructor(message, code = "PLAYER_REPOSITORY_ERROR", cause) {
    super(message);
    this.name = "PlayerRepositoryError";
    this.code = code;
    this.cause = cause;
  }
}

export async function createPlayer(input, db = prisma) {
  const name =
    typeof input?.name === "string"
      ? input.name.trim().replace(/\s+/g, " ")
      : "";
  if (!name) {
    throw new PlayerRepositoryError(
      "Player name must be non-empty.",
      "INVALID_PLAYER_NAME",
    );
  }
  if (!input.teamId) {
    throw new PlayerRepositoryError(
      "Player must belong to a valid team.",
      "INVALID_TEAM_REFERENCE",
    );
  }

  const team = await db.team.findUnique({ where: { id: input.teamId } });
  if (!team) {
    throw new PlayerRepositoryError(
      "The referenced team does not exist.",
      "INVALID_TEAM_REFERENCE",
    );
  }

  try {
    return await db.player.create({
      data: {
        name,
        role: input.role,
        teamId: input.teamId,
      },
      include: { team: true },
    });
  } catch (error) {
    if (error?.code === "P2003") {
      throw new PlayerRepositoryError(
        "The referenced team does not exist.",
        "INVALID_TEAM_REFERENCE",
        error,
      );
    }
    throw error;
  }
}

export function getPlayerById(playerId, db = prisma) {
  return db.player.findUnique({
    where: { id: playerId },
    include: { team: true },
  });
}

export function getPlayersByTeam(teamId, db = prisma) {
  return db.player.findMany({
    where: { teamId },
    orderBy: [{ name: "asc" }],
    include: { team: true },
  });
}

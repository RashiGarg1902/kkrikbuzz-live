import prisma from "../../../lib/prisma.js";

export class TeamRepositoryError extends Error {
  constructor(message, code = "TEAM_REPOSITORY_ERROR", cause) {
    super(message);
    this.name = "TeamRepositoryError";
    this.code = code;
    this.cause = cause;
  }
}

function normalizeName(name) {
  return typeof name === "string" ? name.trim().replace(/\s+/g, " ") : "";
}

function normalizeShortName(shortName) {
  return typeof shortName === "string" ? shortName.trim().toUpperCase() : "";
}

export async function createTeam(input, db = prisma) {
  const name = normalizeName(input?.name);
  const shortName = normalizeShortName(input?.shortName);

  if (!name) {
    throw new TeamRepositoryError(
      "Team name must be non-empty.",
      "INVALID_TEAM_NAME",
    );
  }
  if (!shortName) {
    throw new TeamRepositoryError(
      "Team short name must be non-empty.",
      "INVALID_TEAM_SHORT_NAME",
    );
  }

  const existingByName = await db.team.findFirst({
    where: { name: { equals: name, mode: "insensitive" } },
  });
  if (existingByName) {
    throw new TeamRepositoryError(
      "A team with this name already exists.",
      "DUPLICATE_TEAM_NAME",
    );
  }

  const existingByShortName = await db.team.findUnique({
    where: { shortName },
  });
  if (existingByShortName) {
    throw new TeamRepositoryError(
      "A team with this short name already exists.",
      "DUPLICATE_TEAM_SHORT_NAME",
    );
  }

  try {
    return await db.team.create({
      data: {
        name,
        shortName,
        country: input.country?.trim() || null,
      },
      include: { players: true },
    });
  } catch (error) {
    if (error?.code === "P2002") {
      throw new TeamRepositoryError(
        "A team with this identity already exists.",
        "DUPLICATE_TEAM",
        error,
      );
    }
    throw error;
  }
}

export function getTeamById(teamId, db = prisma) {
  return db.team.findUnique({
    where: { id: teamId },
    include: { players: true },
  });
}

export function getAllTeams(db = prisma) {
  return db.team.findMany({
    orderBy: [{ name: "asc" }],
    include: { players: true },
  });
}

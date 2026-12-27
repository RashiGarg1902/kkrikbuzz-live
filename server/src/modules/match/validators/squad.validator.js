export class SquadValidationError extends Error {
  constructor(message, field) {
    super(message);
    this.name = "SquadValidationError";
    this.code = "INVALID_SQUAD";
    this.details = { field };
  }
}

export function validateSquad(squadEntries, teamId) {
  if (!Array.isArray(squadEntries) || squadEntries.length !== 11) {
    throw new SquadValidationError(
      "A team's playing XI must contain exactly eleven players.",
      `${teamId}.players`,
    );
  }

  const playerIds = squadEntries.map((entry) => entry?.playerId);
  if (playerIds.some((id) => typeof id !== "string" || !id)) {
    throw new SquadValidationError(
      "Every squad member must reference a valid player.",
      `${teamId}.playerId`,
    );
  }
  if (squadEntries.some((entry) => entry?.isPlaying === false)) {
    throw new SquadValidationError(
      "All eleven players must be eligible for the initial playing XI.",
      `${teamId}.isPlaying`,
    );
  }
  for (const entry of squadEntries) {
    if (
      (entry.isPlaying !== undefined && typeof entry.isPlaying !== "boolean") ||
      (entry.isCaptain !== undefined && typeof entry.isCaptain !== "boolean") ||
      (entry.isWicketKeeper !== undefined &&
        typeof entry.isWicketKeeper !== "boolean")
    ) {
      throw new SquadValidationError(
        "Squad eligibility and designation flags must be boolean.",
        `${teamId}.eligibility`,
      );
    }
  }
  if (new Set(playerIds).size !== playerIds.length) {
    throw new SquadValidationError(
      "A player cannot appear twice in the same squad.",
      `${teamId}.playerId`,
    );
  }

  for (const entry of squadEntries) {
    if (entry.teamId !== teamId) {
      throw new SquadValidationError(
        "Every squad member must belong to the squad's team.",
        `${teamId}.teamId`,
      );
    }
  }

  const positions = squadEntries.map((entry) => entry?.battingPosition);
  if (
    positions.some(
      (position) =>
        !Number.isInteger(position) || position < 1 || position > 11,
    )
  ) {
    throw new SquadValidationError(
      "Batting positions must be integers from 1 to 11.",
      `${teamId}.battingPosition`,
    );
  }
  if (new Set(positions).size !== 11) {
    throw new SquadValidationError(
      "Batting positions must be unique within the playing XI.",
      `${teamId}.battingPosition`,
    );
  }

  const designatedCaptains = squadEntries.filter(
    (entry) => entry?.isCaptain === true,
  );
  if (designatedCaptains.length !== 1) {
    throw new SquadValidationError(
      "Exactly one eligible squad member must be designated captain.",
      `${teamId}.isCaptain`,
    );
  }

  const designatedKeepers = squadEntries.filter(
    (entry) => entry?.isWicketKeeper === true,
  );
  if (designatedKeepers.length !== 1) {
    throw new SquadValidationError(
      "Exactly one eligible squad member must be designated wicketkeeper.",
      `${teamId}.isWicketKeeper`,
    );
  }

  return true;
}

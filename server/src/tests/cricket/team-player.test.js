import test from "node:test";
import assert from "node:assert/strict";

import {
  createTeam,
  TeamRepositoryError,
  createPlayer,
  PlayerRepositoryError,
  validateSquad,
  SquadValidationError,
  createMatchCycleSquad,
} from "../../modules/match/index.js";

function makeSquad(teamId, duplicatePlayerId = null) {
  return Array.from({ length: 11 }, (_, index) => ({
    playerId:
      duplicatePlayerId && index === 10
        ? duplicatePlayerId
        : `player-${teamId}-${index + 1}`,
    teamId,
    battingPosition: index + 1,
    isCaptain: index === 0,
    isWicketKeeper: index === 10,
  }));
}

test("team creation rejects empty names and duplicate team identities", async () => {
  await assert.rejects(
    () => createTeam({ name: "  ", shortName: "T1" }, {}),
    (error) =>
      error instanceof TeamRepositoryError &&
      error.code === "INVALID_TEAM_NAME",
  );

  const db = {
    team: {
      findFirst: async () => ({ id: "existing-team" }),
      findUnique: async () => null,
    },
  };
  await assert.rejects(
    () => createTeam({ name: "India", shortName: "IND" }, db),
    (error) =>
      error instanceof TeamRepositoryError &&
      error.code === "DUPLICATE_TEAM_NAME",
  );
});

test("team creation normalizes name and short name", async () => {
  let createdData;
  const db = {
    team: {
      findFirst: async () => null,
      findUnique: async () => null,
      create: async ({ data }) => {
        createdData = data;
        return { id: "team-1", ...data, players: [] };
      },
    },
  };

  const team = await createTeam(
    { name: "  Team   One  ", shortName: " one ", country: " India " },
    db,
  );
  assert.equal(team.name, "Team One");
  assert.equal(team.shortName, "ONE");
  assert.equal(createdData.country, "India");
});

test("player creation requires a valid team and non-empty name", async () => {
  await assert.rejects(
    () =>
      createPlayer(
        { name: "", teamId: "team-1", role: "BATTER" },
        { team: { findUnique: async () => ({ id: "team-1" }) } },
      ),
    (error) =>
      error instanceof PlayerRepositoryError &&
      error.code === "INVALID_PLAYER_NAME",
  );

  const db = {
    team: { findUnique: async () => null },
  };
  await assert.rejects(
    () =>
      createPlayer({ name: "Virat", teamId: "missing", role: "BATTER" }, db),
    (error) =>
      error instanceof PlayerRepositoryError &&
      error.code === "INVALID_TEAM_REFERENCE",
  );
});

test("completed cycle squad snapshots cannot be modified", async () => {
  const db = {
    matchCycle: {
      findUnique: async () => ({
        id: "cycle-1",
        status: "COMPLETED",
        homeTeamId: "team-a",
        awayTeamId: "team-b",
      }),
    },
  };

  await assert.rejects(
    () =>
      createMatchCycleSquad(
        {
          cycleId: "cycle-1",
          squads: {
            "team-a": makeSquad("team-a"),
            "team-b": makeSquad("team-b"),
          },
        },
        db,
      ),
    (error) =>
      error instanceof SquadValidationError && /immutable/.test(error.message),
  );
});

test("squad validation accepts an eleven-player playing XI", () => {
  assert.equal(validateSquad(makeSquad("team-a"), "team-a"), true);
});

test("squad validation rejects duplicate players and duplicate batting positions", () => {
  assert.throws(
    () => validateSquad(makeSquad("team-a", "player-team-a-1"), "team-a"),
    (error) =>
      error instanceof SquadValidationError && error.code === "INVALID_SQUAD",
  );

  const duplicatePositions = makeSquad("team-a");
  duplicatePositions[10].battingPosition = 10;
  assert.throws(
    () => validateSquad(duplicatePositions, "team-a"),
    (error) =>
      error instanceof SquadValidationError &&
      /Batting positions must be unique/.test(error.message),
  );
});

test("squad validation rejects unavailable players and malformed designation flags", () => {
  const inactivePlayer = makeSquad("team-a");
  inactivePlayer[10].isPlaying = false;
  assert.throws(
    () => validateSquad(inactivePlayer, "team-a"),
    (error) =>
      error instanceof SquadValidationError &&
      /playing XI/.test(error.message),
  );

  const malformedCaptain = makeSquad("team-a");
  malformedCaptain[0].isCaptain = "yes";
  assert.throws(
    () => validateSquad(malformedCaptain, "team-a"),
    (error) =>
      error instanceof SquadValidationError &&
      /must be boolean/.test(error.message),
  );
});

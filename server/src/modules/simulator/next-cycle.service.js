import {
  createMatchCycle,
  createMatchCycleSquad,
  getCompletedCycle,
  getMatchByPublicId,
  getMatchCycleById,
  initializeInnings,
  startMatchCycle,
} from "../match/index.js";

export class NextCycleOrchestrationError extends Error {
  constructor(message, code = "NEXT_CYCLE_ORCHESTRATION_ERROR", details = {}) {
    super(message);
    this.name = "NextCycleOrchestrationError";
    this.code = code;
    this.details = details;
  }
}

export const DEMO_MATCH_DEFAULTS = Object.freeze({
  publicMatchId: "demo",
  homeTeamName: "Australia",
  awayTeamName: "India",
  homeCaptainName: "AUS Opener One",
  awayCaptainName: "IND Opener Two",
  ruleset: "KB-T20-2026.10",
  rulesVersion: "1.0",
});

const ROLE_ORDER = Object.freeze({
  BATTER: 1,
  ALL_ROUNDER: 2,
  WICKET_KEEPER: 3,
  BOWLER: 4,
});

const WORD_ORDINAL = Object.freeze({
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
  seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11,
});

function ordinalFromName(name = "") {
  const tokens = name.toLowerCase().split(/[^a-z0-9]+/);
  for (let index = tokens.length - 1; index >= 0; index -= 1) {
    if (WORD_ORDINAL[tokens[index]]) return WORD_ORDINAL[tokens[index]];
    if (/^\d+$/.test(tokens[index])) return Number(tokens[index]);
  }
  return Number.MAX_SAFE_INTEGER;
}

function battingGroup(player) {
  const name = player.name.toLowerCase();
  if (player.role === "BATTER" && name.includes("opener")) return 0;
  if (player.role === "BATTER" && name.includes("middle")) return 1;
  if (player.role === "BATTER") return 2;
  return ROLE_ORDER[player.role] ?? 99;
}

function compareInitialBattingOrder(left, right) {
  const groupDifference = battingGroup(left) - battingGroup(right);
  if (groupDifference) return groupDifference;

  const ordinalDifference = ordinalFromName(left.name) - ordinalFromName(right.name);
  if (ordinalDifference) return ordinalDifference;

  return left.name.localeCompare(right.name) || left.id.localeCompare(right.id);
}

function buildInitialTeamSquad(team, captainName) {
  const players = [...(team.players ?? [])].sort(compareInitialBattingOrder);

  if (players.length !== 11) {
    throw new NextCycleOrchestrationError(
      `${team.name} must have exactly 11 catalogue players; found ${players.length}.`,
      "INVALID_INITIAL_TEAM_SIZE",
      { teamId: team.id, teamName: team.name, playerCount: players.length },
    );
  }

  const captains = players.filter((player) => player.name === captainName);
  if (captains.length !== 1) {
    throw new NextCycleOrchestrationError(
      `Configured captain "${captainName}" was not found exactly once in ${team.name}.`,
      "INVALID_INITIAL_CAPTAIN",
      { teamId: team.id, captainName, matches: captains.length },
    );
  }

  const keepers = players.filter((player) => player.role === "WICKET_KEEPER");
  if (keepers.length !== 1) {
    throw new NextCycleOrchestrationError(
      `${team.name} must have exactly one wicketkeeper; found ${keepers.length}.`,
      "INVALID_INITIAL_WICKETKEEPER",
      { teamId: team.id, wicketkeeperCount: keepers.length },
    );
  }

  return players.map((player, index) => ({
    playerId: player.id,
    teamId: team.id,
    isPlaying: true,
    isCaptain: player.id === captains[0].id,
    isWicketKeeper: player.id === keepers[0].id,
    battingPosition: index + 1,
  }));
}

function buildInitialSquads(homeTeam, awayTeam, defaults) {
  return {
    [homeTeam.id]: buildInitialTeamSquad(homeTeam, defaults.homeCaptainName),
    [awayTeam.id]: buildInitialTeamSquad(awayTeam, defaults.awayCaptainName),
  };
}

function buildSquads(cycle) {
  const squads = {};
  for (const entry of cycle.players ?? []) {
    squads[entry.teamId] ??= [];
    squads[entry.teamId].push({
      playerId: entry.playerId,
      teamId: entry.teamId,
      isPlaying: entry.isPlaying,
      isCaptain: entry.isCaptain,
      isWicketKeeper: entry.isWicketKeeper,
      battingPosition: entry.battingPosition,
    });
  }
  return squads;
}

function getLatestCompletedCycle(match) {
  return [...(match.cycles ?? [])]
    .filter((cycle) => cycle.status === "COMPLETED")
    .sort((left, right) => right.cycleNumber - left.cycleNumber)[0];
}

function getActiveCycleSummary(match) {
  return [...(match.cycles ?? [])]
    .filter((cycle) => ["SCHEDULED", "LIVE"].includes(cycle.status))
    .sort((left, right) => right.cycleNumber - left.cycleNumber)[0];
}

async function loadInitialTeams(db, defaults) {
  const teams = await db.team.findMany({
    where: {
      name: { in: [defaults.homeTeamName, defaults.awayTeamName] },
    },
    include: { players: true },
  });

  const byName = new Map(teams.map((team) => [team.name, team]));
  const homeTeam = byName.get(defaults.homeTeamName);
  const awayTeam = byName.get(defaults.awayTeamName);

  if (!homeTeam || !awayTeam) {
    throw new NextCycleOrchestrationError(
      "The configured initial demo teams could not both be found.",
      "INITIAL_TEAMS_NOT_FOUND",
      {
        expectedTeams: [defaults.homeTeamName, defaults.awayTeamName],
        foundTeams: [...byName.keys()],
      },
    );
  }
  if (homeTeam.id === awayTeam.id) {
    throw new NextCycleOrchestrationError(
      "The initial demo teams must be different.",
      "INVALID_INITIAL_TEAMS",
    );
  }

  return { homeTeam, awayTeam };
}

export function createNextCycleOrchestrator({
  db,
  publicMatchId = DEMO_MATCH_DEFAULTS.publicMatchId,
  config,
  logger = console,
  getPublicMatch = getMatchByPublicId,
  getCycle = getMatchCycleById,
  getCompleted = getCompletedCycle,
  createCycle = createMatchCycle,
  createSquad = createMatchCycleSquad,
  initializeFirstInnings = initializeInnings,
  startCycle = startMatchCycle,
  getInitialTeams = loadInitialTeams,
  resumeSimulator = async () => null,
  defaults = DEMO_MATCH_DEFAULTS,
}) {
  const log = (level, message, details) => {
    logger?.[level]?.(message, details);
  };

  async function ensureSquad(cycle, previousCycle, initialSquads = null) {
    const existingPlayers = cycle.players ?? [];
    if (existingPlayers.length > 0) {
      const homeCount = existingPlayers.filter(
        (entry) => entry.teamId === cycle.homeTeamId,
      ).length;
      const awayCount = existingPlayers.filter(
        (entry) => entry.teamId === cycle.awayTeamId,
      ).length;
      if (homeCount !== 11 || awayCount !== 11 || existingPlayers.length !== 22) {
        throw new NextCycleOrchestrationError(
          "The existing cycle has an incomplete squad snapshot; refusing to silently replace historical membership.",
          "INCOMPLETE_EXISTING_SQUAD",
          { cycleId: cycle.id, homeCount, awayCount, total: existingPlayers.length },
        );
      }
      return;
    }

    let squads;
    if (initialSquads) {
      squads = initialSquads;
    } else if (previousCycle && (previousCycle.players ?? []).length > 0) {
      squads = buildSquads(previousCycle);
    } else {
      throw new NextCycleOrchestrationError(
        "A squad snapshot is required to initialize this cycle.",
        "MISSING_SQUAD_SNAPSHOT",
        { cycleId: cycle.id },
      );
    }

    await createSquad({ cycleId: cycle.id, squads }, db);
  }

  async function ensureFirstInnings(cycle) {
    const existing = (cycle.innings ?? []).find(
      (innings) => innings.inningsNumber === 1,
    );
    if (existing) return existing;

    try {
      return await initializeFirstInnings(
        {
          cycleId: cycle.id,
          inningsNumber: 1,
          battingTeamId: cycle.homeTeamId,
          bowlingTeamId: cycle.awayTeamId,
        },
        db,
      );
    } catch (error) {
      // A competing/retried initializer may have committed the unique innings first.
      if (error?.code !== "INNINGS_ALREADY_INITIALIZED" &&
          error?.code !== "P2002") {
        throw error;
      }
      const refreshed = await getCycle(cycle.id, db);
      const created = (refreshed?.innings ?? []).find(
        (innings) => innings.inningsNumber === 1,
      );
      if (created) return created;
      throw error;
    }
  }

  async function initializeCycle(cycle, previousCycle, initialSquads = null) {
    await ensureSquad(cycle, previousCycle, initialSquads);

    // Reload after squad creation so the innings initializer sees the persisted XI.
    const refreshed = await getCycle(cycle.id, db);
    if (!refreshed) {
      throw new NextCycleOrchestrationError(
        "The cycle could not be reloaded after squad initialization.",
        "CYCLE_RELOAD_FAILED",
        { cycleId: cycle.id },
      );
    }

    await ensureFirstInnings(refreshed);
    return startCycle(cycle.id, db);
  }

  async function loadActiveCycle(match, activeSummary, previousSummary) {
    const activeCycle = await getCycle(activeSummary.id, db);
    if (!activeCycle) {
      throw new NextCycleOrchestrationError(
        "The active cycle could not be loaded.",
        "ACTIVE_CYCLE_NOT_FOUND",
        { publicMatchId, cycleId: activeSummary.id },
      );
    }

    const previousCycle = previousSummary
      ? await getCompleted(previousSummary.id, db)
      : null;

    // Recover a first-cycle bootstrap interrupted after cycle creation but
    // before its squad snapshot was persisted.
    let initialSquads = null;
    if ((activeCycle.players ?? []).length === 0) {
      const teams = await getInitialTeams(db, defaults);
      if (
        teams.homeTeam.id !== activeCycle.homeTeamId ||
        teams.awayTeam.id !== activeCycle.awayTeamId
      ) {
        throw new NextCycleOrchestrationError(
          "The current demo teams do not match the active cycle team snapshot.",
          "ACTIVE_CYCLE_TEAMS_CHANGED",
          { cycleId: activeCycle.id },
        );
      }
      initialSquads = buildInitialSquads(
        teams.homeTeam,
        teams.awayTeam,
        defaults,
      );
    }

    const started = await initializeCycle(activeCycle, previousCycle, initialSquads);
    const simulator = await resumeSimulator({ config, db });
    log("info", "Recovered active cycle and resumed simulator.", {
      publicMatchId,
      previousCycleId: previousSummary?.id ?? null,
      cycleId: started.id,
    });
    return { cycle: started, simulator, recovered: true, created: false };
  }

  async function createFirstCycle(match) {
    const { homeTeam, awayTeam } = await getInitialTeams(db, defaults);
    // Validate both XIs before creating a MatchCycle so bad catalogue data
    // cannot leave an orphan SCHEDULED cycle behind.
    const initialSquads = buildInitialSquads(homeTeam, awayTeam, defaults);
    const transitionKey = `initial-cycle:${match.id}`;

    let cycle;
    try {
      cycle = await createCycle(
        {
          matchId: match.id,
          homeTeamId: homeTeam.id,
          awayTeamId: awayTeam.id,
          ruleset: defaults.ruleset,
          rulesVersion: defaults.rulesVersion,
          transitionKey,
        },
        db,
      );
    } catch (error) {
      // createMatchCycle serializes on the Match row. If another startup won
      // the race, reload its active cycle instead of failing bootstrap.
      if (error?.code !== "ACTIVE_CYCLE_EXISTS") throw error;
      const latestMatch = await getPublicMatch(publicMatchId, db);
      const active = latestMatch && getActiveCycleSummary(latestMatch);
      if (!active) throw error;
      const refreshed = await getCycle(active.id, db);
      if (!refreshed) throw error;
      const started = await initializeCycle(refreshed, null, initialSquads);
      const simulator = await resumeSimulator({ config, db });
      return { cycle: started, simulator, recovered: true, created: false };
    }

    const cycleDetails = await getCycle(cycle.id, db);
    if (!cycleDetails) {
      throw new NextCycleOrchestrationError(
        "The initial cycle was created but could not be loaded.",
        "NEW_CYCLE_NOT_FOUND",
        { publicMatchId, newCycleId: cycle.id },
      );
    }

    const started = await initializeCycle(
      cycleDetails,
      null,
      initialSquads,
    );
    const simulator = await resumeSimulator({ config, db });
    log("info", "Created and initialized the first demo cycle.", {
      publicMatchId,
      cycleId: started.id,
      cycleNumber: started.cycleNumber,
      homeTeam: homeTeam.name,
      awayTeam: awayTeam.name,
    });
    return { cycle: started, simulator, recovered: false, created: true };
  }

  async function createFollowingCycle(match, previousSummary) {
    const previousCycle = await getCompleted(previousSummary.id, db);
    if (!previousCycle) {
      throw new NextCycleOrchestrationError(
        "The latest completed cycle could not be loaded.",
        "COMPLETED_CYCLE_NOT_FOUND",
        { publicMatchId, previousCycleId: previousSummary.id },
      );
    }

    const teams = await getInitialTeams(db, defaults);
    const initialSquads = buildInitialSquads(
      teams.homeTeam,
      teams.awayTeam,
      defaults,
    );
    const transitionKey = `next-cycle:${match.id}:${previousCycle.id}`;
    const cycle = await createCycle(
      {
        matchId: match.id,
        homeTeamId: teams.homeTeam.id,
        awayTeamId: teams.awayTeam.id,
        ruleset: previousCycle.ruleset,
        rulesVersion: previousCycle.rulesVersion,
        transitionKey,
      },
      db,
    );
    const cycleDetails = await getCycle(cycle.id, db);
    if (!cycleDetails) {
      throw new NextCycleOrchestrationError(
        "The newly created cycle could not be loaded.",
        "NEW_CYCLE_NOT_FOUND",
        { publicMatchId, newCycleId: cycle.id },
      );
    }

    const started = await initializeCycle(
      cycleDetails,
      previousCycle,
      initialSquads,
    );
    const simulator = await resumeSimulator({ config, db });
    log("info", "Created next cycle and resumed simulator.", {
      publicMatchId,
      previousCycleId: previousCycle.id,
      newCycleId: started.id,
    });
    return { cycle: started, simulator, recovered: false, created: true };
  }

  async function orchestrate() {
    const match = await getPublicMatch(publicMatchId, db);
    if (!match) {
      throw new NextCycleOrchestrationError(
        "The public match was not found.",
        "PUBLIC_MATCH_NOT_FOUND",
        { publicMatchId },
      );
    }

    const activeSummary = getActiveCycleSummary(match);
    const previousSummary = getLatestCompletedCycle(match);

    if (activeSummary) {
      return loadActiveCycle(match, activeSummary, previousSummary);
    }

    if ((match.cycles ?? []).length === 0) {
      return createFirstCycle(match);
    }

    if (!previousSummary) {
      throw new NextCycleOrchestrationError(
        "No active or completed cycle exists; an abandoned cycle cannot be silently replaced.",
        "NO_COMPLETED_CYCLE",
        { publicMatchId, cycleStatuses: match.cycles.map((cycle) => cycle.status) },
      );
    }

    return createFollowingCycle(match, previousSummary);
  }

  return { orchestrate };
}

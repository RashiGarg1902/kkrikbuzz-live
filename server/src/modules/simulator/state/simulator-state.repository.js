import prisma from "../../../lib/prisma.js";
import {
  calculateEconomyRate,
  calculateStrikeRate,
  createBatterStatistics,
  createBowlingStatistics,
  createFieldingStatistics,
  getBowlingOvers,
} from "../../cricket/index.js";

export class SimulatorStateError extends Error {
  constructor(message, code = "SIMULATOR_STATE_ERROR", details = {}) {
    super(message);
    this.name = "SimulatorStateError";
    this.code = code;
    this.details = details;
  }
}

function mapParticipatingPlayers(cyclePlayers) {
  return (cyclePlayers ?? []).map((entry) => ({
    id: entry.playerId,
    playerId: entry.playerId,
    teamId: entry.teamId,
    isPlaying: entry.isPlaying,
    battingPosition: entry.battingPosition,
    isWicketKeeper:
      entry.isWicketKeeper === true ||
      entry.player?.isWicketKeeper === true,
    role: entry.player?.role,
  }));
}

function mapBattingStats(records) {
  return Object.fromEntries(
    (records ?? []).map((record) => {
      const stats = {
        ...createBatterStatistics(),
        runs: record.runs,
        ballsFaced: record.ballsFaced,
        legalBallsFaced: record.ballsFaced,
        fours: record.fours,
        sixes: record.sixes,
        dismissed: record.dismissed,
        dismissalStatus: record.dismissalStatus,
        dismissalType: record.dismissalType,
        primaryFielderId: record.primaryFielderId,
        assistingFielderId: record.assistingFielderId,
      };
      stats.strikeRate = calculateStrikeRate(stats.runs, stats.ballsFaced);
      return [record.playerId, stats];
    }),
  );
}

function mapBowlingStats(records) {
  return Object.fromEntries(
    (records ?? []).map((record) => {
      const stats = {
        ...createBowlingStatistics(),
        legalBalls: record.legalBalls,
        runsConceded: record.runsConceded,
        wickets: record.wickets,
        wides: record.wides,
        noBalls: record.noBalls,
        maidens: record.maidens,
      };
      stats.overs = getBowlingOvers(stats.legalBalls);
      stats.economyRate = calculateEconomyRate(
        stats.runsConceded,
        stats.legalBalls,
      );
      return [record.playerId, stats];
    }),
  );
}

function mapFieldingStats(records) {
  return Object.fromEntries(
    (records ?? []).map((record) => [
      record.playerId,
      {
        ...createFieldingStatistics(),
        catches: record.catches,
        runOuts: record.runOuts,
        stumpings: record.stumpings,
      },
    ]),
  );
}

function mapOverRecords(records, deliveries) {
  const attemptsByOver = new Map();
  for (const delivery of deliveries ?? []) {
    attemptsByOver.set(
      delivery.overNumber,
      Math.max(
        attemptsByOver.get(delivery.overNumber) ?? 0,
        delivery.attemptNumber,
      ),
    );
  }

  return Object.fromEntries(
    (records ?? []).map((record) => [
      record.overNumber,
      {
        overNumber: record.overNumber,
        bowlerId: record.bowlerId,
        legalBalls: record.legalBalls,
        teamRuns: record.teamRuns,
        bowlerRuns: record.bowlerRuns,
        attempts: attemptsByOver.get(record.overNumber) ?? 0,
        completed: record.completed,
        isMaiden: record.isMaiden,
      },
    ]),
  );
}

export function mapPersistedSimulatorState(match, cycle, innings) {
  if (!match || !cycle || !innings) {
    throw new SimulatorStateError(
      "Active match, cycle and innings are required.",
      "ACTIVE_STATE_NOT_FOUND",
    );
  }

  const participatingPlayers = mapParticipatingPlayers(cycle.players);
  const battingLineup = participatingPlayers
    .filter(
      (player) =>
        player.teamId === innings.battingTeamId && player.isPlaying !== false,
    )
    .sort(
      (left, right) =>
        (left.battingPosition ?? 99) - (right.battingPosition ?? 99),
    )
    .map((player) => player.id);

  const battingStats = mapBattingStats(innings.battingStats);
  const dismissedPlayerIds = (innings.battingStats ?? [])
    .filter((record) => record.dismissed)
    .map((record) => record.playerId);
  const retiredPlayerIds = (innings.retirements ?? [])
    .filter((record) => !record.returnedAt)
    .map((record) => record.playerId);
  const battedPlayerIds = [
    ...new Set([
      innings.currentStrikerId,
      innings.currentNonStrikerId,
      ...(innings.battingStats ?? [])
        .filter(
          (record) => record.dismissed || record.ballsFaced > 0,
        )
        .map((record) => record.playerId),
    ]),
  ].filter(Boolean);

  const overRecords = mapOverRecords(
    innings.overRecords,
    innings.deliveries,
  );
  const lastCompletedOver = Object.values(overRecords)
    .filter((over) => over.completed)
    .sort((left, right) => right.overNumber - left.overNumber)[0];

  return {
    id: innings.id,
    matchId: match.id,
    publicId: match.publicId,
    cycleId: cycle.id,
    cycleNumber: cycle.cycleNumber,
    homeTeamId: cycle.homeTeamId,
    awayTeamId: cycle.awayTeamId,
    inningsNumber: innings.inningsNumber,
    battingTeamId: innings.battingTeamId,
    bowlingTeamId: innings.bowlingTeamId,
    status: innings.status,
    runs: innings.runs,
    wickets: innings.wickets,
    legalBalls: innings.legalBalls,
    target: innings.target,
    currentStrikerId: innings.currentStrikerId,
    currentNonStrikerId: innings.currentNonStrikerId,
    currentBowlerId: innings.currentBowlerId,
    freeHitPending: innings.freeHitPending,
    lastCompletedOverBowlerId: lastCompletedOver?.bowlerId ?? null,
    version: innings.version,
    participatingPlayers,
    battingLineup,
    battedPlayerIds,
    dismissedPlayerIds,
    retiredPlayerIds,
    battingStats,
    bowlingStats: mapBowlingStats(innings.bowlingStats),
    fieldingStats: mapFieldingStats(innings.fieldingStats),
    overRecords,
  };
}

export async function loadSimulatorState(publicId, db = prisma) {
  if (typeof publicId !== "string" || !publicId.trim()) {
    throw new SimulatorStateError(
      "Public match ID is required.",
      "INVALID_PUBLIC_MATCH_ID",
    );
  }

  const match = await db.match.findUnique({
    where: { publicId: publicId.trim().toLowerCase() },
    include: {
      cycles: {
        where: { status: "LIVE" },
        orderBy: { cycleNumber: "desc" },
        take: 1,
        include: {
          players: { include: { player: true } },
          innings: {
            where: {
              status: { in: ["NOT_STARTED", "LIVE", "COMPLETED"] },
            },
            orderBy: { inningsNumber: "desc" },
            include: {
              battingStats: true,
              bowlingStats: true,
              fieldingStats: true,
              overRecords: true,
              retirements: true,
              deliveries: {
                orderBy: { seq: "asc" },
                select: { overNumber: true, attemptNumber: true },
              },
            },
          },
        },
      },
    },
  });

  const cycle = match?.cycles?.[0];
  const innings = cycle?.innings?.[0];
  if (!match || !cycle || !innings) {
    throw new SimulatorStateError(
      "The configured public match has no active cycle or innings.",
      "ACTIVE_STATE_NOT_FOUND",
      { publicId },
    );
  }
  return mapPersistedSimulatorState(match, cycle, innings);
}

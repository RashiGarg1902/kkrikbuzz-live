import prisma from "../../../lib/prisma.js";
import { applyDelivery, createInnings } from "../../cricket/index.js";
import { upsertBattingStats } from "../repositories/battingStats.repository.js";
import { upsertBowlingStats } from "../repositories/bowlingStats.repository.js";
import { upsertFieldingStats } from "../repositories/fieldingStats.repository.js";
import { upsertOverRecord } from "../repositories/overRecord.repository.js";

export async function applyStatisticsDeltas(tx, inningsId, engineInnings) {
  for (const [playerId, stats] of Object.entries(
    engineInnings.battingStats ?? {},
  )) {
    await upsertBattingStats(tx, inningsId, playerId, {
      runs: stats.runs,
      ballsFaced: stats.ballsFaced,
      fours: stats.fours,
      sixes: stats.sixes,
      dismissed: stats.dismissed,
      dismissalStatus: stats.dismissalStatus,
      dismissalType: stats.dismissalType,
      primaryFielderId: stats.primaryFielderId,
      assistingFielderId: stats.assistingFielderId,
    });
  }

  for (const [playerId, stats] of Object.entries(
    engineInnings.bowlingStats ?? {},
  )) {
    await upsertBowlingStats(tx, inningsId, playerId, stats);
  }

  for (const [playerId, stats] of Object.entries(
    engineInnings.fieldingStats ?? {},
  )) {
    await upsertFieldingStats(tx, inningsId, playerId, stats);
  }

  for (const [overNumber, over] of Object.entries(
    engineInnings.overRecords ?? {},
  )) {
    await upsertOverRecord(tx, inningsId, Number(overNumber), over);
  }
}

function normalizeStatsForPersistence(engineInnings) {
  return engineInnings;
}

async function removeStaleProjections(tx, inningsId, engineInnings) {
  const projections = [
    ["battingStats", "playerId", Object.keys(engineInnings.battingStats ?? {})],
    ["bowlingStats", "playerId", Object.keys(engineInnings.bowlingStats ?? {})],
    ["fieldingStats", "playerId", Object.keys(engineInnings.fieldingStats ?? {})],
    [
      "overRecord",
      "overNumber",
      Object.keys(engineInnings.overRecords ?? {}).map(Number),
    ],
  ];

  for (const [model, key, expectedValues] of projections) {
    const where = { inningsId };
    if (expectedValues.length > 0) {
      where[key] = { notIn: expectedValues };
    }
    await tx[model].deleteMany({ where });
  }
}

export async function reconcileInningsStatistics(inningsId, db = prisma) {
  return db.$transaction(async (tx) => {
    if (typeof tx.$queryRaw === "function") {
      await tx.$queryRaw`
        SELECT "id"
        FROM "Innings"
        WHERE "id" = ${inningsId}
        FOR UPDATE
      `;
    }
    const innings = await tx.innings.findUnique({
      where: { id: inningsId },
      include: {
        cycle: { include: { players: { include: { player: true } } } },
        battingTeam: true,
        bowlingTeam: true,
      },
    });

    if (!innings) throw new Error(`Innings ${inningsId} not found.`);

    const participatingPlayers = innings.cycle.players.map((entry) => ({
      id: entry.playerId,
      playerId: entry.playerId,
      teamId: entry.teamId,
      isPlaying: entry.isPlaying,
      battingPosition: entry.battingPosition,
    }));

    const battingLineup = innings.cycle.players
      .filter(
        (entry) => entry.teamId === innings.battingTeamId && entry.isPlaying,
      )
      .sort((a, b) => (a.battingPosition ?? 99) - (b.battingPosition ?? 99))
      .map((entry) => entry.playerId);

    let state = createInnings({
      inningsNumber: innings.inningsNumber,
      battingTeamId: innings.battingTeamId,
      bowlingTeamId: innings.bowlingTeamId,
      target: innings.target,
      strikerId: battingLineup[0],
      nonStrikerId: battingLineup[1],
      participatingPlayers,
      battingLineup,
    });

    const deliveries = await tx.delivery.findMany({
      where: { inningsId },
      orderBy: [{ seq: "asc" }],
      include: { extras: true, dismissals: true },
    });

    for (const delivery of deliveries) {
      const dismissalRecord = delivery.dismissals[0];
      const dismissal = dismissalRecord
        ? {
            dismissedPlayerId: dismissalRecord.dismissedPlayerId,
            type: dismissalRecord.type,
            primaryFielderId: dismissalRecord.primaryFielderId,
            assistingFielderId: dismissalRecord.assistingFielderId,
          }
        : null;

      const replayCommand = {
        strikerId: delivery.strikerId,
        nonStrikerId: delivery.nonStrikerId,
        bowlerId: delivery.bowlerId,
        batterRuns: delivery.batterRuns,
        extras: delivery.extras.map((extra) => ({
          type: extra.type,
          runs: extra.runs,
        })),
        dismissal,
      };
      if (dismissalRecord?.incidentContext) {
        replayCommand.incident = dismissalRecord.incidentContext;
      }

      const result = applyDelivery(state, replayCommand);
      state = result.innings;
    }

    await removeStaleProjections(tx, inningsId, state);
    await applyStatisticsDeltas(
      tx,
      inningsId,
      normalizeStatsForPersistence(state),
    );
    return {
      inningsId,
      deliveriesReplayed: deliveries.length,
      projectionsUpdated: true,
    };
  });
}

export async function rebuildInningsStatistics(inningsId, db = prisma) {
  return reconcileInningsStatistics(inningsId, db);
}

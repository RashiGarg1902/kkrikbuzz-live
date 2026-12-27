export async function upsertFieldingStats(tx, inningsId, playerId, stats) {
  return tx.fieldingStats.upsert({
    where: { inningsId_playerId: { inningsId, playerId } },
    update: {
      catches: stats.catches,
      runOuts: stats.runOuts,
      stumpings: stats.stumpings,
    },
    create: {
      inningsId,
      playerId,
      catches: stats.catches,
      runOuts: stats.runOuts,
      stumpings: stats.stumpings,
    },
  });
}

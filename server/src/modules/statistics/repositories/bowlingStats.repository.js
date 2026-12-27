export async function upsertBowlingStats(tx, inningsId, playerId, stats) {
  return tx.bowlingStats.upsert({
    where: { inningsId_playerId: { inningsId, playerId } },
    update: {
      legalBalls: stats.legalBalls,
      runsConceded: stats.runsConceded,
      wickets: stats.wickets,
      wides: stats.wides,
      noBalls: stats.noBalls,
      maidens: stats.maidens,
    },
    create: {
      inningsId,
      playerId,
      legalBalls: stats.legalBalls,
      runsConceded: stats.runsConceded,
      wickets: stats.wickets,
      wides: stats.wides,
      noBalls: stats.noBalls,
      maidens: stats.maidens,
    },
  });
}

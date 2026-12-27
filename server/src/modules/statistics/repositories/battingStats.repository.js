export async function upsertBattingStats(tx, inningsId, playerId, stats) {
  return tx.battingStats.upsert({
    where: { inningsId_playerId: { inningsId, playerId } },
    update: {
      runs: stats.runs,
      ballsFaced: stats.ballsFaced,
      fours: stats.fours,
      sixes: stats.sixes,
      dismissed: stats.dismissed,
      dismissalStatus: stats.dismissalStatus,
      dismissalType: stats.dismissalType,
      primaryFielderId: stats.primaryFielderId,
      assistingFielderId: stats.assistingFielderId,
    },
    create: {
      inningsId,
      playerId,
      runs: stats.runs,
      ballsFaced: stats.ballsFaced,
      fours: stats.fours,
      sixes: stats.sixes,
      dismissed: stats.dismissed,
      dismissalStatus: stats.dismissalStatus,
      dismissalType: stats.dismissalType,
      primaryFielderId: stats.primaryFielderId,
      assistingFielderId: stats.assistingFielderId,
    },
  });
}

export async function upsertOverRecord(tx, inningsId, overNumber, over) {
  return tx.overRecord.upsert({
    where: { inningsId_overNumber: { inningsId, overNumber } },
    update: {
      bowlerId: over.bowlerId,
      legalBalls: over.legalBalls,
      teamRuns: over.teamRuns,
      bowlerRuns: over.bowlerRuns,
      completed: over.completed,
      isMaiden: over.isMaiden,
    },
    create: {
      inningsId,
      bowlerId: over.bowlerId,
      overNumber,
      legalBalls: over.legalBalls,
      teamRuns: over.teamRuns,
      bowlerRuns: over.bowlerRuns,
      completed: over.completed,
      isMaiden: over.isMaiden,
    },
  });
}

export function mergeDeliveryFeed(history, liveFrames) {
  const deliveries = new Map()

  for (const delivery of history) {
    deliveries.set(delivery.seq, {
      seq: delivery.seq,
      deliveryId: delivery.id,
      cycleId: delivery.cycleId,
      inningsId: delivery.inningsId,
      overNumber: delivery.overNumber,
      attemptNumber: delivery.attemptNumber,
      batterRuns: delivery.batterRuns,
      totalRuns: delivery.totalRuns,
      isLegal: delivery.isLegal,
      extras: delivery.extras,
      dismissal: delivery.dismissal,
      inningsNumber: delivery.inningsNumber,
      striker: delivery.striker,
      strikerId: delivery.strikerId,
      bowler: delivery.bowler,
      bowlerId: delivery.bowlerId,
      commentary: delivery.commentary,
      replay: false,
    })
  }

  for (const frame of liveFrames) {
    const existing = deliveries.get(frame.ballSeq)
    deliveries.set(frame.ballSeq, {
      ...existing,
      seq: frame.ballSeq,
      deliveryId: frame.deliveryId,
      cycleId: frame.cycleId ?? existing?.cycleId,
      inningsId: frame.inningsId ?? existing?.inningsId,
      overNumber: frame.delivery.overNumber,
      attemptNumber: frame.delivery.attemptNumber,
      batterRuns: frame.delivery.batterRuns,
      totalRuns: frame.delivery.totalRuns,
      isLegal: frame.delivery.isLegal,
      extras: frame.delivery.extras,
      dismissal: frame.delivery.dismissal,
      inningsNumber: existing?.inningsNumber ?? null,
      strikerId: frame.delivery.strikerId,
      striker: frame.delivery.striker ?? existing?.striker,
      bowlerId: frame.delivery.bowlerId,
      bowler: frame.delivery.bowler ?? existing?.bowler,
      replay: Boolean(frame.replay),
    })
  }

  return [...deliveries.values()].sort((a, b) => a.seq - b.seq)
}

export function groupDeliveriesByOver(deliveries) {
  const overs = []
  for (const delivery of deliveries) {
    const current = overs.at(-1)
    const previous = current?.at(-1)
    if (
      !previous ||
      previous.overNumber !== delivery.overNumber ||
      (previous.inningsId && delivery.inningsId && previous.inningsId !== delivery.inningsId) ||
      (previous.cycleId && delivery.cycleId && previous.cycleId !== delivery.cycleId)
    ) {
      overs.push([delivery])
    } else {
      current.push(delivery)
    }
  }
  return overs
}

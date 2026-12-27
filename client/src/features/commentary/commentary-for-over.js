export function commentaryForOver(deliveries, liveCommentary) {
  return deliveries
    .map((delivery) => {
      const live = liveCommentary.find((frame) => frame.deliverySeq === delivery.seq)
      const content = live?.content ?? delivery.commentary?.content
      return content ? { seq: delivery.seq, content } : null
    })
    .filter(Boolean)
    .reverse()
}

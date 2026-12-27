export class OrderedDispatchOverflowError extends Error {
  constructor(matchId) {
    super(`Ordered dispatch queue limit reached for match ${matchId}.`);
    this.name = "OrderedDispatchOverflowError";
    this.code = "DISPATCH_QUEUE_LIMIT";
    this.matchId = matchId;
  }
}

export function createOrderedDispatchQueue({
  dispatch,
  maxPendingPerMatch = 1000,
  maxPendingBytesPerMatch = 4 * 1024 * 1024,
  onOverflow,
}) {
  if (typeof dispatch !== "function") {
    throw new TypeError("An ordered dispatch function is required.");
  }

  const queues = new Map();

  function enqueue(matchId, item, byteSize = 0) {
    let queue = queues.get(matchId);
    if (!queue) {
      queue = {
        tail: Promise.resolve(),
        pendingCount: 0,
        pendingBytes: 0,
      };
      queues.set(matchId, queue);
    }

    if (
      queue.pendingCount >= maxPendingPerMatch ||
      queue.pendingBytes + byteSize > maxPendingBytesPerMatch
    ) {
      onOverflow?.(matchId);
      throw new OrderedDispatchOverflowError(matchId);
    }

    queue.pendingCount += 1;
    queue.pendingBytes += byteSize;

    const task = queue.tail
      .catch(() => undefined)
      .then(() => dispatch(item));
    queue.tail = task.catch(() => undefined);

    return task.finally(() => {
      queue.pendingCount -= 1;
      queue.pendingBytes -= byteSize;
      if (queue.pendingCount === 0) queues.delete(matchId);
    });
  }

  return {
    enqueue,
    getPendingCount: (matchId) => queues.get(matchId)?.pendingCount ?? 0,
  };
}

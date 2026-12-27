export function createAbortableDelay(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

export async function runDeliveryLoop({
  runOnce,
  cadenceMs,
  shouldContinue,
  signal,
  wait = createAbortableDelay,
  onError,
}) {
  while (shouldContinue()) {
    let delayMs = cadenceMs;
    try {
      const outcome = await runOnce();
      if (outcome?.terminal) return;
      delayMs = outcome?.delayMs ?? cadenceMs;
    } catch (error) {
      onError?.(error);
      if (
        error?.code === "LEASE_LOST" ||
        error?.code === "PROPOSAL_RECOVERY_EXHAUSTED"
      ) {
        return;
      }
    }
    if (!shouldContinue() || signal?.aborted) return;
    await wait(delayMs, signal);
  }
}

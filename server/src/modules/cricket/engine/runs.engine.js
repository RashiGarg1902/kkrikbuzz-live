import { MAX_BATTER_RUNS_PER_DELIVERY } from "../validators/delivery.schema.js";
import { calculateExtras } from "./extras.engine.js";

export function calculateBatterRuns(batterRuns) {
  if (
    !Number.isSafeInteger(batterRuns) ||
    batterRuns < 0 ||
    batterRuns > MAX_BATTER_RUNS_PER_DELIVERY
  ) {
    throw new RangeError(
      `batterRuns must be an integer from 0 through ${MAX_BATTER_RUNS_PER_DELIVERY}.`,
    );
  }

  return batterRuns;
}

export function calculateDeliveryRuns({ batterRuns, extras = [] }) {
  const batter = calculateBatterRuns(batterRuns);
  const extrasBreakdown = calculateExtras(extras);
  const totalRuns = batter + extrasBreakdown.totalExtraRuns;
  if (!Number.isSafeInteger(totalRuns)) {
    throw new RangeError("Total delivery runs exceed the safe integer range.");
  }

  return {
    batterRuns: batter,
    ...extrasBreakdown,
    totalRuns,
  };
}

export function isLegalDelivery(extras = []) {
  const { wideRuns, noBallRuns } = calculateExtras(extras);
  return wideRuns === 0 && noBallRuns === 0;
}

import { EXTRA_TYPES } from "../constants/rules.js";

const SCORING_EXTRA_TYPES = [
  EXTRA_TYPES.WIDE,
  EXTRA_TYPES.NO_BALL,
  EXTRA_TYPES.BYE,
  EXTRA_TYPES.LEG_BYE,
  EXTRA_TYPES.PENALTY,
  EXTRA_TYPES.NONE,
];

export function normalizeExtras(extras = []) {
  if (!Array.isArray(extras)) {
    throw new TypeError("extras must be an array.");
  }

  if (extras.some((extra) => extra?.type === EXTRA_TYPES.NO_BALL)) {
    return extras.filter((extra) => extra?.type !== EXTRA_TYPES.WIDE);
  }

  return extras;
}

export function calculateExtras(extras = []) {
  extras = normalizeExtras(extras);

  const byType = Object.fromEntries(
    SCORING_EXTRA_TYPES.map((type) => [type, 0]),
  );

  for (const extra of extras) {
    if (!extra || !Object.hasOwn(byType, extra.type)) {
      throw new TypeError(`Unsupported extra type: ${extra?.type}`);
    }

    if (!Number.isSafeInteger(extra.runs) || extra.runs < 0) {
      throw new RangeError("Extra runs must be a non-negative safe integer.");
    }

    byType[extra.type] += extra.runs;
    if (!Number.isSafeInteger(byType[extra.type])) {
      throw new RangeError(
        "Total runs for an extra type exceed the safe range.",
      );
    }
  }

  const totalExtraRuns = Object.entries(byType)
    .filter(([type]) => type !== EXTRA_TYPES.NONE)
    .reduce((total, [, runs]) => total + runs, 0);
  if (!Number.isSafeInteger(totalExtraRuns)) {
    throw new RangeError("Total extra runs exceed the safe integer range.");
  }

  return {
    byType,
    wideRuns: byType[EXTRA_TYPES.WIDE],
    noBallRuns: byType[EXTRA_TYPES.NO_BALL],
    byeRuns: byType[EXTRA_TYPES.BYE],
    legByeRuns: byType[EXTRA_TYPES.LEG_BYE],
    penaltyRuns: byType[EXTRA_TYPES.PENALTY],
    noneRuns: byType[EXTRA_TYPES.NONE],
    totalExtraRuns,
  };
}

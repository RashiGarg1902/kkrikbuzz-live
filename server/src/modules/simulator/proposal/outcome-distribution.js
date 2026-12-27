export class ProbabilityProfileError extends Error {
  constructor(message) {
    super(message);
    this.name = "ProbabilityProfileError";
    this.code = "INVALID_PROBABILITY_PROFILE";
  }
}

function normalizeEntries(entries, label) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new ProbabilityProfileError(`${label} must be a non-empty array.`);
  }

  const normalized = entries.map((entry) => {
    if (!entry || typeof entry !== "object") {
      throw new ProbabilityProfileError(`${label} contains an invalid entry.`);
    }
    const weight = Number(entry.weight);
    if (!Number.isFinite(weight) || weight <= 0) {
      throw new ProbabilityProfileError(
        `${label} weights must be positive finite numbers.`,
      );
    }
    return { value: entry.value, weight };
  });

  if (normalized.reduce((sum, entry) => sum + entry.weight, 0) <= 0) {
    throw new ProbabilityProfileError(`${label} weights must have a sum.`);
  }
  return normalized;
}

export function validateProbabilityProfile(profile) {
  if (!profile || typeof profile !== "object") {
    throw new ProbabilityProfileError("Probability profile is required.");
  }

  const normalized = {
    batterRuns: normalizeEntries(profile.batterRuns, "batterRuns"),
    extras: normalizeEntries(profile.extras, "extras"),
    dismissals: normalizeEntries(profile.dismissals, "dismissals"),
  };

  for (const entry of normalized.batterRuns) {
    if (
      !Number.isSafeInteger(entry.value) ||
      entry.value < 0 ||
      entry.value > 6
    ) {
      throw new ProbabilityProfileError(
        "batterRuns values must be integers from 0 through 6.",
      );
    }
  }
  for (const entry of normalized.extras) {
    if (!Array.isArray(entry.value)) {
      throw new ProbabilityProfileError("extras values must be arrays.");
    }
  }
  return normalized;
}

function selectWeighted(entries, rng) {
  const random = rng();
  if (!Number.isFinite(random) || random < 0 || random >= 1) {
    throw new ProbabilityProfileError("Random source must return a value in [0, 1).");
  }

  const total = entries.reduce((sum, entry) => sum + entry.weight, 0);
  let cursor = random * total;
  for (const entry of entries) {
    cursor -= entry.weight;
    if (cursor < 0) return entry.value;
  }
  return entries.at(-1).value;
}

function clone(value) {
  return value === null ? null : JSON.parse(JSON.stringify(value));
}

export function drawDeliveryOutcome(profile, rng = Math.random) {
  const normalized = validateProbabilityProfile(profile);
  return {
    batterRuns: selectWeighted(normalized.batterRuns, rng),
    extras: clone(selectWeighted(normalized.extras, rng)),
    dismissal: clone(selectWeighted(normalized.dismissals, rng)),
  };
}

import { config as appConfig } from "../../../config/index.js";

const DEFAULT_CADENCE_MS = 3000;
const DEFAULT_OVER_INTERVAL_MS = 15000;
const DEFAULT_LEASE_DURATION_MS = 30000;
const DEFAULT_LEASE_RENEW_INTERVAL_MS = 10000;

export const DEFAULT_PROBABILITY_PROFILE = Object.freeze({
  batterRuns: [
    { value: 0, weight: 30 },
    { value: 1, weight: 28 },
    { value: 2, weight: 12 },
    { value: 3, weight: 2 },
    { value: 4, weight: 20 },
    { value: 6, weight: 8 },
  ],
  extras: [
    { value: [], weight: 94 },
    { value: [{ type: "WIDE", runs: 1 }], weight: 3 },
    { value: [{ type: "NO_BALL", runs: 1 }], weight: 1 },
    { value: [{ type: "BYE", runs: 1 }], weight: 1 },
    { value: [{ type: "LEG_BYE", runs: 1 }], weight: 1 },
  ],
  dismissals: [
    { value: null, weight: 97 },
    { value: { type: "BOWLED" }, weight: 1 },
    { value: { type: "CAUGHT" }, weight: 1 },
    { value: { type: "LBW" }, weight: 1 },
  ],
});

function parsePositiveInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function parseBoolean(value) {
  return typeof value === "string" && value.trim().toLowerCase() === "true";
}

export function loadSimulatorConfig(env) {
  if (env?.enabled !== undefined && env?.cadenceMs !== undefined) {
    return Object.freeze({
      ...env,
      probabilityProfile:
        env.probabilityProfile ?? DEFAULT_PROBABILITY_PROFILE,
    });
  }

  if (env === undefined) {
    return appConfig.simulator.probabilityProfile
      ? { ...appConfig.simulator, probabilityProfile: appConfig.simulator.probabilityProfile }
      : { ...appConfig.simulator, probabilityProfile: DEFAULT_PROBABILITY_PROFILE };
  }

  let probabilityProfile = DEFAULT_PROBABILITY_PROFILE;
  if (env.SIMULATOR_PROBABILITY_PROFILE) {
    probabilityProfile = JSON.parse(env.SIMULATOR_PROBABILITY_PROFILE);
  }

  return {
    enabled: parseBoolean(env.SIMULATOR_ENABLED),
    publicMatchId:
      env.SIMULATOR_PUBLIC_MATCH_ID || env.PUBLIC_MATCH_ID || "demo",
    cadenceMs: parsePositiveInteger(
      env.SIMULATOR_CADENCE_MS,
      DEFAULT_CADENCE_MS,
    ),
    overIntervalMs: parsePositiveInteger(
      env.SIMULATOR_OVER_INTERVAL_MS,
      DEFAULT_OVER_INTERVAL_MS,
    ),
    probabilityProfile,
    ownerId: env.SIMULATOR_OWNER_ID || null,
    leaseDurationMs: parsePositiveInteger(
      env.SIMULATOR_LEASE_DURATION_MS,
      DEFAULT_LEASE_DURATION_MS,
    ),
    leaseRenewIntervalMs: parsePositiveInteger(
      env.SIMULATOR_LEASE_RENEW_INTERVAL_MS,
      DEFAULT_LEASE_RENEW_INTERVAL_MS,
    ),
  };
}

import "dotenv/config";

export class ConfigValidationError extends Error {
  constructor(variableName, reason) {
    super(`Invalid configuration: ${variableName} ${reason}`);
    this.name = "ConfigValidationError";
    this.variableName = variableName;
  }
}

function isPresent(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function requireValue(env, variableName) {
  const value = env[variableName];
  if (!isPresent(value)) {
    throw new ConfigValidationError(variableName, "is required");
  }
  return value.trim();
}

function parseNodeEnv(value = "development") {
  if (value === undefined || String(value).trim() === "") {
    return "development";
  }
  const nodeEnv = String(value).trim().toLowerCase();
  if (!["development", "test", "production"].includes(nodeEnv)) {
    throw new ConfigValidationError(
      "NODE_ENV",
      "must be development, test, or production",
    );
  }
  return nodeEnv;
}

function parsePort(value) {
  if (value === undefined || value === "") {
    return 5000;
  }
  if (!/^\d+$/.test(String(value).trim())) {
    throw new ConfigValidationError("PORT", "must be an integer from 1 to 65535");
  }
  const port = Number(value);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new ConfigValidationError("PORT", "must be an integer from 1 to 65535");
  }
  return port;
}

function parsePositiveInteger(env, variableName, fallback, { required = false } = {}) {
  const raw = env[variableName];
  if (raw === undefined || raw === "") {
    if (required) {
      throw new ConfigValidationError(variableName, "is required");
    }
    return fallback;
  }
  if (!/^\d+$/.test(String(raw).trim())) {
    throw new ConfigValidationError(variableName, "must be a positive integer");
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new ConfigValidationError(variableName, "must be a positive integer");
  }
  return parsed;
}

function parseModerationTimeout(env) {
  const timeoutMs = parsePositiveInteger(env, "MODERATION_TIMEOUT_MS", 5000);
  if (timeoutMs > 60_000) {
    throw new ConfigValidationError("MODERATION_TIMEOUT_MS", "must not exceed 60000");
  }
  return timeoutMs;
}

function parseAITimeout(env) {
  const timeoutMs = parsePositiveInteger(
    env,
    "AI_TIMEOUT_MS",
    parsePositiveInteger(env, "OPENAI_TIMEOUT_MS", 15000),
  );
  if (timeoutMs > 60_000) {
    throw new ConfigValidationError("AI_TIMEOUT_MS", "must not exceed 60000");
  }
  return timeoutMs;
}

function parseAIModel(env) {
  const model = env.AI_MODEL?.trim() || env.OPENAI_MODEL?.trim();
  return isPresent(model) ? model : "gpt-4o-mini";
}

function parseBcryptRounds(env) {
  const raw = env.BCRYPT_ROUNDS;
  if (raw === undefined || raw === "") {
    return 12;
  }
  if (!/^\d+$/.test(String(raw).trim())) {
    throw new ConfigValidationError(
      "BCRYPT_ROUNDS",
      "must be an integer from 4 to 31",
    );
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 4 || parsed > 31) {
    throw new ConfigValidationError(
      "BCRYPT_ROUNDS",
      "must be an integer from 4 to 31",
    );
  }
  return parsed;
}

function parsePasswordMaxBytes(env) {
  const raw = env.PASSWORD_MAX_BYTES;
  if (raw === undefined || raw === "") {
    return 72;
  }
  if (!/^\d+$/.test(String(raw).trim())) {
    throw new ConfigValidationError(
      "PASSWORD_MAX_BYTES",
      "must be an integer from 1 to 72",
    );
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 72) {
    throw new ConfigValidationError(
      "PASSWORD_MAX_BYTES",
      "must be an integer from 1 to 72",
    );
  }
  return parsed;
}

function parseJwtExpirySeconds(env) {
  const raw = env.JWT_EXPIRES_IN_SECONDS;
  if (raw === undefined || raw === "") {
    return 3600;
  }
  if (!/^\d+$/.test(String(raw).trim())) {
    throw new ConfigValidationError(
      "JWT_EXPIRES_IN_SECONDS",
      "must be a positive integer",
    );
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new ConfigValidationError(
      "JWT_EXPIRES_IN_SECONDS",
      "must be a positive integer",
    );
  }
  return parsed;
}

function parseBoolean(env, variableName, fallback = false) {
  const raw = env[variableName];
  if (raw === undefined || raw === "") {
    return fallback;
  }
  const value = String(raw).trim().toLowerCase();
  if (!["true", "false"].includes(value)) {
    throw new ConfigValidationError(variableName, "must be true or false");
  }
  return value === "true";
}

function parseLogLevel(value = "info") {
  const logLevel = String(value).trim().toLowerCase();
  if (!["debug", "info", "warn", "error"].includes(logLevel)) {
    throw new ConfigValidationError(
      "LOG_LEVEL",
      "must be debug, info, warn, or error",
    );
  }
  return logLevel;
}

function parseProbabilityProfile(env) {
  const raw = env.SIMULATOR_PROBABILITY_PROFILE;
  if (!raw) {
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new ConfigValidationError(
      "SIMULATOR_PROBABILITY_PROFILE",
      "must be valid JSON",
    );
  }
}

function parseAllowedOrigins(env, nodeEnv) {
  const raw = env.CORS_ALLOWED_ORIGINS?.trim();
  if (!raw) {
    if (nodeEnv === "production") {
      throw new ConfigValidationError(
        "CORS_ALLOWED_ORIGINS",
        "is required in production",
      );
    }
    return [];
  }

  const origins = [...new Set(raw.split(",").map((origin) => origin.trim()).filter(Boolean))];
  for (const origin of origins) {
    try {
      const parsed = new URL(origin);
      if (
        !["http:", "https:"].includes(parsed.protocol) ||
        parsed.pathname !== "/" ||
        parsed.search ||
        parsed.hash ||
        parsed.username ||
        parsed.password
      ) {
        throw new Error("invalid origin");
      }
    } catch {
      throw new ConfigValidationError(
        "CORS_ALLOWED_ORIGINS",
        "must contain comma-separated valid HTTP(S) origins",
      );
    }
  }
  return origins;
}

export function loadConfig(env = process.env) {
  const nodeEnv = parseNodeEnv(env.NODE_ENV);
  const databaseUrl = requireValue(env, "DATABASE_URL");
  try {
    const parsedDatabaseUrl = new URL(databaseUrl);
    if (!["postgres:", "postgresql:"].includes(parsedDatabaseUrl.protocol)) {
      throw new Error("unsupported protocol");
    }
  } catch {
    throw new ConfigValidationError(
      "DATABASE_URL",
      "must be a valid PostgreSQL connection URL",
    );
  }
  const port = parsePort(env.PORT);
  const testDatabaseUrl = env.TEST_DATABASE_URL?.trim() || null;
  if (testDatabaseUrl) {
    try {
      const parsedTestDatabaseUrl = new URL(testDatabaseUrl);
      if (!["postgres:", "postgresql:"].includes(parsedTestDatabaseUrl.protocol)) {
        throw new Error("unsupported protocol");
      }
    } catch {
      throw new ConfigValidationError(
        "TEST_DATABASE_URL",
        "must be a valid PostgreSQL connection URL",
      );
    }
  }
  const jwtSecret = isPresent(env.JWT_SECRET)
    ? env.JWT_SECRET.trim()
    : null;
  if (!jwtSecret) {
    throw new ConfigValidationError("JWT_SECRET", "is required");
  }
  if (jwtSecret.length < 32) {
    throw new ConfigValidationError(
      "JWT_SECRET",
      "must be at least 32 characters",
    );
  }
  const corsAllowedOrigins = parseAllowedOrigins(env, nodeEnv);

  const config = {
    nodeEnv,
    port,
    databaseUrl,
    testDatabaseUrl,
    logLevel: parseLogLevel(env.LOG_LEVEL),
    cors: {
      allowedOrigins: corsAllowedOrigins,
    },
    moderation: {
      apiKey: isPresent(env.OPENAI_API_KEY) ? env.OPENAI_API_KEY.trim() : null,
      timeoutMs: parseModerationTimeout(env),
    },
    ai: {
      apiKey: isPresent(env.OPENAI_API_KEY) ? env.OPENAI_API_KEY.trim() : null,
      timeoutMs: parseAITimeout(env),
      model: parseAIModel(env),
      baseUrl: isPresent(env.OPENAI_BASE_URL)
        ? env.OPENAI_BASE_URL.trim().replace(/\/$/, "")
        : "https://api.openai.com/v1",
      commentaryMaxLength: parsePositiveInteger(
        env,
        "COMMENTARY_MAX_LENGTH",
        200,
      ),
      maxRetries: parsePositiveInteger(env, "AI_MAX_RETRIES", 3),
      askRateLimitPerMinute: parsePositiveInteger(
        env,
        "ASK_RATE_LIMIT_PER_MINUTE",
        30,
      ),
    },
    auth: {
      bcryptRounds: parseBcryptRounds(env),
      passwordMaxBytes: parsePasswordMaxBytes(env),
      jwtSecret,
      jwtExpiresInSeconds: parseJwtExpirySeconds(env),
      jwtAlgorithm: "HS256",
    },
    simulator: {
      enabled: parseBoolean(env, "SIMULATOR_ENABLED"),
      publicMatchId:
        env.SIMULATOR_PUBLIC_MATCH_ID?.trim() ||
        env.PUBLIC_MATCH_ID?.trim() ||
        "demo",
      cadenceMs: parsePositiveInteger(env, "SIMULATOR_CADENCE_MS", 3000),
      overIntervalMs: parsePositiveInteger(env, "SIMULATOR_OVER_INTERVAL_MS", 15000),
      probabilityProfile: parseProbabilityProfile(env),
      ownerId: env.SIMULATOR_OWNER_ID?.trim() || null,
      leaseDurationMs: parsePositiveInteger(
        env,
        "SIMULATOR_LEASE_DURATION_MS",
        30000,
      ),
      leaseRenewIntervalMs: parsePositiveInteger(
        env,
        "SIMULATOR_LEASE_RENEW_INTERVAL_MS",
        10000,
      ),
    },
  };

  return deepFreeze(config);
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) {
    return value;
  }
  for (const nested of Object.values(value)) {
    deepFreeze(nested);
  }
  return Object.freeze(value);
}

export const config = loadConfig();

export default config;

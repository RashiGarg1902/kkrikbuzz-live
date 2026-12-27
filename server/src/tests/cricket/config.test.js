import test from "node:test";
import assert from "node:assert/strict";

import {
  ConfigValidationError,
  loadConfig,
} from "../../config/index.js";

test("configuration loads typed environment values", () => {
  const config = loadConfig({
    NODE_ENV: "test",
    PORT: "6123",
    DATABASE_URL: "postgresql://user:password@localhost:5432/test",
    TEST_DATABASE_URL: "postgresql://user:password@localhost:5432/krikbuzz_test",
    LOG_LEVEL: "warn",
    JWT_SECRET: "test-secret-key-with-at-least-32-characters",
    JWT_EXPIRES_IN_SECONDS: "7200",
    OPENAI_API_KEY: " test-provider-key ",
    MODERATION_TIMEOUT_MS: "1000",
    SIMULATOR_ENABLED: "true",
    SIMULATOR_CADENCE_MS: "250",
    SIMULATOR_OVER_INTERVAL_MS: "12000",
  });

  assert.equal(config.nodeEnv, "test");
  assert.equal(config.port, 6123);
  assert.equal(config.logLevel, "warn");
  assert.equal(
    config.testDatabaseUrl,
    "postgresql://user:password@localhost:5432/krikbuzz_test",
  );
  assert.equal(config.simulator.enabled, true);
  assert.equal(config.simulator.cadenceMs, 250);
  assert.equal(config.simulator.overIntervalMs, 12000);
  assert.equal(config.auth.bcryptRounds, 12);
  assert.equal(config.auth.passwordMaxBytes, 72);
  assert.equal(config.auth.jwtExpiresInSeconds, 7200);
  assert.equal(config.moderation.apiKey, "test-provider-key");
  assert.equal(config.moderation.timeoutMs, 1000);
  assert.equal(config.ai.askRateLimitPerMinute, 30);
  assert.equal(config.ai.timeoutMs, 15000);
  assert.equal(Object.isFrozen(config.moderation), true);
  assert.equal(Object.isFrozen(config), true);
  assert.equal(Object.isFrozen(config.simulator), true);
});

test("configuration applies safe non-secret defaults", () => {
  const config = loadConfig({
    DATABASE_URL: "postgresql://user:password@localhost:5432/dev",
    JWT_SECRET: "test-secret-key-with-at-least-32-characters",
  });

  assert.equal(config.nodeEnv, "development");
  assert.equal(config.port, 5000);
  assert.equal(config.simulator.enabled, false);
  assert.equal(config.simulator.publicMatchId, "demo");
  assert.equal(config.simulator.overIntervalMs, 15000);
  assert.equal(config.moderation.apiKey, null);
  assert.equal(config.moderation.timeoutMs, 5000);
});

test("configuration validates the production CORS allowlist", () => {
  const base = {
    NODE_ENV: "production",
    DATABASE_URL: "postgresql://user:password@localhost:5432/dev",
    JWT_SECRET: "test-secret-key-with-at-least-32-characters",
  };

  assert.throws(
    () => loadConfig(base),
    (error) =>
      error instanceof ConfigValidationError &&
      error.variableName === "CORS_ALLOWED_ORIGINS",
  );

  const config = loadConfig({
    ...base,
    CORS_ALLOWED_ORIGINS: "https://app.example.com, https://admin.example.com",
  });
  assert.deepEqual(config.cors.allowedOrigins, [
    "https://app.example.com",
    "https://admin.example.com",
  ]);

  for (const origin of [
    "https://app.example.com/path",
    "https://app.example.com?tenant=one",
    "https://user@app.example.com",
  ]) {
    assert.throws(
      () => loadConfig({ ...base, CORS_ALLOWED_ORIGINS: origin }),
      (error) =>
        error instanceof ConfigValidationError &&
        error.variableName === "CORS_ALLOWED_ORIGINS",
    );
  }
});

test("configuration rejects invalid moderation timeouts", () => {
  const base = {
    DATABASE_URL: "postgresql://user:password@localhost:5432/dev",
    JWT_SECRET: "test-secret-key-with-at-least-32-characters",
  };
  for (const timeout of ["0", "60001", "invalid"]) {
    assert.throws(
      () => loadConfig({ ...base, MODERATION_TIMEOUT_MS: timeout }),
      (error) =>
        error instanceof ConfigValidationError &&
        error.variableName === "MODERATION_TIMEOUT_MS",
    );
  }
});

test("configuration rejects missing database URL", () => {
  assert.throws(
    () => loadConfig({}),
    (error) =>
      error instanceof ConfigValidationError &&
      error.variableName === "DATABASE_URL",
  );
});

test("configuration rejects invalid port and database URL", () => {
  assert.throws(
    () =>
      loadConfig({
        PORT: "70000",
        DATABASE_URL: "postgresql://user:password@localhost:5432/dev",
        JWT_SECRET: "test-secret-key-with-at-least-32-characters",
      }),
    (error) =>
      error instanceof ConfigValidationError &&
      error.variableName === "PORT",
  );

  assert.throws(
    () =>
      loadConfig({
        DATABASE_URL: "not-a-postgres-url",
      }),
    (error) =>
      error instanceof ConfigValidationError &&
      error.variableName === "DATABASE_URL",
  );
});

test("configuration rejects missing or weak JWT signing secrets", () => {
  const base = {
    DATABASE_URL: "postgresql://user:password@localhost:5432/dev",
  };

  assert.throws(
    () => loadConfig(base),
    (error) =>
      error instanceof ConfigValidationError &&
      error.variableName === "JWT_SECRET",
  );

  assert.throws(
    () =>
      loadConfig({
        ...base,
        JWT_SECRET: "too-short",
      }),
    (error) =>
      error instanceof ConfigValidationError &&
      error.variableName === "JWT_SECRET",
  );
});

import "dotenv/config";
import test from "node:test";
import assert from "node:assert/strict";

function requireTestDatabaseUrl(env = process.env) {
  const raw = env.TEST_DATABASE_URL;
  assert.ok(raw, "TEST_DATABASE_URL is required for integration tests.");

  let url;
  assert.doesNotThrow(() => {
    url = new URL(raw);
  }, "TEST_DATABASE_URL must be a valid URL.");

  assert.ok(
    ["postgres:", "postgresql:"].includes(url.protocol),
    "TEST_DATABASE_URL must use PostgreSQL.",
  );

  const databaseName = url.pathname.replace(/^\/|\/$/g, "");
  assert.match(
    databaseName,
    /(^|[_-])test($|[_-])/i,
    "TEST_DATABASE_URL must point to a database name containing test.",
  );

  assert.notEqual(
    raw,
    env.DATABASE_URL,
    "TEST_DATABASE_URL must not use the development or production DATABASE_URL.",
  );
}

test("integration test database is explicitly configured", () => {
  requireTestDatabaseUrl();
});

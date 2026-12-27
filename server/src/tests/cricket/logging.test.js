import test from "node:test";
import assert from "node:assert/strict";

import { createLogger } from "../../lib/logger.js";
import { requestContextMiddleware } from "../../api/middleware/requestLogging.middleware.js";

test("structured logger emits JSON-compatible records and redacts secrets", () => {
  const records = [];
  const logger = createLogger({
    level: "debug",
    sink: (record) => records.push(record),
  });
  logger.info("Request received", {
    requestId: "request-1",
    password: "secret-password",
    Authorization: "Bearer secret-token",
    cookie: "session=secret",
    databaseUrl: "postgresql://user:password@localhost/test",
    apiKey: "secret-api-key",
  });

  assert.equal(records[0].severity, "info");
  assert.equal(records[0].requestId, "request-1");
  assert.equal(records[0].password, "[REDACTED]");
  assert.equal(records[0].Authorization, "[REDACTED]");
  assert.equal(records[0].cookie, "[REDACTED]");
  assert.equal(records[0].databaseUrl, "[REDACTED]");
  assert.equal(records[0].apiKey, "[REDACTED]");
  assert.ok(records[0].timestamp);
});

test("logger respects log level", () => {
  const records = [];
  const logger = createLogger({
    level: "warn",
    sink: (record) => records.push(record),
  });
  logger.info("hidden");
  logger.warn("visible");
  assert.equal(records.length, 1);
  assert.equal(records[0].severity, "warn");
});

test("logger cannot allow context fields to override standard fields", () => {
  const records = [];
  const logger = createLogger({
    level: "debug",
    sink: (record) => records.push(record),
  });
  logger.info("Safe message", {
    severity: "debug",
    timestamp: "invalid",
    message: "overridden",
  });

  assert.equal(records[0].severity, "info");
  assert.equal(records[0].message, "Safe message");
  assert.notEqual(records[0].timestamp, "invalid");
});

test("request logging propagates request ID and completion context", () => {
  const records = [];
  const logger = createLogger({
    level: "info",
    sink: (record) => records.push(record),
  });
  const req = {
    method: "GET",
    originalUrl: "/api/v1/matches/demo/snapshot",
    get: () => "accepted-request-id",
  };
  const listeners = {};
  const res = {
    statusCode: 200,
    set: (name, value) => {
      assert.equal(name, "x-request-id");
      assert.equal(value, "accepted-request-id");
    },
    once: (event, handler) => {
      listeners[event] = handler;
    },
  };
  let continued = false;
  requestContextMiddleware({ logger })(req, res, () => {
    continued = true;
  });

  listeners.finish();
  assert.equal(continued, true);
  assert.equal(req.requestId, "accepted-request-id");
  assert.equal(records[0].requestId, "accepted-request-id");
  assert.equal(records[0].method, "GET");
  assert.equal(records[0].status, 200);
  assert.equal(typeof records[0].durationMs, "number");
});

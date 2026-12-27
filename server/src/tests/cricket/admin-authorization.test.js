import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

import { authenticateMiddleware } from "../../api/middleware/authenticate.middleware.js";
import { requireAdmin, requireRole } from "../../api/middleware/authorize.middleware.js";
import { signAccessToken, createAuthRouter } from "../../modules/auth/index.js";
import {
  requestIdMiddleware,
  notFoundMiddleware,
  errorMiddleware,
} from "../../api/middleware/error.middleware.js";
import { config } from "../../config/index.js";

const TEST_SECRET = "test-secret-key-with-at-least-32-characters";

test("admin guard allows admin principals and denies fan principals", () => {
  for (const [role, expectedStatus] of [
    ["ADMIN", 200],
    ["FAN", 403],
  ]) {
    const guard = requireAdmin();
    let forwardedError;
    guard(
      { auth: { userId: "user-1", role } },
      {},
      (error) => {
        forwardedError = error;
      },
    );
    assert.equal(
      forwardedError ? forwardedError.statusCode : 200,
      expectedStatus,
    );
  }
});

test("authorization cannot be overridden by request body or headers", () => {
  const guard = requireRole("ADMIN");
  let forwardedError;
  guard(
    {
      auth: { userId: "fan-1", role: "FAN" },
      body: { role: "ADMIN", userId: "admin-1" },
      headers: { role: "ADMIN" },
    },
    {},
    (error) => {
      forwardedError = error;
    },
  );
  assert.equal(forwardedError.statusCode, 403);
  assert.equal(forwardedError.code, "FORBIDDEN");
});

test("admin route rejects fan and accepts admin JWT", async () => {
  const app = express();
  app.use(express.json());
  app.use(requestIdMiddleware);
  app.use(
    createAuthRouter({
      db: {},
    }),
  );
  app.use(notFoundMiddleware);
  app.use(errorMiddleware);

  const fanToken = signAccessToken(
    { id: "fan-1", role: "FAN" },
    { secret: config.auth.jwtSecret, expiresInSeconds: 60 },
  );
  const adminToken = signAccessToken(
    { id: "admin-1", role: "ADMIN" },
    { secret: config.auth.jwtSecret, expiresInSeconds: 60 },
  );

  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const port = server.address().port;
    const fanResponse = await fetch(
      `http://127.0.0.1:${port}/api/admin/access-check`,
      { headers: { authorization: `Bearer ${fanToken}` } },
    );
    const fanBody = await fanResponse.json();
    assert.equal(fanResponse.status, 403);
    assert.equal(fanBody.error.code, "FORBIDDEN");

    const adminResponse = await fetch(
      `http://127.0.0.1:${port}/api/admin/access-check`,
      { headers: { authorization: `Bearer ${adminToken}` } },
    );
    assert.equal(adminResponse.status, 200);
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

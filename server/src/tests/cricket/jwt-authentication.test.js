import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import jwt from "jsonwebtoken";

import {
  signAccessToken,
  verifyAccessToken,
  JwtError,
} from "../../modules/auth/index.js";
import { authenticateMiddleware } from "../../api/middleware/authenticate.middleware.js";
import {
  requestIdMiddleware,
  notFoundMiddleware,
  errorMiddleware,
} from "../../api/middleware/error.middleware.js";

const TEST_SECRET = "test-secret-key-with-at-least-32-characters";

test("bearer middleware validates token and attaches minimal principal", async () => {
  const app = express();
  app.use(express.json());
  app.use(requestIdMiddleware);
  app.get(
    "/protected",
    authenticateMiddleware({ jwtSecret: TEST_SECRET }),
    (req, res) => {
      assert.equal(req.auth.userId, "user-1");
      assert.equal(req.auth.role, "FAN");
      res.json({ principal: req.auth });
    },
  );
  app.use(notFoundMiddleware);
  app.use(errorMiddleware);

  const token = signAccessToken(
    { id: "user-1", role: "FAN" },
    { secret: TEST_SECRET, expiresInSeconds: 60 },
  );
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const port = server.address().port;
    const response = await fetch(`http://127.0.0.1:${port}/protected`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(body.principal, { userId: "user-1", role: "FAN" });
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test("bearer middleware rejects missing, malformed, tampered and expired tokens", async () => {
  const app = express();
  app.use(requestIdMiddleware);
  app.get(
    "/protected",
    authenticateMiddleware({ jwtSecret: TEST_SECRET }),
    (_req, res) => res.json({ ok: true }),
  );
  app.use(notFoundMiddleware);
  app.use(errorMiddleware);

  const validToken = signAccessToken(
    { id: "user-1", role: "FAN" },
    { secret: TEST_SECRET, expiresInSeconds: 60 },
  );
  const expiredToken = jwt.sign(
    { role: "FAN" },
    TEST_SECRET,
    { algorithm: "HS256", subject: "user-1", expiresIn: -1 },
  );
  const tamperedToken = `${validToken.slice(0, -1)}x`;

  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const port = server.address().port;
    for (const authorization of [
      undefined,
      "Basic abc",
      "Bearer",
      `Bearer ${tamperedToken}`,
      `Bearer ${expiredToken}`,
    ]) {
      const headers = authorization ? { authorization } : {};
      const response = await fetch(`http://127.0.0.1:${port}/protected`, {
        headers,
      });
      const body = await response.json();
      assert.equal(response.status, 401);
      assert.equal(body.error.code, "UNAUTHORIZED");
    }
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test("JWT verification rejects invalid subjects, roles and signatures", () => {
  const invalidSubject = jwt.sign(
    { role: "FAN" },
    TEST_SECRET,
    { algorithm: "HS256" },
  );
  const invalidRole = jwt.sign(
    { role: "OWNER" },
    TEST_SECRET,
    { algorithm: "HS256", subject: "user-1" },
  );
  const otherKeyToken = signAccessToken(
    { id: "user-1", role: "FAN" },
    { secret: "different-secret-key-with-at-least-32-characters" },
  );

  for (const token of [invalidSubject, invalidRole, otherKeyToken]) {
    assert.throws(
      () => verifyAccessToken(token, { secret: TEST_SECRET }),
      (error) => error instanceof JwtError,
    );
  }
});

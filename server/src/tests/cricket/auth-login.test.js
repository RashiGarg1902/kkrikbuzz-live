import test from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";

import { config } from "../../config/index.js";

import {
  hashPassword,
  loginUser,
  AuthRegistrationError,
  signAccessToken,
  findLoginUserByEmail,
  createAuthRouter,
} from "../../modules/auth/index.js";
import {
  requestIdMiddleware,
  notFoundMiddleware,
  errorMiddleware,
} from "../../api/middleware/error.middleware.js";
import express from "express";

test("login issues a signed token with bounded expiry and safe user", async () => {
  const passwordHash = await hashPassword("secret-password", { rounds: 4 });
  const db = {
    user: {
      findUnique: async () => ({
        id: "user-1",
        name: "Fan",
        email: "fan@example.com",
        role: "FAN",
        passwordHash,
      }),
    },
  };

  const result = await loginUser(
    { email: "  FAN@Example.com ", password: "secret-password" },
    db,
  );

  assert.equal(result.user.email, "fan@example.com");
  assert.equal("passwordHash" in result.user, false);
  assert.equal(typeof result.token, "string");

  const payload = jwt.verify(result.token, config.auth.jwtSecret, {
    algorithms: ["HS256"],
  });
  assert.equal(payload.sub, "user-1");
  assert.equal(payload.role, "FAN");
  assert.ok(payload.exp - payload.iat > 0);
  assert.ok(payload.exp - payload.iat <= 3600);
});

test("unknown email and wrong password produce the same public error", async () => {
  const passwordHash = await hashPassword("secret-password", { rounds: 4 });
  const unknownDb = { user: { findUnique: async () => null } };
  const wrongDb = {
    user: {
      findUnique: async () => ({
        id: "user-1",
        name: "Fan",
        email: "fan@example.com",
        role: "FAN",
        passwordHash,
      }),
    },
  };

  async function captureError(callback) {
    try {
      await callback();
      assert.fail("Expected login to fail");
    } catch (error) {
      return error;
    }
  }

  const unknownError = await captureError(() =>
    loginUser(
      { email: "missing@example.com", password: "secret-password" },
      unknownDb,
    ),
  );
  const wrongError = await captureError(() =>
    loginUser(
      { email: "fan@example.com", password: "wrong-password" },
      wrongDb,
    ),
  );

  assert.equal(unknownError.code, "INVALID_CREDENTIALS");
  assert.equal(wrongError.code, "INVALID_CREDENTIALS");
  assert.equal(unknownError.message, wrongError.message);
  assert.equal(unknownError.status, 401);
});

test("JWT signature fails with a different key", () => {
  const token = signAccessToken(
    { id: "user-1", role: "FAN" },
    {
      secret: "first-secret-key-with-at-least-32-characters",
      expiresInSeconds: 60,
    },
  );
  assert.throws(() =>
    jwt.verify(token, "different-secret-key-with-at-least-32-characters", {
      algorithms: ["HS256"],
    }),
  );
});

test("login endpoint returns 200 and invalid credentials return 401", async () => {
  const passwordHash = await hashPassword("secret-password", { rounds: 4 });
  const app = express();
  app.use(express.json());
  app.use(requestIdMiddleware);
  app.use(
    createAuthRouter({
      db: {
        user: {
          findUnique: async ({ where }) =>
            where.email === "fan@example.com"
              ? {
                  id: "user-1",
                  name: "Fan",
                  email: "fan@example.com",
                  role: "FAN",
                  passwordHash,
                }
              : null,
        },
      },
    }),
  );
  app.use(notFoundMiddleware);
  app.use(errorMiddleware);

  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const port = server.address().port;
    const success = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "Fan@Example.com",
        password: "secret-password",
      }),
    });
    const successBody = await success.json();
    assert.equal(success.status, 200);
    assert.equal(successBody.data.user.role, "FAN");
    assert.equal(typeof successBody.data.token, "string");
    assert.equal("passwordHash" in successBody.data.user, false);

    const failure = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "fan@example.com",
        password: "wrong-password",
      }),
    });
    const failureBody = await failure.json();
    assert.equal(failure.status, 401);
    assert.equal(failureBody.error.code, "INVALID_CREDENTIALS");

    const oversizedUtf8Password = await fetch(
      `http://127.0.0.1:${port}/api/auth/login`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "fan@example.com",
          password: "💥".repeat(19),
        }),
      },
    );
    const oversizedBody = await oversizedUtf8Password.json();
    assert.equal(oversizedUtf8Password.status, 401);
    assert.deepEqual(oversizedBody.error, failureBody.error);
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

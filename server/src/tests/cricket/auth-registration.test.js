import test from "node:test";
import assert from "node:assert/strict";

import {
  normalizeEmail,
  registerUser,
  AuthRegistrationError,
  mapSafeUser,
  createAuthRouter,
} from "../../modules/auth/index.js";
import { signupSchema } from "../../api/schemas/auth.schemas.js";
import express from "express";
import {
  requestIdMiddleware,
  notFoundMiddleware,
  errorMiddleware,
} from "../../api/middleware/error.middleware.js";

test("email normalization is consistent", () => {
  assert.equal(normalizeEmail("  Fan@Example.COM "), "fan@example.com");
});

test("signup schema rejects unknown role and malformed input", () => {
  assert.equal(
    signupSchema.safeParse({
      name: "Fan",
      email: "FAN@Example.COM",
      password: "secret-password",
      role: "ADMIN",
    }).success,
    false,
  );
  assert.equal(
    signupSchema.safeParse({
      name: " ",
      email: "not-an-email",
      password: "",
    }).success,
    false,
  );
});

test("registration hashes password, forces fan role, and returns safe user", async () => {
  let createArgs;
  const db = {
    user: {
      findUnique: async () => null,
      create: async ({ data, select }) => {
        createArgs = { data, select };
        return {
          id: "user-1",
          name: data.name,
          email: data.email,
          role: data.role,
        };
      },
    },
  };

  const user = await registerUser(
    {
      name: "  Fan Name ",
      email: "  Fan@Example.COM ",
      password: "secret-password",
    },
    db,
  );

  assert.equal(createArgs.data.email, "fan@example.com");
  assert.equal(createArgs.data.name, "Fan Name");
  assert.equal(createArgs.data.role, "FAN");
  assert.notEqual(createArgs.data.passwordHash, "secret-password");
  assert.equal(createArgs.data.passwordHash.startsWith("$2"), true);
  assert.deepEqual(user, {
    id: "user-1",
    name: "Fan Name",
    email: "fan@example.com",
    role: "FAN",
  });
  assert.equal("passwordHash" in user, false);
});

test("registration rejects duplicate normalized email", async () => {
  const db = {
    user: {
      findUnique: async () => ({
        id: "existing",
        name: "Existing",
        email: "fan@example.com",
        role: "FAN",
      }),
    },
  };

  await assert.rejects(
    () =>
      registerUser(
        {
          name: "Fan",
          email: "Fan@Example.com",
          password: "secret-password",
        },
        db,
      ),
    (error) =>
      error instanceof AuthRegistrationError &&
      error.code === "EMAIL_ALREADY_EXISTS" &&
      error.status === 409,
  );
});

test("signup endpoint returns 201 and never exposes password hash", async () => {
  const app = express();
  app.use(express.json());
  app.use(requestIdMiddleware);
  app.use(
    createAuthRouter({
      db: {
        user: {
          findUnique: async () => null,
          create: async ({ data }) => ({
            id: "user-1",
            name: data.name,
            email: data.email,
            role: data.role,
          }),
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
    const response = await fetch(`http://127.0.0.1:${port}/api/auth/signup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Fan",
        email: "Fan@Example.com",
        password: "secret-password",
      }),
    });
    const body = await response.json();
    assert.equal(response.status, 201);
    assert.equal(body.data.user.email, "fan@example.com");
    assert.equal(body.data.user.role, "FAN");
    assert.equal("password" in body.data.user, false);
    assert.equal("passwordHash" in body.data.user, false);
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

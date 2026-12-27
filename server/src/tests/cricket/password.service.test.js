import test from "node:test";
import assert from "node:assert/strict";

import {
  hashPassword,
  verifyPassword,
  validatePasswordInput,
  PasswordValidationError,
  mapSafeUser,
  SAFE_USER_SELECT,
} from "../../modules/auth/index.js";

test("password hashing produces unique hashes and verifies only the matching password", async () => {
  const first = await hashPassword("same-password", { rounds: 4 });
  const second = await hashPassword("same-password", { rounds: 4 });

  assert.notEqual(first, "same-password");
  assert.notEqual(first, second);
  assert.equal(await verifyPassword("same-password", first), true);
  assert.equal(await verifyPassword("different-password", first), false);
  assert.equal(await verifyPassword("same-password", "not-a-bcrypt-hash"), false);
});

test("password input rejects malformed and excessive values before hashing", async () => {
  assert.throws(
    () => validatePasswordInput(""),
    (error) => error instanceof PasswordValidationError,
  );
  assert.throws(
    () => validatePasswordInput("x".repeat(73)),
    (error) =>
      error instanceof PasswordValidationError &&
      error.code === "PASSWORD_TOO_LONG",
  );
  await assert.rejects(
    () => hashPassword("x".repeat(73), { rounds: 4 }),
    (error) => error instanceof PasswordValidationError,
  );
});

test("safe user mapping never exposes password fields", () => {
  const safe = mapSafeUser({
    id: "user-1",
    name: "Fan",
    email: "fan@example.com",
    role: "FAN",
    passwordHash: "$2b$12$secret",
  });

  assert.deepEqual(safe, {
    id: "user-1",
    name: "Fan",
    email: "fan@example.com",
    role: "FAN",
  });
  assert.equal("passwordHash" in safe, false);
  assert.equal(SAFE_USER_SELECT.passwordHash, undefined);
});

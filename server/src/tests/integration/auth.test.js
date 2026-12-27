import "dotenv/config";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../../generated/prisma/client.ts";
import { createApp } from "../../app.js";
import { config } from "../../config/index.js";
import { verifyPassword } from "../../modules/auth/services/password.service.js";

test("signup, login and admin authorization use the isolated test database", { timeout: 60000 }, async () => {
  assert.ok(process.env.TEST_DATABASE_URL, "TEST_DATABASE_URL is required");
  const testUrl = new URL(process.env.TEST_DATABASE_URL);
  const developmentUrl = new URL(config.databaseUrl);
  assert.match(testUrl.pathname, /(^|[_/-])test($|[_/-])/i);
  assert.notEqual(testUrl.pathname, developmentUrl.pathname, "Test and development database names must differ");

  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.TEST_DATABASE_URL }),
  });
  const rollback = new Error("Rollback integration test transaction");
  let completed = false;
  try {
    try {
      await db.$transaction(async (tx) => {
        const app = createApp({ db: tx });
        const server = app.listen(0, "127.0.0.1");
        await new Promise((resolve, reject) => {
          server.once("listening", resolve);
          server.once("error", reject);
        });
        try {
          const base = `http://127.0.0.1:${server.address().port}`;
          async function request(path, { body, token } = {}) {
            const response = await fetch(`${base}${path}`, {
              method: body === undefined ? "GET" : "POST",
              headers: {
                ...(body === undefined ? {} : { "content-type": "application/json" }),
                ...(token ? { authorization: `Bearer ${token}` } : {}),
              },
              ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            });
            return { status: response.status, body: await response.json() };
          }

          const email = `epic06-${randomUUID()}@example.com`;
          const password = "integration-test-password";
          const signup = await request("/api/auth/signup", {
            body: { name: "Test Fan", email: ` ${email.toUpperCase()} `, password },
          });
          assert.equal(signup.status, 201);
          assert.equal(signup.body.data.user.email, email);
          assert.equal(signup.body.data.user.role, "FAN");
          assert.equal("passwordHash" in signup.body.data.user, false);
          assert.equal(JSON.stringify(signup.body).includes(password), false);

          const stored = await tx.user.findUniqueOrThrow({ where: { email } });
          assert.notEqual(stored.passwordHash, password);
          assert.equal(await verifyPassword(password, stored.passwordHash), true);

          const escalation = await request("/api/auth/signup", {
            body: { name: "Test", email: `other-${email}`, password, role: "ADMIN" },
          });
          assert.equal(escalation.status, 400);
          const duplicate = await request("/api/auth/signup", {
            body: { name: "Test", email, password },
          });
          assert.equal(duplicate.status, 409);

          const login = await request("/api/auth/login", { body: { email, password } });
          assert.equal(login.status, 200);
          assert.equal(login.body.data.user.id, stored.id);
          assert.equal("passwordHash" in login.body.data.user, false);
          assert.equal(JSON.stringify(login.body).includes(password), false);
          const token = login.body.data.token;
          const claims = jwt.verify(token, config.auth.jwtSecret, { algorithms: ["HS256"] });
          assert.equal(claims.sub, stored.id);
          assert.equal(claims.role, "FAN");
          assert.ok(claims.exp > claims.iat);

          const wrong = await request("/api/auth/login", {
            body: { email, password: "wrong-password" },
          });
          const missing = await request("/api/auth/login", {
            body: { email: `missing-${email}`, password },
          });
          assert.equal(wrong.status, 401);
          assert.equal(missing.status, 401);
          assert.deepEqual(wrong.body.error, missing.body.error);

          assert.equal((await request("/api/admin/access-check")).status, 401);
          assert.equal((await request("/api/admin/access-check", { token })).status, 403);
          const expired = jwt.sign({ role: "ADMIN" }, config.auth.jwtSecret, {
            algorithm: "HS256", subject: stored.id, expiresIn: -1,
          });
          assert.equal((await request("/api/admin/access-check", { token: expired })).status, 401);
          await tx.user.update({ where: { id: stored.id }, data: { role: "ADMIN" } });
          const adminLogin = await request("/api/auth/login", { body: { email, password } });
          assert.equal(adminLogin.status, 200);
          assert.equal((await request("/api/admin/access-check", {
            token: adminLogin.body.data.token,
          })).status, 200);
          completed = true;
        } finally {
          await new Promise((resolve, reject) =>
            server.close((error) => error ? reject(error) : resolve()),
          );
        }
        throw rollback;
      }, { timeout: 45000 });
    } catch (error) {
      if (error !== rollback) throw error;
    }
    assert.equal(completed, true);
  } finally {
    await db.$disconnect();
  }
});

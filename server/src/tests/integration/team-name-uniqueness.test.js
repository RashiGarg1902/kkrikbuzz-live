import "dotenv/config";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../../generated/prisma/client.ts";

test("team names are unique regardless of case in PostgreSQL", { timeout: 60000 }, async () => {
  assert.ok(process.env.TEST_DATABASE_URL, "TEST_DATABASE_URL is required");
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.TEST_DATABASE_URL }),
  });
  const suffix = randomUUID();
  const ids = [randomUUID(), randomUUID()];
  const name = `epic03-team-${suffix}`;

  try {
    await db.team.create({
      data: { id: ids[0], name, shortName: `A-${suffix}` },
    });
    await assert.rejects(
      () => db.team.create({
        data: { id: ids[1], name: name.toUpperCase(), shortName: `B-${suffix}` },
      }),
      (error) => error.code === "P2002",
    );
  } finally {
    await db.team.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  }
});

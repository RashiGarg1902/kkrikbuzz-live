import { PrismaClient } from "../../generated/prisma/client.ts";
import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "../config/index.js";

let prisma = null;

async function main() {
  if (!config.testDatabaseUrl) {
    throw new Error(
      "TEST_DATABASE_URL is required for database tests. Set a dedicated test database URL.",
    );
  }

  let testDatabaseUrl;
  try {
    testDatabaseUrl = new URL(config.testDatabaseUrl);
  } catch {
    throw new Error("TEST_DATABASE_URL must be a valid PostgreSQL URL.");
  }

  if (!["postgres:", "postgresql:"].includes(testDatabaseUrl.protocol)) {
    throw new Error("TEST_DATABASE_URL must use PostgreSQL.");
  }

  const databaseName = testDatabaseUrl.pathname.replace(/^\/|\/$/g, "");
  if (!/(^|[_-])test($|[_-])/i.test(databaseName)) {
    throw new Error(
      "TEST_DATABASE_URL must point to a database name containing test.",
    );
  }
  if (config.testDatabaseUrl === config.databaseUrl) {
    throw new Error(
      "TEST_DATABASE_URL must differ from DATABASE_URL.",
    );
  }

  prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: config.testDatabaseUrl }),
  });

  console.log("Connecting to PostgreSQL...");

  await prisma.$connect();

  console.log("Connected successfully!");

  const user = await prisma.user.upsert({
    where: {
      email: "prisma-test@krikbuzz.local",
    },

    update: {},

    create: {
      name: "Prisma Test User",
      email: "prisma-test@krikbuzz.local",
      passwordHash: "TEST_ONLY_NOT_A_REAL_PASSWORD_HASH",
      role: "FAN",
    },

    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      createdAt: true,
    },
  });

  console.log("User retrieved successfully:");
  console.log(user);
}

main()
  .catch((error) => {
    console.error("Database test failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (prisma) {
      await prisma.$disconnect();
    }
  });

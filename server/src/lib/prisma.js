import { PrismaClient } from "../../generated/prisma/client.ts";
import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "../config/index.js";

const adapter = new PrismaPg({
  connectionString: config.databaseUrl,
});

const prisma = new PrismaClient({
  adapter,
  // Saving a delivery takes many round trips and can exceed the 5s default
  // when the database is in a different region from the server.
  transactionOptions: { maxWait: 10000, timeout: 30000 },
});

export default prisma;

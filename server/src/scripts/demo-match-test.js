import prisma from "../lib/prisma.js";
import {
  createDemoMatch,
  getMatchByPublicId,
  MatchRepositoryError,
} from "../modules/match/index.js";

async function main() {
  const first = await createDemoMatch(prisma);
  const second = await createDemoMatch(prisma);

  if (first.id !== second.id) {
    throw new MatchRepositoryError("Demo match initialization was not idempotent.", "DEMO_MATCH_NOT_IDEMPOTENT");
  }

  const retrieved = await getMatchByPublicId("demo", prisma);
  if (!retrieved || retrieved.publicId !== "demo") {
    throw new MatchRepositoryError("Demo match could not be retrieved by public ID.", "DEMO_MATCH_NOT_FOUND");
  }

  const unknown = await getMatchByPublicId("unknown-public-match", prisma);
  if (unknown !== null) {
    throw new MatchRepositoryError("Unknown public match ID was unexpectedly found.", "UNKNOWN_MATCH_FOUND");
  }

  console.log("Demo match initialization is idempotent:", retrieved);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

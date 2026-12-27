import { randomUUID } from "node:crypto";
import prisma from "../lib/prisma.js";

const suffix = randomUUID();
const ids = {
  match: `match-${suffix}`,
  home: `team-${suffix}-a`,
  away: `team-${suffix}-b`,
  cycle: `cycle-${suffix}`,
  player: `player-${suffix}`,
  publicId: `eighth-${suffix}`,
};

async function main() {
  await prisma.$transaction(async (tx) => {
    const now = new Date();

    await tx.$executeRawUnsafe(
      `INSERT INTO "Team" ("id", "name", "shortName", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, $4), ($5, $6, $7, $4, $4)`,
      ids.home,
      `Team A ${suffix}`,
      `A${suffix.slice(0, 8)}`,
      now,
      ids.away,
      `Team B ${suffix}`,
      `B${suffix.slice(0, 8)}`,
    );

    await tx.$executeRawUnsafe(
      `INSERT INTO "Match" ("id", "publicId", "nextBallSeq", "nextChatSeq", "createdAt", "updatedAt")
       VALUES ($1, $2, 1, 1, $3, $3)`,
      ids.match,
      ids.publicId,
      now,
    );

    await tx.$executeRawUnsafe(
      `INSERT INTO "MatchCycle" (
         "id", "matchId", "cycleNumber", "homeTeamId", "awayTeamId", "status",
         "ruleset", "rulesVersion", "startedAt", "completedAt", "finalResult", "createdAt", "updatedAt"
       ) VALUES ($1, $2, 1, $3, $4, 'COMPLETED', 'ICC_T20I', '1.0', $5, $5, $6::jsonb, $5, $5)`,
      ids.cycle,
      ids.match,
      ids.home,
      ids.away,
      now,
      JSON.stringify({ outcome: "TIE" }),
    );

    await tx.$executeRawUnsafe(
      `INSERT INTO "Player" ("id", "name", "role", "teamId", "createdAt", "updatedAt")
       VALUES ($1, $2, 'BATTER', $3, $4, $4)`,
      ids.player,
      `Player ${suffix}`,
      ids.home,
      now,
    );

    let statusBlocked = false;
    await tx.$executeRawUnsafe("SAVEPOINT status_test");
    try {
      await tx.$executeRawUnsafe(
        `UPDATE "MatchCycle" SET "status" = 'LIVE' WHERE "id" = $1`,
        ids.cycle,
      );
    } catch {
      statusBlocked = true;
      await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT status_test");
    }
    await tx.$executeRawUnsafe("RELEASE SAVEPOINT status_test");

    let snapshotBlocked = false;
    await tx.$executeRawUnsafe("SAVEPOINT snapshot_test");
    try {
      await tx.$executeRawUnsafe(
        `INSERT INTO "MatchCyclePlayer" (
           "id", "cycleId", "playerId", "teamId", "isPlaying", "isCaptain", "isWicketKeeper", "battingPosition", "createdAt"
         ) VALUES ($1, $2, $3, $4, true, false, false, 1, $5)`,
        randomUUID(),
        ids.cycle,
        ids.player,
        ids.home,
        now,
      );
    } catch {
      snapshotBlocked = true;
      await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT snapshot_test");
    }
    await tx.$executeRawUnsafe("RELEASE SAVEPOINT snapshot_test");

    if (!statusBlocked || !snapshotBlocked) {
      throw new Error(`Trigger verification failed: status=${statusBlocked}, snapshot=${snapshotBlocked}`);
    }

    await tx.$executeRawUnsafe(`DELETE FROM "MatchCycle" WHERE "id" = $1`, ids.cycle);
    await tx.$executeRawUnsafe(`DELETE FROM "Player" WHERE "id" = $1`, ids.player);
    await tx.$executeRawUnsafe(`DELETE FROM "Match" WHERE "id" = $1`, ids.match);
    await tx.$executeRawUnsafe(`DELETE FROM "Team" WHERE "id" IN ($1, $2)`, ids.home, ids.away);
  });

  console.log("Completed-cycle database immutability verified.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

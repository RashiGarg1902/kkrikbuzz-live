import prisma from "../lib/prisma.js";

async function main() {
  console.log("Testing Team -> Player relationship...");

  // Find an existing test team.
  let team = await prisma.team.findUnique({
    where: {
      shortName: "TST",
    },
    include: {
      players: true,
    },
  });

  // Create the team and players if it doesn't exist.
  if (!team) {
    team = await prisma.team.create({
      data: {
        name: "Krikbuzz Test Team",
        shortName: "TST",
        country: "India",
        players: {
          create: [
            {
              name: "Test Batter",
              role: "BATTER",
            },
            {
              name: "Test Bowler",
              role: "BOWLER",
            },
          ],
        },
      },
      include: {
        players: true,
      },
    });
  }

  console.log("\nTeam with its players:");
  console.dir(team, { depth: null });

  // Test the reverse relationship: Player -> Team.
  const player = await prisma.player.findFirst({
    where: {
      name: "Test Batter",
      teamId: team.id,
    },
    include: {
      team: true,
    },
  });

  console.log("\nPlayer with its team:");
  console.dir(player, { depth: null });

  if (!player || player.team.shortName !== "TST") {
    throw new Error("Relationship test failed!");
  }

  console.log("\nTeam-Player relationship works!");
}

main()
  .catch((error) => {
    console.error("Test failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

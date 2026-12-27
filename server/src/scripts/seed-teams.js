import prisma from "../lib/prisma.js";

const squads = [
  {
    name: "India",
    shortName: "IND",
    country: "India",
  },
  {
    name: "Australia",
    shortName: "AUS",
    country: "Australia",
  },
];

const playerNames = [
  "Opener One",
  "Opener Two",
  "Middle Batter One",
  "Middle Batter Two",
  "Middle Batter Three",
  "All Rounder",
  "Wicket Keeper",
  "Pace Bowler One",
  "Pace Bowler Two",
  "Spinner",
  "Reserve Bowler",
];

async function main() {
  for (const squad of squads) {
    const team = await prisma.team.upsert({
      where: { shortName: squad.shortName },
      update: { name: squad.name, country: squad.country },
      create: squad,
    });

    for (let index = 0; index < playerNames.length; index += 1) {
      const name = `${squad.shortName} ${playerNames[index]}`;
      await prisma.player
        .upsert({
          where: { id: `${team.id}-${index + 1}` },
          update: {
            name,
            role:
              index === 6
                ? "WICKET_KEEPER"
                : index >= 7
                  ? "BOWLER"
                  : index === 5
                    ? "ALL_ROUNDER"
                    : "BATTER",
            teamId: team.id,
          },
          create: {
            id: `${team.id}-${index + 1}`,
            name,
            role:
              index === 6
                ? "WICKET_KEEPER"
                : index >= 7
                  ? "BOWLER"
                  : index === 5
                    ? "ALL_ROUNDER"
                    : "BATTER",
            teamId: team.id,
          },
        })
        .catch(async (error) => {
          if (error?.code === "P2025") {
            return prisma.player.create({
              data: {
                name,
                role:
                  index === 6
                    ? "WICKET_KEEPER"
                    : index >= 7
                      ? "BOWLER"
                      : index === 5
                        ? "ALL_ROUNDER"
                        : "BATTER",
                teamId: team.id,
              },
            });
          }
          throw error;
        });
    }
  }

  console.log("Seeded India and Australia teams with eleven players each.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

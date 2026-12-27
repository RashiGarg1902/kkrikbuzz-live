-- KB-03-001: Team and Player foundation constraints

CREATE UNIQUE INDEX "Team_name_key" ON "Team"("name");

CREATE UNIQUE INDEX "MatchCyclePlayer_cycleId_teamId_battingPosition_key"
ON "MatchCyclePlayer"("cycleId", "teamId", "battingPosition")
WHERE "battingPosition" IS NOT NULL;

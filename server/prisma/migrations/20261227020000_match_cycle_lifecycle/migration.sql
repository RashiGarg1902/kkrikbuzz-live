-- KB-03-003: Match cycle lifecycle constraints

ALTER TABLE "MatchCycle"
  ADD CONSTRAINT "MatchCycle_cycleNumber_positive"
  CHECK ("cycleNumber" > 0);

ALTER TABLE "MatchCycle"
  ADD CONSTRAINT "MatchCycle_distinctTeams"
  CHECK ("homeTeamId" <> "awayTeamId");

ALTER TABLE "MatchCycle"
  ADD CONSTRAINT "MatchCycle_ruleset_nonempty"
  CHECK (length(btrim("ruleset")) > 0);

ALTER TABLE "MatchCycle"
  ADD CONSTRAINT "MatchCycle_rulesVersion_nonempty"
  CHECK (length(btrim("rulesVersion")) > 0);

CREATE UNIQUE INDEX "MatchCycle_oneActivePerMatch"
ON "MatchCycle"("matchId")
WHERE "status" IN ('SCHEDULED', 'LIVE');

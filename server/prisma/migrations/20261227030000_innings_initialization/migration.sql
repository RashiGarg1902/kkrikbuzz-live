-- KB-03-004: Innings initialization constraints

ALTER TABLE "Innings"
  ADD CONSTRAINT "Innings_number_valid"
  CHECK ("inningsNumber" BETWEEN 1 AND 2);

ALTER TABLE "Innings"
  ADD CONSTRAINT "Innings_distinctTeams"
  CHECK ("battingTeamId" <> "bowlingTeamId");

ALTER TABLE "Innings"
  ADD CONSTRAINT "Innings_target_positive"
  CHECK ("target" IS NULL OR "target" > 0);

ALTER TABLE "Innings"
  ADD CONSTRAINT "Innings_version_nonnegative"
  CHECK ("version" >= 0);

ALTER TABLE "Innings"
  ADD CONSTRAINT "Innings_runs_nonnegative"
  CHECK ("runs" >= 0);

ALTER TABLE "Innings"
  ADD CONSTRAINT "Innings_wickets_valid"
  CHECK ("wickets" BETWEEN 0 AND 10);

ALTER TABLE "Innings"
  ADD CONSTRAINT "Innings_legalBalls_nonnegative"
  CHECK ("legalBalls" >= 0);

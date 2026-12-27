-- KB-03-006: Persist complete statistics projection details

ALTER TABLE "BattingStats"
  ADD COLUMN "dismissed" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "dismissalStatus" TEXT NOT NULL DEFAULT 'NOT_OUT',
  ADD COLUMN "dismissalType" TEXT,
  ADD COLUMN "primaryFielderId" TEXT,
  ADD COLUMN "assistingFielderId" TEXT;

ALTER TABLE "BattingStats"
  ADD CONSTRAINT "BattingStats_nonnegative"
  CHECK ("runs" >= 0 AND "ballsFaced" >= 0 AND "fours" >= 0 AND "sixes" >= 0);

ALTER TABLE "BowlingStats"
  ADD CONSTRAINT "BowlingStats_nonnegative"
  CHECK ("legalBalls" >= 0 AND "runsConceded" >= 0 AND "wickets" >= 0 AND "wides" >= 0 AND "noBalls" >= 0 AND "maidens" >= 0);

ALTER TABLE "FieldingStats"
  ADD CONSTRAINT "FieldingStats_nonnegative"
  CHECK ("catches" >= 0 AND "runOuts" >= 0 AND "stumpings" >= 0);

ALTER TABLE "OverRecord"
  ADD CONSTRAINT "OverRecord_nonnegative"
  CHECK ("overNumber" > 0 AND "legalBalls" >= 0 AND "teamRuns" >= 0 AND "bowlerRuns" >= 0);

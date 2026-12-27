ALTER TABLE "MatchCycle"
ADD COLUMN "transitionKey" TEXT;

CREATE UNIQUE INDEX "MatchCycle_transitionKey_key"
ON "MatchCycle"("transitionKey");

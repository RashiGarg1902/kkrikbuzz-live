-- KB-03-008: Final match result preservation and historical cycle integrity

ALTER TABLE "MatchCycle" ADD COLUMN "finalResult" JSONB;

CREATE OR REPLACE FUNCTION prevent_completed_cycle_reactivation()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD."status" = 'COMPLETED' THEN
    IF NEW."status" IS DISTINCT FROM OLD."status"
      OR NEW."matchId" IS DISTINCT FROM OLD."matchId"
      OR NEW."cycleNumber" IS DISTINCT FROM OLD."cycleNumber"
      OR NEW."homeTeamId" IS DISTINCT FROM OLD."homeTeamId"
      OR NEW."awayTeamId" IS DISTINCT FROM OLD."awayTeamId"
      OR NEW."winnerTeamId" IS DISTINCT FROM OLD."winnerTeamId"
      OR NEW."ruleset" IS DISTINCT FROM OLD."ruleset"
      OR NEW."rulesVersion" IS DISTINCT FROM OLD."rulesVersion"
      OR NEW."startedAt" IS DISTINCT FROM OLD."startedAt"
      OR NEW."completedAt" IS DISTINCT FROM OLD."completedAt"
      OR NEW."finalResult" IS DISTINCT FROM OLD."finalResult"
      OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
      OR NEW."updatedAt" IS DISTINCT FROM OLD."updatedAt" THEN
      RAISE EXCEPTION 'Completed match cycle historical facts are immutable';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER match_cycle_completed_immutable
BEFORE UPDATE ON "MatchCycle"
FOR EACH ROW EXECUTE FUNCTION prevent_completed_cycle_reactivation();

CREATE OR REPLACE FUNCTION prevent_completed_cycle_snapshot_mutation()
RETURNS TRIGGER AS $$
DECLARE
  cycle_id TEXT;
BEGIN
  cycle_id := CASE WHEN TG_OP = 'DELETE' THEN OLD."cycleId" ELSE NEW."cycleId" END;

  IF EXISTS (
    SELECT 1 FROM "MatchCycle"
    WHERE "id" = cycle_id AND "status" = 'COMPLETED'
  ) THEN
    RAISE EXCEPTION 'Completed match cycle squad snapshots are immutable';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER match_cycle_player_completed_immutable
BEFORE INSERT OR UPDATE OR DELETE ON "MatchCyclePlayer"
FOR EACH ROW EXECUTE FUNCTION prevent_completed_cycle_snapshot_mutation();

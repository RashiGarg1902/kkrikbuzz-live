-- KB-03-005: Immutable delivery ledger and incident context

ALTER TABLE "Dismissal" ADD COLUMN "incidentContext" JSONB;

ALTER TABLE "Delivery"
  ADD CONSTRAINT "Delivery_seq_positive" CHECK ("seq" > 0);

ALTER TABLE "Delivery"
  ADD CONSTRAINT "Delivery_overNumber_positive" CHECK ("overNumber" > 0);

ALTER TABLE "Delivery"
  ADD CONSTRAINT "Delivery_attemptNumber_positive" CHECK ("attemptNumber" > 0);

ALTER TABLE "Delivery"
  ADD CONSTRAINT "Delivery_batterRuns_nonnegative" CHECK ("batterRuns" >= 0);

ALTER TABLE "Delivery"
  ADD CONSTRAINT "Delivery_totalRuns_nonnegative" CHECK ("totalRuns" >= 0);

ALTER TABLE "DeliveryExtra"
  ADD CONSTRAINT "DeliveryExtra_runs_nonnegative" CHECK ("runs" >= 0);

CREATE OR REPLACE FUNCTION prevent_delivery_ledger_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Delivery ledger facts are immutable; use a correction/void workflow';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER delivery_immutable
BEFORE UPDATE OR DELETE ON "Delivery"
FOR EACH ROW EXECUTE FUNCTION prevent_delivery_ledger_mutation();

CREATE TRIGGER delivery_extra_immutable
BEFORE UPDATE OR DELETE ON "DeliveryExtra"
FOR EACH ROW EXECUTE FUNCTION prevent_delivery_ledger_mutation();

CREATE TRIGGER dismissal_immutable
BEFORE UPDATE OR DELETE ON "Dismissal"
FOR EACH ROW EXECUTE FUNCTION prevent_delivery_ledger_mutation();

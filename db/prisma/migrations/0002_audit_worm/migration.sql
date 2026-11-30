-- WORM enforcement for the tamper-proof audit trail (DPS6, BR-04).
-- UPDATE / DELETE / TRUNCATE on audit_record are rejected at the database, independent of application code.

CREATE OR REPLACE FUNCTION audit_record_reject_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_record is append-only (WORM): % is not permitted', TG_OP
    USING ERRCODE = 'integrity_constraint_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_record_no_update_delete
  BEFORE UPDATE OR DELETE ON "audit_record"
  FOR EACH ROW EXECUTE FUNCTION audit_record_reject_mutation();

CREATE TRIGGER audit_record_no_truncate
  BEFORE TRUNCATE ON "audit_record"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_record_reject_mutation();

-- Serialises hash-chain appends: the next record's previous_hash must equal the latest record's immutable_hash.
CREATE OR REPLACE FUNCTION audit_record_enforce_chain() RETURNS trigger AS $$
DECLARE
  last_hash TEXT;
BEGIN
  PERFORM pg_advisory_xact_lock(727001);
  SELECT immutable_hash INTO last_hash FROM "audit_record" ORDER BY sequence DESC LIMIT 1;
  IF last_hash IS NULL THEN
    last_hash := repeat('0', 64);
  END IF;
  IF NEW.previous_hash IS DISTINCT FROM last_hash THEN
    RAISE EXCEPTION 'audit_record hash chain broken: previous_hash does not match chain head'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_record_chain_head
  BEFORE INSERT ON "audit_record"
  FOR EACH ROW EXECUTE FUNCTION audit_record_enforce_chain();

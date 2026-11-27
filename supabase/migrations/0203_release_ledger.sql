-- Private instance release ledger: each release this group has run, in order. Setup records the
-- first row once its runtime proof completes. No client role reads or writes it.
CREATE TABLE eb_private.release_ledger (
  ordinal integer NOT NULL,
  build_id text NOT NULL,
  migration_count integer NOT NULL,
  function_fingerprint text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT idx_release_ledger_ordinal PRIMARY KEY(ordinal),
  CONSTRAINT ck_release_ledger_ordinal CHECK(ordinal>0),
  CONSTRAINT ck_release_ledger_build_id CHECK(build_id ~ '^[a-f0-9]{64}$'),
  CONSTRAINT ck_release_ledger_migration_count CHECK(migration_count>0),
  CONSTRAINT ck_release_ledger_function_fingerprint CHECK(function_fingerprint ~ '^[a-f0-9]{64}$')
);

-- Append-only, contiguous history: rows are never changed or removed, and each insert takes the
-- next ordinal. Writers also hold the migration lock, and the primary key refuses a concurrent
-- duplicate.
CREATE FUNCTION eb_private.fn_release_ledger_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $function$
BEGIN
  IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'EB_RELEASE_LEDGER_APPEND_ONLY'; END IF;
  IF NEW.ordinal IS DISTINCT FROM (SELECT COALESCE(max(ordinal),0)+1 FROM eb_private.release_ledger) THEN
    RAISE EXCEPTION 'EB_RELEASE_LEDGER_ORDINAL';
  END IF;
  RETURN NEW;
END $function$;
CREATE TRIGGER tr_release_ledger_append BEFORE INSERT OR UPDATE OR DELETE ON eb_private.release_ledger
  FOR EACH ROW EXECUTE FUNCTION eb_private.fn_release_ledger_guard();
CREATE TRIGGER tr_release_ledger_truncate BEFORE TRUNCATE ON eb_private.release_ledger
  FOR EACH STATEMENT EXECUTE FUNCTION eb_private.fn_release_ledger_guard();

REVOKE ALL ON eb_private.release_ledger FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION eb_private.fn_release_ledger_guard() FROM PUBLIC,anon,authenticated,service_role;

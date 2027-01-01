-- Private function staging for upgrades: one record per upgrade lease term, keyed by its epoch.
-- A record can be written only while its own term holds the lease, so an earlier term's record
-- is frozen once a later term begins or the term ends. The setup origin keeps the creation
-- record unchanged. No client role reads, writes or executes any of it; only the setup bridge's
-- caller does, after the migration lock and the lease fence.
CREATE TABLE eb_private.upgrade_function_stage (
  epoch bigint NOT NULL,
  stage jsonb NOT NULL,
  CONSTRAINT idx_upgrade_function_stage_epoch PRIMARY KEY(epoch),
  CONSTRAINT ck_upgrade_function_stage_epoch CHECK(epoch>0),
  CONSTRAINT ck_upgrade_function_stage_record CHECK(pg_catalog.jsonb_typeof(stage)='object'),
  CONSTRAINT ck_upgrade_function_stage_term CHECK((stage->'intent'->'upgrade'->'epoch') IS NOT DISTINCT FROM pg_catalog.to_jsonb(epoch))
);

-- Rows stay, keep their epoch, and change only while the lease is held and live at that epoch.
-- The holder is checked by the fence the writer calls first. The guard also holds for a writer
-- that skips the fence: it locks the lease row FOR SHARE, so a takeover waits until that write
-- commits (or, under repeatable read, the writer fails on the changed row) and a term's record
-- cannot change after a later term begins.
CREATE FUNCTION eb_private.fn_upgrade_function_stage_guard() RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $function$
BEGIN
  IF TG_OP NOT IN ('INSERT','UPDATE') THEN RAISE EXCEPTION 'EB_UPGRADE_STAGE_FIXED'; END IF;
  IF TG_OP='UPDATE' AND NEW.epoch IS DISTINCT FROM OLD.epoch THEN RAISE EXCEPTION 'EB_UPGRADE_STAGE_TERM'; END IF;
  IF NOT EXISTS (SELECT 1 FROM eb_private.upgrade_lease l WHERE l.singleton AND l.epoch=NEW.epoch
    AND l.holder IS NOT NULL AND l.expires_at>pg_catalog.clock_timestamp() FOR SHARE) THEN
    RAISE EXCEPTION 'EB_UPGRADE_STAGE_TERM';
  END IF;
  RETURN NEW;
END $function$;
CREATE TRIGGER tr_upgrade_function_stage_change BEFORE INSERT OR UPDATE OR DELETE ON eb_private.upgrade_function_stage FOR EACH ROW EXECUTE FUNCTION eb_private.fn_upgrade_function_stage_guard();
CREATE TRIGGER tr_upgrade_function_stage_truncate BEFORE TRUNCATE ON eb_private.upgrade_function_stage FOR EACH STATEMENT EXECUTE FUNCTION eb_private.fn_upgrade_function_stage_guard();

REVOKE ALL ON TABLE eb_private.upgrade_function_stage FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION eb_private.fn_upgrade_function_stage_guard() FROM PUBLIC,anon,authenticated,service_role;

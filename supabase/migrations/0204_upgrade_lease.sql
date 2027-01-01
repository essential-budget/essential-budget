-- Private upgrade lease: at most one owner's upgrade holds the group at a time, for a bounded
-- term. Every acquisition starts a new term with the next epoch, so a database step from an
-- earlier term fails its fence. Times come only from the database clock. No client role reads,
-- writes or executes any of it; only the setup bridge's caller does.
CREATE TABLE eb_private.upgrade_lease (
  singleton boolean NOT NULL DEFAULT true,
  epoch bigint NOT NULL,
  holder uuid,
  acquired_at timestamptz,
  expires_at timestamptz,
  CONSTRAINT idx_upgrade_lease_singleton PRIMARY KEY(singleton),
  CONSTRAINT ck_upgrade_lease_singleton CHECK(singleton),
  CONSTRAINT ck_upgrade_lease_epoch CHECK(epoch>=0),
  CONSTRAINT ck_upgrade_lease_term CHECK(
    (holder IS NULL AND acquired_at IS NULL AND expires_at IS NULL)
    OR (holder IS NOT NULL AND acquired_at IS NOT NULL AND expires_at>acquired_at AND epoch>0))
);
INSERT INTO eb_private.upgrade_lease(singleton,epoch) VALUES(true,0);

-- The one row stays; its epoch moves only forward by one, only to a held lease, and only when a
-- term begins. Renewal and release keep the term's epoch, holder and acquisition time.
CREATE FUNCTION eb_private.fn_upgrade_lease_guard() RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $function$
BEGIN
  IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'EB_UPGRADE_LEASE_FIXED'; END IF;
  IF NEW.singleton IS DISTINCT FROM OLD.singleton
    OR NEW.epoch NOT IN (OLD.epoch,OLD.epoch+1)
    OR (NEW.epoch=OLD.epoch+1 AND NEW.holder IS NULL)
    OR (NEW.epoch=OLD.epoch AND NEW.holder IS NOT NULL
      AND (NEW.holder IS DISTINCT FROM OLD.holder OR NEW.acquired_at IS DISTINCT FROM OLD.acquired_at)) THEN
    RAISE EXCEPTION 'EB_UPGRADE_LEASE_EPOCH';
  END IF;
  RETURN NEW;
END $function$;
CREATE TRIGGER tr_upgrade_lease_change BEFORE INSERT OR UPDATE OR DELETE ON eb_private.upgrade_lease FOR EACH ROW EXECUTE FUNCTION eb_private.fn_upgrade_lease_guard();
CREATE TRIGGER tr_upgrade_lease_truncate BEFORE TRUNCATE ON eb_private.upgrade_lease FOR EACH STATEMENT EXECUTE FUNCTION eb_private.fn_upgrade_lease_guard();

-- A free or expired lease starts a new ten-minute term for this holder. The same holder's live
-- lease is reported unchanged, so a lost reply can be resolved by asking again; another holder's
-- live lease is busy, reported with its expiry and never its holder.
CREATE FUNCTION eb_private.fn_acquire_upgrade_lease(p_holder uuid) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $function$
DECLARE lease eb_private.upgrade_lease%ROWTYPE; observed timestamptz;
BEGIN
  IF p_holder IS NULL THEN RAISE EXCEPTION 'EB_UPGRADE_LEASE_HOLDER'; END IF;
  SELECT * INTO STRICT lease FROM eb_private.upgrade_lease WHERE singleton FOR UPDATE;
  -- Read after the lock, so time spent waiting for it never counts against a term.
  observed:=pg_catalog.clock_timestamp();
  IF lease.holder IS NOT NULL AND lease.expires_at>observed THEN
    RETURN pg_catalog.jsonb_build_object('status',CASE WHEN lease.holder=p_holder THEN 'held' ELSE 'busy' END,
      'epoch',lease.epoch,'expiresAt',lease.expires_at);
  END IF;
  UPDATE eb_private.upgrade_lease SET epoch=epoch+1,holder=p_holder,acquired_at=observed,
    expires_at=observed+interval '10 minutes' WHERE singleton RETURNING * INTO STRICT lease;
  RETURN pg_catalog.jsonb_build_object('status','acquired','epoch',lease.epoch,'expiresAt',lease.expires_at);
END $function$;

-- Only this term's live lease is extended, by the same ten minutes from now.
CREATE FUNCTION eb_private.fn_renew_upgrade_lease(p_holder uuid,p_epoch bigint) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $function$
DECLARE lease eb_private.upgrade_lease%ROWTYPE; observed timestamptz;
BEGIN
  IF p_holder IS NULL OR p_epoch IS NULL THEN RAISE EXCEPTION 'EB_UPGRADE_LEASE_HOLDER'; END IF;
  SELECT * INTO STRICT lease FROM eb_private.upgrade_lease WHERE singleton FOR UPDATE;
  -- Read after the lock, so a term that expired while this call waited is not renewed.
  observed:=pg_catalog.clock_timestamp();
  IF lease.holder IS DISTINCT FROM p_holder OR lease.epoch<>p_epoch OR NOT COALESCE(lease.expires_at>observed,false) THEN
    RETURN pg_catalog.jsonb_build_object('status','lost','epoch',lease.epoch);
  END IF;
  UPDATE eb_private.upgrade_lease SET expires_at=observed+interval '10 minutes' WHERE singleton RETURNING * INTO STRICT lease;
  RETURN pg_catalog.jsonb_build_object('status','renewed','epoch',lease.epoch,'expiresAt',lease.expires_at);
END $function$;

-- This term's lease is emptied, live or expired, keeping its epoch. Only the holder empties a
-- lease within a term, so an empty lease in the same term was already released, and naming that
-- term again reports released and changes nothing.
CREATE FUNCTION eb_private.fn_release_upgrade_lease(p_holder uuid,p_epoch bigint) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $function$
DECLARE lease eb_private.upgrade_lease%ROWTYPE;
BEGIN
  IF p_holder IS NULL OR p_epoch IS NULL THEN RAISE EXCEPTION 'EB_UPGRADE_LEASE_HOLDER'; END IF;
  SELECT * INTO STRICT lease FROM eb_private.upgrade_lease WHERE singleton FOR UPDATE;
  IF lease.epoch<>p_epoch OR (lease.holder IS NOT NULL AND lease.holder<>p_holder) THEN
    RETURN pg_catalog.jsonb_build_object('status','lost','epoch',lease.epoch);
  END IF;
  IF lease.holder IS NOT NULL THEN
    UPDATE eb_private.upgrade_lease SET holder=NULL,acquired_at=NULL,expires_at=NULL WHERE singleton;
  END IF;
  RETURN pg_catalog.jsonb_build_object('status','released','epoch',lease.epoch);
END $function$;

-- The fence each upgrade database step calls first. It keeps the row locked until the step's
-- transaction ends, so a takeover waits for a step that passed it, and a step after a takeover or
-- past its expiry fails. It requires the migration lock first, the order every lease operation
-- takes, so no step can hold the row while waiting for that lock and deadlock with a takeover.
CREATE FUNCTION eb_private.fn_require_upgrade_lease(p_holder uuid,p_epoch bigint) RETURNS bigint LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $function$
DECLARE lease eb_private.upgrade_lease%ROWTYPE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_locks l WHERE l.locktype='advisory' AND l.pid=pg_catalog.pg_backend_pid()
    AND l.granted AND l.classid=(736298104171::bigint>>32)::oid AND l.objid=(736298104171::bigint&4294967295)::oid
    AND l.objsubid=1) THEN
    RAISE EXCEPTION 'EB_UPGRADE_LEASE_ORDER';
  END IF;
  SELECT * INTO STRICT lease FROM eb_private.upgrade_lease WHERE singleton FOR UPDATE;
  IF p_holder IS NULL OR p_epoch IS NULL OR lease.holder IS DISTINCT FROM p_holder OR lease.epoch<>p_epoch
    OR NOT COALESCE(lease.expires_at>pg_catalog.clock_timestamp(),false) THEN
    RAISE EXCEPTION 'EB_UPGRADE_LEASE_LOST';
  END IF;
  RETURN lease.epoch;
END $function$;

REVOKE ALL ON eb_private.upgrade_lease FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION eb_private.fn_upgrade_lease_guard() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION eb_private.fn_acquire_upgrade_lease(uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION eb_private.fn_renew_upgrade_lease(uuid,bigint) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION eb_private.fn_release_upgrade_lease(uuid,bigint) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION eb_private.fn_require_upgrade_lease(uuid,bigint) FROM PUBLIC,anon,authenticated,service_role;

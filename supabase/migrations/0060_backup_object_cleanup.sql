-- Tombstones outlive generation rows because an interrupted upload may arrive late.
CREATE TABLE eb_private.backup_object_cleanup (
  generation_id uuid NOT NULL,
  object_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  next_run_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  claim_token uuid,
  claim_fence public.nonnegative_integer NOT NULL DEFAULT 0,
  lease_expires_at timestamptz,
  failures integer NOT NULL DEFAULT 0 CHECK(failures BETWEEN 0 AND 8),
  absence_observed_at timestamptz,
  PRIMARY KEY(generation_id,object_id),
  CHECK((claim_token IS NULL)=(lease_expires_at IS NULL))
);
ALTER TABLE eb_private.backup_object_cleanup ENABLE ROW LEVEL SECURITY;
CREATE INDEX idx_backup_object_cleanup_due ON eb_private.backup_object_cleanup(next_run_at,created_at,generation_id,object_id) WHERE lease_expires_at IS NULL;
CREATE INDEX idx_backup_object_cleanup_expiry ON eb_private.backup_object_cleanup(lease_expires_at) WHERE lease_expires_at IS NOT NULL;

CREATE FUNCTION eb_private.fn_backup_cleanup_track() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
BEGIN
  INSERT INTO eb_private.backup_object_cleanup(generation_id,object_id) VALUES(NEW.generation_id,NEW.id) ON CONFLICT DO NOTHING;
  RETURN NEW;
END $function$;
CREATE TRIGGER tr_backup_upload_cleanup AFTER INSERT OR UPDATE OF state ON eb_private.backup_upload_parts
  FOR EACH ROW WHEN(NEW.state='abandoned') EXECUTE FUNCTION eb_private.fn_backup_cleanup_track();
CREATE TRIGGER tr_backup_catalog_cleanup AFTER INSERT OR UPDATE OF state ON eb_private.backup_catalog_objects
  FOR EACH ROW WHEN(NEW.state='abandoned') EXECUTE FUNCTION eb_private.fn_backup_cleanup_track();
INSERT INTO eb_private.backup_object_cleanup(generation_id,object_id)
  SELECT generation_id,id FROM eb_private.backup_upload_parts WHERE state='abandoned'
  UNION SELECT generation_id,id FROM eb_private.backup_catalog_objects WHERE state='abandoned';

CREATE FUNCTION eb_private.fn_backup_cleanup_allowed(target_generation uuid,target_object uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
  SELECT EXISTS(SELECT 1 FROM eb_private.backup_object_cleanup WHERE generation_id=target_generation AND object_id=target_object)
    AND NOT EXISTS(SELECT 1 FROM eb_private.backup_upload_parts WHERE generation_id=target_generation AND id=target_object AND state<>'abandoned')
    AND NOT EXISTS(SELECT 1 FROM eb_private.backup_catalog_objects WHERE generation_id=target_generation AND id=target_object AND state<>'abandoned')
    AND NOT EXISTS(SELECT 1 FROM public.file_objects WHERE id=target_object AND kind='archive-part')
    AND NOT EXISTS(SELECT 1 FROM public.backup_generations WHERE id=target_generation AND manifest_object_id=target_object);
$function$;

CREATE FUNCTION eb_private.fn_backup_cleanup_claim() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE item eb_private.backup_object_cleanup%ROWTYPE; stamp timestamptz; token uuid;
BEGIN
  PERFORM eb_private.fn_lock_identity();stamp:=clock_timestamp();
  SELECT * INTO item FROM eb_private.backup_object_cleanup c
    WHERE ((c.lease_expires_at IS NULL AND c.next_run_at<=stamp) OR c.lease_expires_at<=stamp)
      AND eb_private.fn_backup_cleanup_allowed(c.generation_id,c.object_id)
    ORDER BY COALESCE(c.lease_expires_at,c.next_run_at),c.created_at,c.generation_id,c.object_id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN jsonb_build_object('state','cleanup-idle');END IF;
  IF item.claim_fence>=9007199254740991 THEN RAISE EXCEPTION 'EB_BACKUP_CLEANUP_EXHAUSTED' USING ERRCODE='22003';END IF;
  BEGIN
    stamp:=clock_timestamp();token:=gen_random_uuid();
    UPDATE eb_private.backup_object_cleanup SET claim_token=token,claim_fence=claim_fence+1,lease_expires_at=stamp+interval '30 seconds'
      WHERE generation_id=item.generation_id AND object_id=item.object_id RETURNING * INTO item;
    IF item.lease_expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'EB_BACKUP_CLEANUP_LEASE_LOST' USING ERRCODE='P0001';END IF;
    RETURN jsonb_build_object('state','cleanup-claimed','generationId',item.generation_id,'objectId',item.object_id,
      'claimToken',item.claim_token,'claimFence',item.claim_fence,'leaseExpiresAt',to_char(item.lease_expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM='EB_BACKUP_CLEANUP_LEASE_LOST' THEN RETURN jsonb_build_object('state','lease-lost');END IF;RAISE;
  END;
END $function$;

CREATE FUNCTION eb_private.fn_backup_cleanup_finish(target_generation uuid,target_object uuid,token uuid,fence_value bigint,absent boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE item eb_private.backup_object_cleanup%ROWTYPE; stamp timestamptz; next_check timestamptz;
BEGIN
  IF target_generation IS NULL OR target_object IS NULL OR token IS NULL OR fence_value IS NULL OR fence_value NOT BETWEEN 1 AND 9007199254740991 OR absent IS NULL THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  PERFORM eb_private.fn_lock_identity();
  SELECT * INTO item FROM eb_private.backup_object_cleanup WHERE generation_id=target_generation AND object_id=target_object FOR UPDATE;
  IF NOT FOUND OR item.claim_token IS DISTINCT FROM token OR item.claim_fence<>fence_value OR item.lease_expires_at<=clock_timestamp() THEN
    RETURN jsonb_build_object('state','lease-lost');END IF;
  IF NOT eb_private.fn_backup_cleanup_allowed(target_generation,target_object) THEN RETURN jsonb_build_object('state','cleanup-blocked');END IF;
  BEGIN
    stamp:=clock_timestamp();next_check:=stamp+CASE WHEN absent THEN interval '1 hour' ELSE make_interval(secs=>LEAST(300,30*(2^LEAST(item.failures,4))::integer)) END;
    UPDATE eb_private.backup_object_cleanup SET claim_token=NULL,lease_expires_at=NULL,next_run_at=next_check,
      failures=CASE WHEN absent THEN 0 ELSE LEAST(failures+1,8) END,
      absence_observed_at=CASE WHEN absent THEN stamp ELSE absence_observed_at END
      WHERE generation_id=target_generation AND object_id=target_object;
    IF item.lease_expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'EB_BACKUP_CLEANUP_LEASE_LOST' USING ERRCODE='P0001';END IF;
    RETURN jsonb_build_object('state',CASE WHEN absent THEN 'cleanup-recorded' ELSE 'cleanup-retry' END,
      'generationId',target_generation,'objectId',target_object,'nextCheckAt',to_char(next_check AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'leaseExpiresAt',to_char(item.lease_expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM='EB_BACKUP_CLEANUP_LEASE_LOST' THEN RETURN jsonb_build_object('state','lease-lost');END IF;RAISE;
  END;
END $function$;

CREATE FUNCTION public.fn_backup_object_cleanup(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE result jsonb;
BEGIN
  IF request IS DISTINCT FROM '{"operation":"claim"}'::jsonb AND (
    NOT eb_private.fn_json_object_shape(request,ARRAY['operation','generationId','objectId','claimToken','claimFence','absent'])
    OR request->>'operation' IS DISTINCT FROM 'finish'
    OR NOT eb_private.fn_json_uuid_valid(request->'generationId') OR NOT eb_private.fn_json_uuid_valid(request->'objectId')
    OR NOT eb_private.fn_json_uuid_valid(request->'claimToken') OR NOT eb_private.fn_json_integer_valid(request->'claimFence',1,9007199254740991)
    OR jsonb_typeof(request->'absent') IS DISTINCT FROM 'boolean') THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  BEGIN
    IF request->>'operation'='claim' THEN result:=eb_private.fn_backup_cleanup_claim();
    ELSE result:=eb_private.fn_backup_cleanup_finish((request->>'generationId')::uuid,(request->>'objectId')::uuid,(request->>'claimToken')::uuid,
      (request->>'claimFence')::numeric::bigint,(request->>'absent')::boolean);END IF;
    IF result->>'state' IN ('cleanup-claimed','cleanup-recorded','cleanup-retry')
      AND (result->>'leaseExpiresAt')::timestamptz<=clock_timestamp() THEN
      RAISE EXCEPTION 'EB_BACKUP_CLEANUP_HANDOFF_REFUSED' USING ERRCODE='P0001';END IF;
    IF request->>'operation'='finish' THEN RETURN result-'leaseExpiresAt';END IF;
    RETURN result;
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM='EB_BACKUP_CLEANUP_HANDOFF_REFUSED' THEN RETURN jsonb_build_object('state','lease-lost');END IF;RAISE;
  END;
END $function$;
REVOKE ALL ON TABLE eb_private.backup_object_cleanup FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION eb_private.fn_backup_cleanup_track(),eb_private.fn_backup_cleanup_allowed(uuid,uuid),eb_private.fn_backup_cleanup_claim(),
  eb_private.fn_backup_cleanup_finish(uuid,uuid,uuid,bigint,boolean),public.fn_backup_object_cleanup(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_backup_object_cleanup(jsonb) TO service_role;

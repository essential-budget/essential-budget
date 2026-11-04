-- Storage bytes remain private until the complete restored graph is published.
CREATE TABLE eb_private.portable_restore_images (
  stage_id uuid NOT NULL REFERENCES eb_private.portable_restore_sessions(id) ON DELETE RESTRICT,
  source_id uuid NOT NULL,
  object_id uuid NOT NULL UNIQUE,
  metadata jsonb NOT NULL CHECK(metadata=eb_private.fn_image_metadata_input(metadata)),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  verified_at timestamptz,
  PRIMARY KEY(stage_id,source_id),
  CHECK(source_id<>object_id)
);
CREATE TABLE eb_private.portable_restore_image_cleanup (
  object_id uuid PRIMARY KEY,
  stage_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  next_run_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  claim_token uuid,
  claim_fence public.nonnegative_integer NOT NULL DEFAULT 0,
  lease_expires_at timestamptz,
  failures integer NOT NULL DEFAULT 0 CHECK(failures BETWEEN 0 AND 8),
  absence_observed_at timestamptz,
  CHECK((claim_token IS NULL)=(lease_expires_at IS NULL))
);
ALTER TABLE eb_private.portable_restore_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE eb_private.portable_restore_image_cleanup ENABLE ROW LEVEL SECURITY;
CREATE INDEX idx_portable_restore_image_cleanup_due ON eb_private.portable_restore_image_cleanup(next_run_at,object_id) WHERE lease_expires_at IS NULL;
CREATE INDEX idx_portable_restore_image_cleanup_expiry ON eb_private.portable_restore_image_cleanup(lease_expires_at) WHERE lease_expires_at IS NOT NULL;

CREATE FUNCTION eb_private.fn_portable_restore_image_context(target uuid,source uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE chosen uuid[]; selected_id uuid; item eb_private.portable_restore_rows%ROWTYPE; metadata_value jsonb; expiry timestamptz;
BEGIN
  chosen:=eb_private.fn_portable_restore_selection(target);
  SELECT * INTO item FROM eb_private.portable_restore_rows WHERE stage_id=target AND entity='file-object' AND source_key=jsonb_build_array(source);
  IF NOT FOUND OR item.destination_id IS NULL OR item.projected_payload IS NULL
    OR item.projected_payload IS DISTINCT FROM eb_private.fn_portable_restore_project_row(target,'file-object',item.source_key)
    OR item.projected_key IS DISTINCT FROM eb_private.fn_portable_restore_key(target,'file-object',item.source_key)
    OR item.projected_payload->>'id' IS DISTINCT FROM item.destination_id::text
    OR item.projected_payload->>'kind' IS DISTINCT FROM 'image' OR item.projected_payload->>'state' IS DISTINCT FROM 'confirmed'
    OR item.projected_payload->>'confirmed_at' IS NULL THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  metadata_value:=eb_private.fn_image_metadata_input(jsonb_build_object('mimeType',item.projected_payload->'mime_type',
    'sha256',item.projected_payload->'sha256','byteSize',(item.projected_payload->>'byte_size')::bigint,
    'width',item.projected_payload->'width','height',item.projected_payload->'height'));
  IF EXISTS(SELECT 1 FROM public.file_objects WHERE id=item.destination_id)
    OR EXISTS(SELECT 1 FROM eb_private.portable_restore_image_cleanup WHERE object_id=item.destination_id) THEN
    RAISE EXCEPTION 'EB_CONFLICT' USING ERRCODE='40001';END IF;
  FOREACH selected_id IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(selected_id);END LOOP;
  SELECT min(expires_at) INTO expiry FROM eb_private.portable_restore_sessions WHERE id=ANY(chosen);
  RETURN jsonb_build_object('stageId',target,'sourceObjectId',source,'objectId',item.destination_id,'metadata',metadata_value,
    'leaseExpiresAt',to_char(expiry AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
END $function$;

CREATE FUNCTION eb_private.fn_portable_restore_image_reserve(target uuid,source uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE work jsonb; prior eb_private.portable_restore_images%ROWTYPE;
BEGIN
  work:=eb_private.fn_portable_restore_image_context(target,source);
  SELECT * INTO prior FROM eb_private.portable_restore_images WHERE stage_id=target AND source_id=source;
  IF FOUND THEN
    IF prior.object_id IS DISTINCT FROM (work->>'objectId')::uuid OR prior.metadata IS DISTINCT FROM work->'metadata' THEN
      RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  ELSE
    INSERT INTO eb_private.portable_restore_images(stage_id,source_id,object_id,metadata)
      VALUES(target,source,(work->>'objectId')::uuid,work->'metadata') RETURNING * INTO prior;
  END IF;
  work:=eb_private.fn_portable_restore_image_context(target,source);
  RETURN work||jsonb_build_object('state',CASE WHEN prior.verified_at IS NULL THEN 'image-reserved' ELSE 'image-verified' END);
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'EB_CONFLICT' USING ERRCODE='40001';
END $function$;

-- Only a trusted byte verifier may call this private attestation boundary.
-- It must decode the immutable stored object and attest its actual full metadata.
CREATE FUNCTION eb_private.fn_portable_restore_image_verify(target uuid,source uuid,actual jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE work jsonb; metadata_value jsonb; item eb_private.portable_restore_images%ROWTYPE;
BEGIN
  work:=eb_private.fn_portable_restore_image_context(target,source);
  metadata_value:=eb_private.fn_image_metadata_input(actual);
  SELECT * INTO item FROM eb_private.portable_restore_images WHERE stage_id=target AND source_id=source;
  IF NOT FOUND OR item.object_id IS DISTINCT FROM (work->>'objectId')::uuid OR item.metadata IS DISTINCT FROM work->'metadata' THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  IF metadata_value IS DISTINCT FROM item.metadata THEN RAISE EXCEPTION 'EB_IMAGE_MISMATCH' USING ERRCODE='22023';END IF;
  UPDATE eb_private.portable_restore_images SET verified_at=COALESCE(verified_at,clock_timestamp()) WHERE stage_id=target AND source_id=source;
  work:=eb_private.fn_portable_restore_image_context(target,source);
  RETURN work||jsonb_build_object('state','image-verified');
END $function$;

CREATE FUNCTION eb_private.fn_portable_restore_images_complete(target uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE chosen uuid[]; selected_id uuid; stage eb_private.portable_restore_sessions%ROWTYPE; expected bigint; actual bigint; total numeric:=0; item record; work jsonb;
BEGIN
  chosen:=eb_private.fn_portable_restore_selection(target);
  FOREACH selected_id IN ARRAY chosen LOOP
    SELECT * INTO stage FROM eb_private.portable_restore_sessions WHERE id=selected_id;
    expected:=(stage.manifest->>'imageCount')::bigint;
    IF stage.projection_offset<>(SELECT count(*) FROM eb_private.portable_restore_rows WHERE stage_id=selected_id)
      OR EXISTS(SELECT 1 FROM eb_private.portable_restore_rows WHERE stage_id=selected_id AND projected_payload IS NULL)
      OR expected<>(SELECT count(*) FROM eb_private.portable_restore_rows WHERE stage_id=selected_id AND entity='file-object') THEN
      RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    SELECT count(*) INTO actual FROM eb_private.portable_restore_images WHERE stage_id=selected_id;
    IF actual<>expected THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    FOR item IN SELECT * FROM eb_private.portable_restore_images WHERE stage_id=selected_id ORDER BY source_id LOOP
      work:=eb_private.fn_portable_restore_image_context(selected_id,item.source_id);
      IF item.verified_at IS NULL OR item.object_id IS DISTINCT FROM (work->>'objectId')::uuid OR item.metadata IS DISTINCT FROM work->'metadata' THEN
        RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    END LOOP;
    total:=total+actual;
  END LOOP;
  IF total>9007199254740991 THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  FOREACH selected_id IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(selected_id);END LOOP;
  RETURN jsonb_build_object('stageId',target,'selectedStages',cardinality(chosen),'images',total,'state','images-verified');
END $function$;

CREATE FUNCTION eb_private.fn_portable_restore_image_track() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
BEGIN
  INSERT INTO eb_private.portable_restore_image_cleanup(object_id,stage_id) VALUES(OLD.object_id,OLD.stage_id) ON CONFLICT DO NOTHING;
  RETURN OLD;
END $function$;
CREATE TRIGGER tr_portable_restore_images_00_lock BEFORE DELETE ON eb_private.portable_restore_images
  FOR EACH STATEMENT EXECUTE FUNCTION eb_private.fn_lock_identity_statement();
CREATE TRIGGER tr_portable_restore_images_cleanup BEFORE DELETE ON eb_private.portable_restore_images
  FOR EACH ROW EXECUTE FUNCTION eb_private.fn_portable_restore_image_track();

-- Retired identities are never reusable: even a timed-out deletion may finish late.
-- Active reservations admit only their exact confirmed native row (including a
-- rollback-only financial trial). Ordinary pending uploads cannot occupy the ID.
CREATE FUNCTION eb_private.fn_guard_restore_image_identity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE reserved eb_private.portable_restore_images%ROWTYPE; expected public.file_objects%ROWTYPE;
BEGIN
  IF EXISTS(SELECT 1 FROM eb_private.portable_restore_image_cleanup WHERE object_id=NEW.id) THEN
    RAISE EXCEPTION 'EB_CONFLICT' USING ERRCODE='40001';END IF;
  SELECT * INTO reserved FROM eb_private.portable_restore_images WHERE object_id=NEW.id;
  IF FOUND THEN
    SELECT r.* INTO expected FROM eb_private.portable_restore_rows s
      CROSS JOIN LATERAL jsonb_populate_record(NULL::public.file_objects,s.projected_payload) r
      WHERE s.stage_id=reserved.stage_id AND s.entity='file-object' AND s.source_key=jsonb_build_array(reserved.source_id);
    IF NOT FOUND OR NEW IS DISTINCT FROM expected OR NEW.kind<>'image' OR NEW.state<>'confirmed' THEN
      RAISE EXCEPTION 'EB_CONFLICT' USING ERRCODE='40001';END IF;
  END IF;
  RETURN NEW;
END $function$;
DROP TRIGGER tr_file_objects_00_lock ON public.file_objects;
CREATE TRIGGER tr_file_objects_00_lock BEFORE INSERT OR UPDATE OR DELETE ON public.file_objects
  FOR EACH STATEMENT EXECUTE FUNCTION eb_private.fn_lock_identity_statement();
CREATE TRIGGER tr_file_objects_restore_identity BEFORE INSERT ON public.file_objects
  FOR EACH ROW EXECUTE FUNCTION eb_private.fn_guard_restore_image_identity();

CREATE FUNCTION eb_private.fn_portable_restore_image_cleanup_allowed(target uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $function$
  SELECT EXISTS(SELECT 1 FROM eb_private.portable_restore_image_cleanup WHERE object_id=target)
    AND NOT EXISTS(SELECT 1 FROM eb_private.portable_restore_images WHERE object_id=target)
    AND NOT EXISTS(SELECT 1 FROM public.file_objects WHERE id=target);
$function$;

CREATE FUNCTION eb_private.fn_portable_restore_image_cleanup_claim() RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE item eb_private.portable_restore_image_cleanup%ROWTYPE; stamp timestamptz;
BEGIN
  PERFORM eb_private.fn_lock_identity();stamp:=clock_timestamp();
  SELECT * INTO item FROM eb_private.portable_restore_image_cleanup c
    WHERE ((c.lease_expires_at IS NULL AND c.next_run_at<=stamp) OR c.lease_expires_at<=stamp)
      AND eb_private.fn_portable_restore_image_cleanup_allowed(c.object_id)
    ORDER BY COALESCE(c.lease_expires_at,c.next_run_at),c.object_id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN jsonb_build_object('state','cleanup-idle');END IF;
  IF item.claim_fence>=9007199254740991 THEN RAISE EXCEPTION 'EB_RECOVERY_FAILED' USING ERRCODE='55000';END IF;
  UPDATE eb_private.portable_restore_image_cleanup SET claim_token=gen_random_uuid(),claim_fence=claim_fence+1,
    lease_expires_at=clock_timestamp()+interval '30 seconds' WHERE object_id=item.object_id RETURNING * INTO item;
  IF item.lease_expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'EB_RECOVERY_FAILED' USING ERRCODE='55000';END IF;
  RETURN jsonb_build_object('state','cleanup-claimed','objectId',item.object_id,'claimToken',item.claim_token,
    'claimFence',item.claim_fence,'leaseExpiresAt',to_char(item.lease_expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
END $function$;

CREATE FUNCTION eb_private.fn_portable_restore_image_cleanup_finish(target uuid,token uuid,fence_value bigint,absent boolean) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE item eb_private.portable_restore_image_cleanup%ROWTYPE; stamp timestamptz; next_check timestamptz;
BEGIN
  IF target IS NULL OR token IS NULL OR fence_value IS NULL OR fence_value NOT BETWEEN 1 AND 9007199254740991 OR absent IS NULL THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  PERFORM eb_private.fn_lock_identity();
  SELECT * INTO item FROM eb_private.portable_restore_image_cleanup WHERE object_id=target FOR UPDATE;
  IF NOT FOUND OR item.claim_token IS DISTINCT FROM token OR item.claim_fence<>fence_value OR item.lease_expires_at<=clock_timestamp() THEN
    RETURN jsonb_build_object('state','lease-lost');END IF;
  IF NOT eb_private.fn_portable_restore_image_cleanup_allowed(target) THEN RETURN jsonb_build_object('state','cleanup-blocked');END IF;
  stamp:=clock_timestamp();next_check:=stamp+CASE WHEN absent THEN interval '1 hour' ELSE make_interval(secs=>LEAST(300,30*(2^LEAST(item.failures,4))::integer)) END;
  UPDATE eb_private.portable_restore_image_cleanup SET claim_token=NULL,lease_expires_at=NULL,next_run_at=next_check,
    failures=CASE WHEN absent THEN 0 ELSE LEAST(failures+1,8) END,absence_observed_at=CASE WHEN absent THEN stamp ELSE absence_observed_at END WHERE object_id=target;
  IF item.lease_expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'EB_RECOVERY_FAILED' USING ERRCODE='55000';END IF;
  RETURN jsonb_build_object('state',CASE WHEN absent THEN 'cleanup-recorded' ELSE 'cleanup-retry' END,'objectId',target,
    'nextCheckAt',to_char(next_check AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
END $function$;

CREATE OR REPLACE FUNCTION eb_private.fn_portable_restore_purge(target uuid,expired_only boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE actor uuid; stage eb_private.portable_restore_sessions%ROWTYPE; relation_name text; remaining integer:=256; removed integer; total integer:=0;
BEGIN
  IF target IS NULL OR expired_only IS NULL THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  PERFORM eb_private.fn_lock_identity();
  IF NOT expired_only THEN actor:=eb_private.fn_require_mutation_actor(); END IF;
  SELECT * INTO stage FROM eb_private.portable_restore_sessions WHERE id=target FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('state','absent','removed',0); END IF;
  IF expired_only THEN
    IF stage.expires_at>clock_timestamp() AND stage.state<>'discarding' THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  ELSIF stage.actor_id<>actor OR stage.instance_id<>(SELECT instance_id FROM eb_private.identity_state WHERE singleton) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  UPDATE eb_private.portable_restore_sessions SET state='discarding' WHERE id=target;
  FOREACH relation_name IN ARRAY ARRAY['portable_restore_images','portable_restore_actor_ids','portable_restore_historical_ids','portable_restore_receipts','portable_restore_fragments','portable_restore_rows','portable_restore_streams'] LOOP
    EXIT WHEN remaining=0;
    EXECUTE format('DELETE FROM eb_private.%I WHERE ctid IN (SELECT ctid FROM eb_private.%I WHERE stage_id=$1 LIMIT $2)',relation_name,relation_name) USING target,remaining;
    GET DIAGNOSTICS removed=ROW_COUNT;total:=total+removed;remaining:=remaining-removed;
  END LOOP;
  IF remaining>0 THEN DELETE FROM eb_private.portable_restore_sessions WHERE id=target;total:=total+1; END IF;
  IF NOT expired_only AND eb_private.fn_require_mutation_actor() IS DISTINCT FROM actor THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('state',CASE WHEN remaining>0 THEN 'absent' ELSE 'discarding' END,'removed',total);
END $function$;

REVOKE ALL ON TABLE eb_private.portable_restore_images,eb_private.portable_restore_image_cleanup FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION eb_private.fn_portable_restore_image_context(uuid,uuid),eb_private.fn_portable_restore_image_reserve(uuid,uuid),
  eb_private.fn_portable_restore_image_verify(uuid,uuid,jsonb),eb_private.fn_portable_restore_images_complete(uuid),
  eb_private.fn_portable_restore_image_track(),eb_private.fn_guard_restore_image_identity(),eb_private.fn_portable_restore_image_cleanup_allowed(uuid),
  eb_private.fn_portable_restore_image_cleanup_claim(),eb_private.fn_portable_restore_image_cleanup_finish(uuid,uuid,bigint,boolean)
  FROM PUBLIC,anon,authenticated,service_role;

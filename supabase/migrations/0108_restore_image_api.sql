-- Separate trusted stored-byte evidence from current-user restore confirmation.
ALTER TABLE eb_private.portable_restore_images ADD COLUMN attested_metadata jsonb
  CHECK(attested_metadata IS NULL OR attested_metadata=metadata);

-- Trusted storage evidence may be recorded without inventing a user's JWT.
-- It cannot mark an image verified or publish rows; confirmation needs the user.
CREATE FUNCTION eb_private.fn_restore_image_attestation_context(target_object uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE image eb_private.portable_restore_images%ROWTYPE;stage eb_private.portable_restore_sessions%ROWTYPE;
  selected_id uuid;peer eb_private.portable_restore_sessions%ROWTYPE;deadline timestamptz;
BEGIN
  PERFORM eb_private.fn_lock_identity();
  SELECT * INTO image FROM eb_private.portable_restore_images WHERE object_id=target_object FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  SELECT * INTO stage FROM eb_private.portable_restore_sessions WHERE id=image.stage_id FOR UPDATE;
  IF NOT FOUND OR stage.mapping_selection IS NULL OR NOT(stage.id=ANY(stage.mapping_selection))
    OR stage.instance_id IS DISTINCT FROM (SELECT instance_id FROM eb_private.identity_state WHERE singleton)
    OR NOT eb_private.fn_identity_active(stage.actor_id)
    OR NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=stage.actor_id)
    OR EXISTS(SELECT 1 FROM public.file_objects WHERE id=image.object_id)
    OR EXISTS(SELECT 1 FROM eb_private.portable_restore_image_cleanup WHERE object_id=image.object_id) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  FOREACH selected_id IN ARRAY stage.mapping_selection LOOP
    SELECT * INTO peer FROM eb_private.portable_restore_sessions WHERE id=selected_id FOR UPDATE;
    IF NOT FOUND OR peer.actor_id<>stage.actor_id OR peer.instance_id<>stage.instance_id
      OR peer.mapping_selection IS DISTINCT FROM stage.mapping_selection OR peer.state<>'rows-ready'
      OR peer.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'EB_RECOVERY_FAILED' USING ERRCODE='55000';END IF;
    deadline:=least(deadline,peer.expires_at);
  END LOOP;
  RETURN jsonb_build_object('stageId',image.stage_id,'sourceObjectId',image.source_id,'objectId',image.object_id,
    'metadata',image.metadata,'leaseExpiresAt',to_char(deadline AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_restore_image_attestation_context(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.fn_restore_image_prepare(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['stageId','sourceObjectId'])
    OR NOT eb_private.fn_json_uuid_valid(request->'stageId') OR NOT eb_private.fn_json_uuid_valid(request->'sourceObjectId') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  RETURN eb_private.fn_portable_restore_image_reserve((request->>'stageId')::uuid,(request->>'sourceObjectId')::uuid);
END $function$;

CREATE FUNCTION public.fn_restore_image_attest(request jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE target_object uuid;work jsonb;current_work jsonb;actual jsonb;deadline timestamptz;
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['objectId','metadata']) OR NOT eb_private.fn_json_uuid_valid(request->'objectId') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  target_object:=(request->>'objectId')::uuid;actual:=eb_private.fn_image_metadata_input(request->'metadata');
  work:=eb_private.fn_restore_image_attestation_context(target_object);deadline:=(work->>'leaseExpiresAt')::timestamptz;
  IF actual IS DISTINCT FROM work->'metadata' THEN RAISE EXCEPTION 'EB_IMAGE_MISMATCH' USING ERRCODE='22023';END IF;
  UPDATE eb_private.portable_restore_images SET attested_metadata=actual WHERE object_id=target_object;
  current_work:=eb_private.fn_restore_image_attestation_context(target_object);
  IF current_work IS DISTINCT FROM work OR deadline<=clock_timestamp() THEN
    RAISE EXCEPTION 'EB_RECOVERY_FAILED' USING ERRCODE='55000';END IF;
  RETURN true;
END $function$;

-- The caller may retain an earlier admitted deadline, never extend authority by
-- supplying a later one. Renewal during byte transfer cannot revive expired work.
CREATE FUNCTION public.fn_restore_image_confirm(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE target uuid;source uuid;work jsonb;actual jsonb;deadline timestamptz;result jsonb;
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['stageId','sourceObjectId','leaseExpiresAt'])
    OR NOT eb_private.fn_json_uuid_valid(request->'stageId') OR NOT eb_private.fn_json_uuid_valid(request->'sourceObjectId')
    OR jsonb_typeof(request->'leaseExpiresAt') IS DISTINCT FROM 'string'
    OR request->>'leaseExpiresAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$' THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  deadline:=(request->>'leaseExpiresAt')::timestamptz;
  IF to_char(deadline AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')<>request->>'leaseExpiresAt' THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  target:=(request->>'stageId')::uuid;source:=(request->>'sourceObjectId')::uuid;
  work:=eb_private.fn_portable_restore_image_context(target,source);
  IF deadline<=clock_timestamp() OR deadline>(work->>'leaseExpiresAt')::timestamptz THEN
    RAISE EXCEPTION 'EB_RECOVERY_FAILED' USING ERRCODE='55000';END IF;
  SELECT i.attested_metadata INTO actual FROM eb_private.portable_restore_images i WHERE i.stage_id=target AND i.source_id=source;
  IF NOT FOUND OR actual IS NULL THEN RAISE EXCEPTION 'EB_FILE_UNAVAILABLE' USING ERRCODE='P0001';END IF;
  result:=eb_private.fn_portable_restore_image_verify(target,source,actual);
  IF deadline<=clock_timestamp() THEN RAISE EXCEPTION 'EB_RECOVERY_FAILED' USING ERRCODE='55000';END IF;
  RETURN result||jsonb_build_object('leaseExpiresAt',request->'leaseExpiresAt');
EXCEPTION WHEN data_exception THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';
END $function$;
REVOKE ALL ON FUNCTION public.fn_restore_image_prepare(jsonb),public.fn_restore_image_attest(jsonb),public.fn_restore_image_confirm(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_restore_image_prepare(jsonb),public.fn_restore_image_confirm(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_restore_image_attest(jsonb) TO service_role;

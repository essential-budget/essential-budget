-- Resolve uncertain admission without inferring absence from permission errors.
CREATE FUNCTION public.fn_restore_admission(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid;instance uuid;request_id_value uuid;target uuid;normalized jsonb;fingerprint text;
  prior public.mutation_receipts%ROWTYPE;stage eb_private.portable_restore_sessions%ROWTYPE;result jsonb;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION 'EB_CONFLICT' USING ERRCODE='40001';END IF;
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['requestId','stageId','preferences'])
    OR NOT eb_private.fn_json_uuid_valid(request->'requestId') OR NOT eb_private.fn_json_uuid_valid(request->'stageId')
    OR NOT eb_private.fn_json_object_shape(request->'preferences',ARRAY['settings','notifications','expectedSha256'])
    OR (request->'preferences'->>'settings' IN ('keep-current','use-backup')) IS NOT TRUE
    OR (request->'preferences'->>'notifications' IN ('keep-current','use-backup')) IS NOT TRUE
    OR jsonb_typeof(request->'preferences'->'expectedSha256') IS DISTINCT FROM 'string'
    OR request->'preferences'->>'expectedSha256' !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  -- Same lock order as admission: a pending commit must settle before resolution.
  PERFORM pg_advisory_xact_lock(hashtextextended('essential-budget:hosted-dispatch',0));
  actor:=eb_private.fn_require_restore_actor();
  SELECT instance_id INTO instance FROM eb_private.identity_state WHERE singleton;
  request_id_value:=(request->>'requestId')::uuid;target:=(request->>'stageId')::uuid;
  normalized:=request||jsonb_build_object('requestId',request_id_value,'stageId',target);
  fingerprint:=encode(sha256(convert_to(normalized::text,'UTF8')),'hex');
  result:=jsonb_build_object('requestId',request_id_value,'stageId',target);
  SELECT * INTO prior FROM public.mutation_receipts WHERE actor_id=actor AND request_id=request_id_value;
  IF FOUND THEN
    IF prior.command<>'restore.commit' OR prior.input_sha256<>fingerprint THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
    IF NOT EXISTS(SELECT 1 FROM eb_private.portable_restore_job_requests r WHERE r.actor_id=actor
      AND r.request_id=request_id_value AND r.instance_id=instance AND r.request=normalized) THEN
      RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
    RETURN result||jsonb_build_object('state','submitted','receipt',prior.result);
  END IF;
  -- Stage IDs are allocated privately and their owner/instance never changes.
  -- Lock an owned stage against renewal before classifying expiry. An absent,
  -- discarding or expired stage cannot admit a later request for this target.
  SELECT * INTO stage FROM eb_private.portable_restore_sessions
    WHERE id=target AND actor_id=actor AND instance_id=instance FOR UPDATE;
  IF NOT FOUND OR stage.state='discarding' OR stage.expires_at<=clock_timestamp() THEN
    RETURN result||jsonb_build_object('state','absent');
  END IF;
  RETURN result||jsonb_build_object('state','prepared');
END $function$;
REVOKE ALL ON FUNCTION public.fn_restore_admission(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_restore_admission(jsonb) TO authenticated;

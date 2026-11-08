-- Current members prepare isolated imports. Publication remains a separate durable job.
CREATE FUNCTION public.fn_restore_stage(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE operation text;target uuid;actor uuid;chosen uuid[];selected_id uuid;result jsonb;
  stage eb_private.portable_restore_sessions%ROWTYPE;streams jsonb;validation jsonb;
BEGIN
  operation:=request->>'operation';
  IF operation='begin' THEN
    IF NOT eb_private.fn_json_object_shape(request,ARRAY['operation','requestId','manifest']) THEN
      RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    result:=eb_private.fn_portable_restore_begin(request-'operation');
    RETURN result||jsonb_build_object('operation',operation,'requestId',(request->>'requestId')::uuid);
  END IF;
  IF operation NOT IN ('append','finish','select','project','review','status','renew','discard') OR operation IS NULL
    OR NOT eb_private.fn_json_uuid_valid(request->'stageId') THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  target:=(request->>'stageId')::uuid;
  IF operation='append' THEN
    IF NOT eb_private.fn_json_object_shape(request,ARRAY['operation','stageId','entity','offset','payload'])
      OR jsonb_typeof(request->'entity') IS DISTINCT FROM 'string'
      OR NOT eb_private.fn_json_integer_valid(request->'offset',0,9007199254740991)
      OR jsonb_typeof(request->'payload') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    result:=eb_private.fn_portable_restore_append(target,request->>'entity',(request->>'offset')::numeric::bigint,request->>'payload');
  ELSIF operation='select' THEN
    IF NOT eb_private.fn_json_object_shape(request,ARRAY['operation','stageId','selectedStageIds'])
      OR jsonb_typeof(request->'selectedStageIds') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    IF EXISTS(SELECT 1 FROM jsonb_array_elements(request->'selectedStageIds') v WHERE NOT eb_private.fn_json_uuid_valid(v)) THEN
      RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    SELECT array_agg(v::uuid) INTO chosen FROM jsonb_array_elements_text(request->'selectedStageIds') v;
    result:=eb_private.fn_portable_restore_map(target,chosen);
    PERFORM eb_private.fn_portable_restore_history_map(target);
    PERFORM eb_private.fn_portable_restore_actor_map(target);
  ELSIF operation='project' THEN
    IF NOT eb_private.fn_json_object_shape(request,ARRAY['operation','stageId','offset'])
      OR NOT eb_private.fn_json_integer_valid(request->'offset',0,9007199254740991) THEN
      RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    result:=eb_private.fn_portable_restore_project_step(target,(request->>'offset')::numeric::bigint);
  ELSE
    IF NOT eb_private.fn_json_object_shape(request,ARRAY['operation','stageId']) THEN
      RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    IF operation='finish' THEN
      result:=eb_private.fn_portable_restore_rows_finish(target);
    ELSIF operation='discard' THEN
      -- The maintenance-only expired flag and image attestations never come from a client.
      result:=eb_private.fn_portable_restore_purge(target,false)||jsonb_build_object('stageId',target);
    ELSIF operation='review' THEN
      validation:=eb_private.fn_portable_restore_validate_financial(target);
      result:=jsonb_build_object('stageId',target,'state','reviewed','validation',validation,
        'images',eb_private.fn_portable_restore_images_complete(target),
        'preferences',eb_private.fn_portable_restore_preferences(target));
    ELSE
      actor:=eb_private.fn_portable_restore_require(target);
      SELECT * INTO stage FROM eb_private.portable_restore_sessions WHERE id=target;
      IF operation='renew' THEN
        chosen:=COALESCE(stage.mapping_selection,ARRAY[target]);
        -- Check every old lease before extending any of them. Never revive expired work.
        FOREACH selected_id IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(selected_id);END LOOP;
        UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()+interval '1 hour' WHERE id=ANY(chosen);
        FOREACH selected_id IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(selected_id);END LOOP;
        SELECT * INTO stage FROM eb_private.portable_restore_sessions WHERE id=target;
      END IF;
      SELECT COALESCE(jsonb_agg(jsonb_build_object('entity',s.entity,'nextOffset',s.byte_count,'rows',s.row_count,
        'pendingBytes',s.pending_bytes) ORDER BY s.entity),'[]'::jsonb) INTO streams
        FROM eb_private.portable_restore_streams s WHERE s.stage_id=target;
      result:=jsonb_build_object('stageId',target,'state',stage.state,'sourceId',stage.manifest->'sourceId',
        'generationId',stage.manifest->'generationId','scope',stage.manifest->'scope',
        'expiresAt',to_char(stage.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'selectedStageIds',stage.mapping_selection,'projectionOffset',stage.projection_offset,'streams',streams);
      IF eb_private.fn_portable_restore_require(target) IS DISTINCT FROM actor THEN
        RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
    END IF;
  END IF;
  RETURN result||jsonb_build_object('operation',operation);
END $function$;
REVOKE ALL ON FUNCTION public.fn_restore_stage(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_restore_stage(jsonb) TO authenticated;

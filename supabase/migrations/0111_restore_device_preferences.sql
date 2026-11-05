-- Only projected source display choices cross this bounded read boundary.
-- Destination settings and this device remain unchanged until explicit adoption.
CREATE FUNCTION eb_private.fn_portable_restore_device_preferences(target uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE chosen uuid[];selected_id uuid;personal uuid;personal_count bigint;source_value jsonb;display_value jsonb;result jsonb;
BEGIN
  chosen:=eb_private.fn_portable_restore_selection(target);
  FOREACH selected_id IN ARRAY chosen LOOP
    IF EXISTS(SELECT 1 FROM eb_private.portable_restore_rows WHERE stage_id=selected_id AND projected_payload IS NULL)
      OR (SELECT projection_offset FROM eb_private.portable_restore_sessions WHERE id=selected_id)
        IS DISTINCT FROM (SELECT count(*) FROM eb_private.portable_restore_rows WHERE stage_id=selected_id) THEN
      RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  END LOOP;
  SELECT count(*),(array_agg(id))[1] INTO personal_count,personal FROM eb_private.portable_restore_sessions
    WHERE id=ANY(chosen) AND manifest->>'scope'='personal-assets';
  IF personal_count>1 THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  IF personal IS NOT NULL THEN
    SELECT projected_payload INTO STRICT source_value FROM eb_private.portable_restore_rows
      WHERE stage_id=personal AND entity='user-settings';
    display_value:=(source_value->>'display_preferences')::jsonb;
    IF NOT eb_private.fn_display_preferences_valid(display_value) THEN
      RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    result:=jsonb_build_object('language',source_value->'interface_language','formatLocale',source_value->'format_locale',
      'theme',CASE WHEN source_value->>'appearance'='device' THEN 'system' ELSE source_value->>'appearance' END);
    IF display_value ? 'fontScale' THEN result:=result||jsonb_build_object('fontScale',display_value->'fontScale');END IF;
  END IF;
  FOREACH selected_id IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(selected_id);END LOOP;
  RETURN jsonb_build_object('stageId',target,'personalStageId',personal,'preferences',result);
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_portable_restore_device_preferences(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.fn_restore_stage(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE operation text;target uuid;actor uuid;chosen uuid[];selected_id uuid;result jsonb;
  stage eb_private.portable_restore_sessions%ROWTYPE;streams jsonb;validation jsonb;original_deadline timestamptz;
BEGIN
  operation:=request->>'operation';
  IF operation='begin' THEN
    IF NOT eb_private.fn_json_object_shape(request,ARRAY['operation','requestId','manifest']) THEN
      RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    result:=eb_private.fn_portable_restore_begin(request-'operation');
    RETURN result||jsonb_build_object('operation',operation,'requestId',(request->>'requestId')::uuid);
  END IF;
  IF operation NOT IN ('append','finish','select','project','review','device-preferences','status','renew','discard') OR operation IS NULL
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
      PERFORM eb_private.fn_lock_identity();
      IF EXISTS(SELECT 1 FROM eb_private.portable_restore_job_requests r JOIN public.jobs j ON j.id=r.job_id
        WHERE target=ANY(r.selected_stage_ids) AND j.state IN ('queued','running','retry-wait','uncertain')) THEN
        -- Check ownership before reporting that this stage belongs to active work.
        PERFORM eb_private.fn_portable_restore_require(target);
        RAISE EXCEPTION 'EB_CONFLICT' USING ERRCODE='40001';END IF;
      -- The maintenance-only expired flag and image attestations never come from a client.
      result:=eb_private.fn_portable_restore_purge(target,false)||jsonb_build_object('stageId',target);
    ELSIF operation='device-preferences' THEN
      result:=eb_private.fn_portable_restore_device_preferences(target);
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
        SELECT min(expires_at) INTO original_deadline FROM eb_private.portable_restore_sessions WHERE id=ANY(chosen);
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
  IF operation='renew' AND (original_deadline IS NULL OR original_deadline<=clock_timestamp()) THEN
    RAISE EXCEPTION 'EB_RECOVERY_FAILED' USING ERRCODE='55000';END IF;
  RETURN result||jsonb_build_object('operation',operation);
END $function$;

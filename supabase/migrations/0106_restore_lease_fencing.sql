-- Retain the prior lease through extension; late expiry rolls back the whole unit.
CREATE OR REPLACE FUNCTION eb_private.fn_portable_restore_append(target uuid,kind text,at_byte bigint,encoded text) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE actor uuid; stage eb_private.portable_restore_sessions%ROWTYPE; stream eb_private.portable_restore_streams%ROWTYPE;
  prior eb_private.portable_restore_receipts%ROWTYPE; bytes bytea; digest text; size integer; cursor_value integer:=1; boundary integer;
  prefix bytea; wire jsonb; profile jsonb; source_key_value jsonb; source uuid; ownership text; result jsonb;
BEGIN
  IF target IS NULL OR kind IS NULL OR at_byte IS NULL OR at_byte NOT BETWEEN 0 AND 9007199254740991
    OR encoded IS NULL OR octet_length(encoded) NOT BETWEEN 4 AND 87384 THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  bytes:=decode(encoded,'base64');size:=octet_length(bytes);
  IF size NOT BETWEEN 1 AND 65536 OR replace(encode(bytes,'base64'),E'\n','')<>encoded OR at_byte::numeric+size>9007199254740991 THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  actor:=eb_private.fn_portable_restore_require(target);
  SELECT * INTO stage FROM eb_private.portable_restore_sessions WHERE id=target;
  SELECT * INTO stream FROM eb_private.portable_restore_streams WHERE stage_id=target AND entity=kind;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  digest:=encode(sha256(bytes),'hex');
  SELECT * INTO prior FROM eb_private.portable_restore_receipts WHERE stage_id=target AND entity=kind AND byte_offset=at_byte;
  IF FOUND THEN
    IF prior.byte_count<>size OR prior.sha256<>digest THEN RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023'; END IF;
    PERFORM eb_private.fn_portable_restore_require(target);
    RETURN prior.result;
  END IF;
  IF stage.state<>'receiving' OR stream.byte_count<>at_byte THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  source:=(stage.manifest->>'sourceId')::uuid;profile:=eb_private.fn_portable_row_profile()->kind;
  WHILE cursor_value<=size LOOP
    boundary:=position(decode('0a','hex') IN substring(bytes FROM cursor_value));
    IF boundary=0 THEN
      INSERT INTO eb_private.portable_restore_fragments(stage_id,entity,byte_offset,payload)
        VALUES(target,kind,at_byte+cursor_value-1,replace(encode(substring(bytes FROM cursor_value),'base64'),E'\n',''));
      stream.pending_bytes:=stream.pending_bytes+size-cursor_value+1;
      EXIT;
    END IF;
    SELECT COALESCE(string_agg(decode(f.payload,'base64'),''::bytea ORDER BY f.byte_offset),''::bytea) INTO prefix
      FROM eb_private.portable_restore_fragments f WHERE stage_id=target AND entity=kind;
    IF octet_length(prefix)<>stream.pending_bytes THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
    wire:=eb_private.fn_portable_row_validate(kind,stage.manifest->>'scope',convert_from(prefix||substring(bytes FROM cursor_value FOR boundary-1),'UTF8'));
    IF stage.manifest->>'scope'='budget' THEN
      IF (kind='budget' AND (wire->>'id')::uuid IS DISTINCT FROM source)
        OR (wire ? 'budget_id' AND (wire->>'budget_id')::uuid IS DISTINCT FROM source)
        OR (profile->>'scope'='dual' AND wire->'owner_user_id'<>'null'::jsonb) THEN
        RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
    ELSE
      FOR ownership IN SELECT jsonb_array_elements_text(profile->'ownership') LOOP
        IF (wire->>ownership)::uuid IS DISTINCT FROM source THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
      END LOOP;
      IF profile->>'scope'='dual' AND wire->'budget_id'<>'null'::jsonb THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
    END IF;
    stream.row_count:=stream.row_count+1;
    IF stream.row_count>(stage.manifest->'contents'->>kind)::numeric THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
    SELECT jsonb_agg(wire->k.name ORDER BY k.ordinality) INTO source_key_value
      FROM jsonb_array_elements_text(profile->'key') WITH ORDINALITY AS k(name,ordinality);
    INSERT INTO eb_private.portable_restore_rows(stage_id,entity,ordinal,source_key,payload)
      VALUES(target,kind,stream.row_count,source_key_value,wire);
    DELETE FROM eb_private.portable_restore_fragments WHERE stage_id=target AND entity=kind;
    stream.pending_bytes:=0;cursor_value:=cursor_value+boundary;
  END LOOP;
  UPDATE eb_private.portable_restore_streams SET byte_count=at_byte+size,row_count=stream.row_count,pending_bytes=stream.pending_bytes
    WHERE stage_id=target AND entity=kind;
  result:=jsonb_build_object('stageId',target,'entity',kind,'nextOffset',at_byte+size,'rows',stream.row_count,'pendingBytes',stream.pending_bytes);
  INSERT INTO eb_private.portable_restore_receipts(stage_id,entity,byte_offset,byte_count,sha256,result) VALUES(target,kind,at_byte,size,digest,result);
  PERFORM eb_private.fn_portable_restore_require(target);
  UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()+interval '1 hour' WHERE id=target;
  PERFORM eb_private.fn_portable_restore_require(target);
  -- The extension cannot replace evidence that the original processing lease held.
  IF stage.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'EB_RECOVERY_FAILED' USING ERRCODE='55000';END IF;
  RETURN result;
EXCEPTION WHEN data_exception OR check_violation OR not_null_violation OR unique_violation THEN
  IF SQLERRM='EB_DUPLICATE_REQUEST_MISMATCH' THEN RAISE; END IF;
  RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';
END $function$;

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

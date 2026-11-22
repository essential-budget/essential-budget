-- Reuse the existing personal invalidation helper on both schema targets.
CREATE OR REPLACE FUNCTION eb_private.fn_invitation_preferences_changed(actor uuid,request_id uuid) RETURNS bigint
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $function$
DECLARE revision bigint; settings_version bigint; written_at timestamptz:=date_trunc('milliseconds',clock_timestamp());
BEGIN
  SELECT version INTO STRICT settings_version FROM public.user_settings WHERE user_id=actor;
  UPDATE public.scope_revisions s SET revision=s.revision+1,updated_at=written_at
    WHERE s.kind='personal' AND s.id=actor AND s.revision<9007199254740991 RETURNING s.revision INTO revision;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_REVISION_OVERFLOW' USING ERRCODE='22003';END IF;
  INSERT INTO public.scope_changes(scope_kind,scope_id,revision,ordinal,entity_kind,entity_id,entity_version,operation,request_id,created_at)
    VALUES('personal',actor,revision,1,'settings',actor,settings_version,'invalidate',request_id,written_at);
  INSERT INTO public.change_delivery(scope_kind,scope_id,revision) VALUES('personal',actor,revision);
  RETURN revision;
END $function$;

CREATE FUNCTION public.fn_notifications_mark_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid; target jsonb; normalized jsonb; normalized_targets jsonb;
  target_ids uuid[]; changed_ids uuid[]; target_count integer; owned_count bigint;
  mutation_request_id uuid; fingerprint text; prior public.mutation_receipts%ROWTYPE;
  changed_count bigint; revision bigint; written_at timestamptz; result jsonb; results jsonb;
BEGIN
  actor:=eb_private.fn_require_mutation_actor();
  IF eb_private.fn_json_object_shape(request,ARRAY['command','requestId','targets']) IS NOT TRUE
    OR request->>'command' IS DISTINCT FROM 'notification.mark-read'
    OR eb_private.fn_json_uuid_valid(request->'requestId') IS NOT TRUE
    OR jsonb_typeof(request->'targets') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  target_count:=jsonb_array_length(request->'targets');
  -- Bound one atomic request; larger original selections use separate exact batches.
  IF target_count NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  FOR target IN SELECT value FROM jsonb_array_elements(request->'targets') LOOP
    IF eb_private.fn_json_object_shape(target,ARRAY['notificationId','expectedVersion']) IS NOT TRUE
      OR eb_private.fn_json_uuid_valid(target->'notificationId') IS NOT TRUE
      OR eb_private.fn_json_integer_valid(target->'expectedVersion',1,9007199254740991) IS NOT TRUE THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  END LOOP;
  SELECT count(DISTINCT value->>'notificationId') INTO owned_count FROM jsonb_array_elements(request->'targets');
  IF owned_count<>target_count THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  SELECT jsonb_agg(jsonb_set(value,'{expectedVersion}',to_jsonb((value->>'expectedVersion')::numeric::bigint)) ORDER BY ordinality),
    array_agg((value->>'notificationId')::uuid ORDER BY ordinality)
    INTO normalized_targets,target_ids FROM jsonb_array_elements(request->'targets') WITH ORDINALITY;
  normalized:=jsonb_set(request,'{targets}',normalized_targets);
  mutation_request_id:=(normalized->>'requestId')::uuid;
  fingerprint:=encode(sha256(convert_to(normalized::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.mutation_receipts WHERE actor_id=actor AND request_id=mutation_request_id;
  IF FOUND THEN
    IF prior.command<>normalized->>'command' OR prior.input_sha256<>fingerprint THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
    RETURN prior.result;
  END IF;
  PERFORM n.id FROM public.notifications n WHERE n.recipient_id=actor AND n.id=ANY(target_ids)
    ORDER BY n.id FOR UPDATE;
  GET DIAGNOSTICS owned_count=ROW_COUNT;
  IF owned_count<>target_count THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  IF EXISTS(SELECT 1 FROM public.notifications n JOIN jsonb_array_elements(normalized_targets) t
    ON n.id=(t.value->>'notificationId')::uuid WHERE n.recipient_id=actor
      AND n.version<>(t.value->>'expectedVersion')::bigint) THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
  IF EXISTS(SELECT 1 FROM public.notifications WHERE recipient_id=actor AND id=ANY(target_ids)
    AND read_at IS NULL AND version=9007199254740991) THEN
    RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
  written_at:=date_trunc('milliseconds',clock_timestamp());
  WITH changed AS (
    UPDATE public.notifications SET read_at=written_at,updated_at=written_at,version=version+1
      WHERE recipient_id=actor AND id=ANY(target_ids) AND read_at IS NULL RETURNING id
  ) SELECT count(*),COALESCE(array_agg(id),ARRAY[]::uuid[]) INTO changed_count,changed_ids FROM changed;
  IF changed_count>0 THEN
    revision:=eb_private.fn_invitation_preferences_changed(actor,mutation_request_id);
  ELSE
    SELECT s.revision INTO STRICT revision FROM public.scope_revisions s WHERE s.kind='personal' AND s.id=actor;
    IF revision=0 THEN revision:=eb_private.fn_invitation_preferences_changed(actor,mutation_request_id);END IF;
  END IF;
  SELECT jsonb_agg(jsonb_build_object('notificationId',n.id,'version',n.version,
    'readAt',to_char(n.read_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'changed',n.id=ANY(changed_ids)) ORDER BY t.ordinality) INTO results
    FROM jsonb_array_elements(normalized_targets) WITH ORDINALITY t
    JOIN public.notifications n ON n.id=(t.value->>'notificationId')::uuid AND n.recipient_id=actor;
  result:=jsonb_build_object('command','notification.mark-read','requestId',mutation_request_id,'actorId',actor,
    'scopeRevision',revision,'changedCount',changed_count,'results',results);
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,mutation_request_id,'personal',actor,normalized->>'command',fingerprint,result,revision,written_at);
  RETURN result;
END $function$;

REVOKE ALL ON FUNCTION public.fn_notifications_mark_read(jsonb),eb_private.fn_invitation_preferences_changed(uuid,uuid) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.fn_notifications_mark_read(jsonb),eb_private.fn_invitation_preferences_changed(uuid,uuid) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.fn_notifications_mark_read(jsonb) TO authenticated;
  END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='eb_local_app') THEN
    GRANT EXECUTE ON FUNCTION public.fn_notifications_mark_read(jsonb) TO eb_local_app;
  END IF;
END $privileges$;

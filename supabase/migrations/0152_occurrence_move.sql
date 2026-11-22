-- Commit one Planner move and its same-day rank repairs without financial effects.
CREATE FUNCTION eb_private.fn_occurrence_move_input(request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog
AS $function$
DECLARE normalized jsonb := request; item jsonb; key text; parsed jsonb; moves jsonb := '[]'::jsonb;
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['command','requestId','budgetId','expectedScopeRevision','moves'])
    OR request->>'command' IS DISTINCT FROM 'occurrence.move' OR octet_length(request::text)>8388608
    OR NOT eb_private.fn_json_uuid_valid(request->'requestId') OR NOT eb_private.fn_json_uuid_valid(request->'budgetId')
    OR NOT eb_private.fn_json_integer_valid(request->'expectedScopeRevision',0,9007199254740991)
    OR jsonb_typeof(request->'moves') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  IF jsonb_array_length(request->'moves')=0 THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  normalized := jsonb_set(normalized,'{expectedScopeRevision}',to_jsonb((request->>'expectedScopeRevision')::numeric::bigint));
  FOR item IN SELECT jsonb_array_elements(request->'moves') LOOP
    IF NOT eb_private.fn_json_object_shape(item,ARRAY['flowId','scheduleId','position','expectedFlowVersion','expectedVersion','payOnDate','sortOrder']) THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
    parsed := eb_private.fn_occurrence_command_input(jsonb_build_object('command','occurrence.update',
      'requestId',request->'requestId','budgetId',request->'budgetId') || (item-ARRAY['payOnDate','sortOrder']) ||
      jsonb_build_object('patch',jsonb_build_object('payOnDate',jsonb_build_object('operation','set','value',item->'payOnDate'),
        'sortOrder',jsonb_build_object('operation','set','value',item->'sortOrder'))));
    FOREACH key IN ARRAY ARRAY['position','expectedFlowVersion','expectedVersion'] LOOP item := jsonb_set(item,ARRAY[key],parsed->key); END LOOP;
    moves := moves || jsonb_build_array(item);
  END LOOP;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(moves) m GROUP BY (m->>'scheduleId')::uuid,(m->>'position')::bigint HAVING count(*)>1)
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(moves) m GROUP BY (m->>'flowId')::uuid HAVING count(DISTINCT m->'expectedFlowVersion')>1)
    OR (SELECT count(DISTINCT m->>'payOnDate') FROM jsonb_array_elements(moves) m)<>1 THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  RETURN jsonb_set(normalized,'{moves}',moves);
END $function$;

CREATE FUNCTION public.fn_occurrence_move(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid; normalized jsonb; target_budget uuid; mutation_request_id uuid; fingerprint text;
  prior public.mutation_receipts%ROWTYPE; item jsonb; current_change public.occurrence_changes%ROWTYPE;
  target_flow uuid; target_schedule uuid; target_position bigint; target_change uuid; existed boolean;
  overrides jsonb; written_at timestamptz; entities jsonb; edited jsonb := '[]'::jsonb; changes jsonb; result jsonb; revision bigint;
BEGIN
  actor := eb_private.fn_require_mutation_actor(); normalized := eb_private.fn_occurrence_move_input(request);
  target_budget := (normalized->>'budgetId')::uuid; mutation_request_id := (normalized->>'requestId')::uuid;
  IF NOT EXISTS(SELECT 1 FROM public.budget_access WHERE budget_id=target_budget AND user_id=actor AND role IN ('edit','owner')) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  PERFORM eb_private.fn_lock_budget(target_budget);
  -- Recheck after waiting for the guard shared by permission writers.
  IF NOT EXISTS(SELECT 1 FROM public.budget_access WHERE budget_id=target_budget AND user_id=actor AND role IN ('edit','owner')) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  fingerprint := encode(sha256(convert_to(normalized::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.mutation_receipts WHERE actor_id=actor AND request_id=mutation_request_id;
  IF FOUND THEN
    IF prior.command<>'occurrence.move' OR prior.input_sha256<>fingerprint THEN RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023'; END IF;
    RETURN prior.result;
  END IF;
  IF COALESCE((SELECT s.revision FROM public.scope_revisions s WHERE s.kind='budget' AND s.id=target_budget),0)
    <>(normalized->>'expectedScopeRevision')::bigint THEN RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001'; END IF;
  PERFORM 1 FROM public.flows f WHERE f.budget_id=target_budget
    AND f.id IN (SELECT (m->>'flowId')::uuid FROM jsonb_array_elements(normalized->'moves') m) ORDER BY f.id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(normalized->'moves') m
    LEFT JOIN public.flows f ON f.budget_id=target_budget AND f.id=(m->>'flowId')::uuid WHERE f.id IS NULL) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(normalized->'moves') m
    JOIN public.flows f ON f.id=(m->>'flowId')::uuid WHERE f.version<>(m->>'expectedFlowVersion')::bigint) THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(normalized->'moves') m
    JOIN public.flows f ON f.id=(m->>'flowId')::uuid WHERE f.version=9007199254740991) THEN
    RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003'; END IF;
  written_at := date_trunc('milliseconds',clock_timestamp());
  FOR item IN SELECT m FROM jsonb_array_elements(normalized->'moves') m ORDER BY (m->>'scheduleId')::uuid,(m->>'position')::bigint LOOP
    target_flow := (item->>'flowId')::uuid; target_schedule := (item->>'scheduleId')::uuid; target_position := (item->>'position')::bigint;
    PERFORM eb_private.fn_open_occurrence_context(target_budget,target_flow,target_schedule,target_position);
    SELECT * INTO current_change FROM public.occurrence_changes
      WHERE budget_id=target_budget AND flow_id=target_flow AND schedule_id=target_schedule AND position=target_position FOR UPDATE;
    existed := FOUND;
    IF (existed AND current_change.version IS DISTINCT FROM (item->>'expectedVersion')::bigint)
      OR (NOT existed AND item->'expectedVersion'<>'null'::jsonb) THEN RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001'; END IF;
    IF existed AND current_change.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003'; END IF;
    overrides := eb_private.fn_occurrence_overrides(COALESCE(current_change.patch,'{}'::jsonb)
      || jsonb_build_object('payOnDate',item->'payOnDate','sortOrder',item->'sortOrder'));
    IF existed THEN
      target_change := current_change.id;
      UPDATE public.occurrence_changes SET patch=overrides,version=version+1,updated_at=written_at WHERE id=target_change;
    ELSE
      INSERT INTO public.occurrence_changes(budget_id,flow_id,schedule_id,position,patch,created_at,updated_at)
        VALUES(target_budget,target_flow,target_schedule,target_position,overrides,written_at,written_at) RETURNING id INTO target_change;
    END IF;
    edited := edited || jsonb_build_array(jsonb_build_object('kind','occurrence-change','entity',eb_private.fn_occurrence_change_json(target_budget,target_change)));
  END LOOP;
  UPDATE public.flows f SET version=f.version+1,updated_at=written_at WHERE f.budget_id=target_budget
    AND f.id IN (SELECT (m->>'flowId')::uuid FROM jsonb_array_elements(normalized->'moves') m);
  SELECT jsonb_agg(jsonb_build_object('kind','flow','entity',eb_private.fn_flow_json(target_budget,f.id)) ORDER BY f.id) INTO entities
    FROM public.flows f WHERE f.budget_id=target_budget AND f.id IN (SELECT (m->>'flowId')::uuid FROM jsonb_array_elements(normalized->'moves') m);
  entities := entities || edited;
  SELECT jsonb_agg(jsonb_build_object('kind',e->>'kind','id',e->'entity'->>'id','version',e->'entity'->'version','operation','upsert') ORDER BY n)
    INTO changes FROM jsonb_array_elements(entities) WITH ORDINALITY AS entries(e,n);
  revision := eb_private.fn_record_budget_entity_changes(target_budget,changes,mutation_request_id);
  result := jsonb_build_object('requestId',mutation_request_id,'scopeRevision',revision,'entities',entities,'deleted','[]'::jsonb);
  IF octet_length(result::text)>8388608 THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,mutation_request_id,'budget',target_budget,'occurrence.move',fingerprint,result,revision,written_at);
  RETURN result;
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_occurrence_move_input(jsonb),public.fn_occurrence_move(jsonb) FROM PUBLIC;
DO $privileges$
DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_occurrence_move_input(jsonb),public.fn_occurrence_move(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM eb_private.installation WHERE mode='local') THEN GRANT EXECUTE ON FUNCTION public.fn_occurrence_move(jsonb) TO eb_local_app;
  ELSE GRANT EXECUTE ON FUNCTION public.fn_occurrence_move(jsonb) TO authenticated; END IF;
END $privileges$;

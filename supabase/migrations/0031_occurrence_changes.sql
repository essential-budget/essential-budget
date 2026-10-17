-- Internal deltas may exceed the wire bound when two valid financial states
-- differ by more than one safe integer. Only final stored/wire values are bounded.
CREATE FUNCTION eb_private.fn_apply_account_deltas(target_budget uuid,changes jsonb,actor uuid,written_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog
AS $function$
DECLARE item jsonb; current_account record; next_balance numeric; entities jsonb := '[]'::jsonb;
BEGIN
  IF actor IS NULL OR written_at IS NULL OR jsonb_typeof(changes) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  FOR item IN SELECT jsonb_array_elements(changes) LOOP
    IF NOT eb_private.fn_json_object_shape(item,ARRAY['accountId','delta']) OR NOT eb_private.fn_json_uuid_valid(item->'accountId')
      OR jsonb_typeof(item->'delta') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
    IF (item->>'delta')::numeric<>trunc((item->>'delta')::numeric) THEN RAISE EXCEPTION 'EB_FRACTIONAL_MINOR_UNITS' USING ERRCODE = '22023'; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.accounts WHERE budget_id=target_budget AND id=(item->>'accountId')::uuid) THEN
      RAISE EXCEPTION 'EB_ACCOUNT_NOT_FOUND' USING ERRCODE = '23503'; END IF;
  END LOOP;
  FOR current_account IN
    SELECT a.id,a.balance,a.version,d.delta FROM public.accounts a JOIN
      (SELECT (entry->>'accountId')::uuid AS id,sum((entry->>'delta')::numeric) AS delta FROM jsonb_array_elements(changes) AS entries(entry) GROUP BY (entry->>'accountId')::uuid) d ON d.id=a.id
    WHERE a.budget_id=target_budget AND d.delta<>0 ORDER BY a.id FOR UPDATE OF a
  LOOP
    next_balance := current_account.balance::numeric+current_account.delta;
    IF next_balance NOT BETWEEN -9007199254740991 AND 9007199254740991 THEN RAISE EXCEPTION 'EB_AMOUNT_OVERFLOW' USING ERRCODE = '22003'; END IF;
    IF current_account.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE = '22003'; END IF;
    UPDATE public.accounts SET balance=next_balance::bigint,version=version+1,updated_at=written_at,last_modified_by=actor WHERE id=current_account.id;
    entities := entities || jsonb_build_array(jsonb_build_object('kind','account','entity',eb_private.fn_account_json(target_budget,current_account.id)));
  END LOOP;
  PERFORM eb_private.fn_account_totals(target_budget);
  RETURN entities;
END $function$;

CREATE OR REPLACE FUNCTION eb_private.fn_apply_occurrence_balance(target_budget uuid,source_account uuid,destination uuid,direction text,magnitude_delta numeric,actor uuid,written_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog
AS $function$
DECLARE deltas jsonb;
BEGIN
  IF direction IS NULL OR direction NOT IN ('income','expense','transfer') OR magnitude_delta IS NULL OR magnitude_delta<>trunc(magnitude_delta)
    OR magnitude_delta NOT BETWEEN -9007199254740991 AND 9007199254740991 OR actor IS NULL OR written_at IS NULL THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  IF (direction='transfer')<>(destination IS NOT NULL) THEN RAISE EXCEPTION 'EB_TRANSFER_CATEGORY' USING ERRCODE = '23514'; END IF;
  IF source_account=destination THEN RAISE EXCEPTION 'EB_TRANSFER_ACCOUNT' USING ERRCODE = '23514'; END IF;
  IF source_account IS NULL THEN RAISE EXCEPTION 'EB_ACCOUNT_NOT_FOUND' USING ERRCODE = '23503'; END IF;
  deltas := jsonb_build_array(jsonb_build_object('accountId',source_account,'delta',CASE WHEN direction='income' THEN magnitude_delta ELSE -magnitude_delta END));
  IF destination IS NOT NULL THEN deltas := deltas || jsonb_build_array(jsonb_build_object('accountId',destination,'delta',magnitude_delta)); END IF;
  RETURN eb_private.fn_apply_account_deltas(target_budget,deltas,actor,written_at);
END $function$;

CREATE FUNCTION eb_private.fn_occurrence_command_input(request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog
AS $function$
DECLARE normalized jsonb := request; command_name text; key text; action jsonb; value jsonb; keys text[];
BEGIN
  IF jsonb_typeof(request) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  command_name := request->>'command'; keys := ARRAY['command','requestId','budgetId','flowId','scheduleId','position','expectedFlowVersion','expectedVersion'];
  IF command_name='occurrence.update' THEN keys := keys || ARRAY['patch'];
  ELSIF command_name IS DISTINCT FROM 'occurrence.reset' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  IF NOT eb_private.fn_json_object_shape(request,keys) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  FOREACH key IN ARRAY ARRAY['requestId','budgetId','flowId','scheduleId'] LOOP
    IF NOT eb_private.fn_json_uuid_valid(request->key) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  END LOOP;
  FOREACH key IN ARRAY ARRAY['position','expectedFlowVersion','expectedVersion'] LOOP
    IF key='expectedVersion' AND command_name='occurrence.update' AND request->key='null'::jsonb THEN CONTINUE; END IF;
    IF NOT eb_private.fn_json_integer_valid(request->key,1,9007199254740991) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
    normalized := jsonb_set(normalized,ARRAY[key],to_jsonb((request->>key)::numeric::bigint));
  END LOOP;
  IF command_name='occurrence.update' THEN
    IF jsonb_typeof(request->'patch') IS DISTINCT FROM 'object' OR request->'patch'='{}'::jsonb
      OR (request->'patch')-ARRAY['name','description','accountId','categoryId','transferToAccountId','amount','sortOrder','status','payOnDate','paidDate']<>'{}'::jsonb THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
    FOR key,action IN SELECT * FROM jsonb_each(request->'patch') LOOP
      IF action->>'operation'='set' AND eb_private.fn_json_object_shape(action,ARRAY['operation','value']) THEN
        value := eb_private.fn_occurrence_overrides(jsonb_build_object(key,action->'value'))->key;
        normalized := jsonb_set(normalized,ARRAY['patch',key,'value'],value);
      ELSIF action->>'operation'='inherit' AND eb_private.fn_json_object_shape(action,ARRAY['operation']) THEN NULL;
      ELSE RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
    END LOOP;
  END IF;
  RETURN normalized;
END $function$;

CREATE FUNCTION eb_private.fn_occurrence_change_json(target_budget uuid,target_change uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $function$
  SELECT c.patch || jsonb_build_object('id',c.id,'budgetId',c.budget_id,'flowId',c.flow_id,'scheduleId',c.schedule_id,'position',c.position,
    'createdAt',to_char(c.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updatedAt',to_char(c.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'version',c.version)
  FROM public.occurrence_changes c WHERE c.budget_id=target_budget AND c.id=target_change
$function$;

CREATE FUNCTION public.fn_occurrence_mutate(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid; normalized jsonb; command_name text; mutation_request_id uuid; target_budget uuid; target_flow uuid; target_schedule uuid; target_position bigint;
  fingerprint text; prior public.mutation_receipts%ROWTYPE; current_flow public.flows%ROWTYPE; current_change public.occurrence_changes%ROWTYPE;
  existed boolean; target_change uuid; old_context jsonb; new_context jsonb; overrides jsonb; key text; action jsonb;
  next_version bigint; total numeric; deltas jsonb := '[]'::jsonb; entities jsonb; deleted jsonb := '[]'::jsonb; changes jsonb; revision bigint; result jsonb; written_at timestamptz;
BEGIN
  actor := eb_private.fn_require_mutation_actor(); normalized := eb_private.fn_occurrence_command_input(request);
  command_name := normalized->>'command'; mutation_request_id := (normalized->>'requestId')::uuid; target_budget := (normalized->>'budgetId')::uuid;
  target_flow := (normalized->>'flowId')::uuid; target_schedule := (normalized->>'scheduleId')::uuid; target_position := (normalized->>'position')::bigint;
  IF NOT EXISTS(SELECT 1 FROM public.budget_access WHERE budget_id=target_budget AND user_id=actor AND role IN ('edit','owner')) THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE = '42501'; END IF;
  PERFORM eb_private.fn_lock_budget(target_budget);
  fingerprint := encode(sha256(convert_to(normalized::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.mutation_receipts r WHERE r.actor_id=actor AND r.request_id=mutation_request_id;
  IF FOUND THEN
    IF prior.command<>command_name OR prior.input_sha256<>fingerprint THEN RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE = '22023'; END IF;
    RETURN prior.result;
  END IF;
  SELECT * INTO current_flow FROM public.flows WHERE budget_id=target_budget AND id=target_flow FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE = '42501'; END IF;
  IF current_flow.version<>(normalized->>'expectedFlowVersion')::bigint THEN RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE = 'P0001'; END IF;
  IF current_flow.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE = '22003'; END IF;
  old_context := eb_private.fn_open_occurrence_context(target_budget,target_flow,target_schedule,target_position);
  SELECT * INTO current_change FROM public.occurrence_changes WHERE budget_id=target_budget AND flow_id=target_flow AND schedule_id=target_schedule AND position=target_position FOR UPDATE;
  existed := FOUND;
  IF (existed AND current_change.version IS DISTINCT FROM (normalized->>'expectedVersion')::bigint)
    OR (NOT existed AND normalized->'expectedVersion'<>'null'::jsonb) THEN RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE = 'P0001'; END IF;
  IF existed AND current_change.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE = '22003'; END IF;
  next_version := CASE WHEN existed THEN current_change.version+1 ELSE 1 END;
  written_at := date_trunc('milliseconds',clock_timestamp());
  target_change := current_change.id;
  IF command_name='occurrence.reset' THEN
    DELETE FROM public.occurrence_changes WHERE id=target_change;
    deleted := jsonb_build_array(jsonb_build_object('kind','occurrence-change','id',target_change,'version',next_version));
  ELSE
    overrides := COALESCE(current_change.patch,'{}'::jsonb);
    FOR key,action IN SELECT * FROM jsonb_each(normalized->'patch') LOOP
      IF action->>'operation'='inherit' THEN overrides := overrides-key;
      ELSE overrides := jsonb_set(overrides,ARRAY[key],action->'value'); END IF;
    END LOOP;
    overrides := eb_private.fn_occurrence_overrides(overrides);
    IF existed THEN UPDATE public.occurrence_changes SET patch=overrides,version=next_version,updated_at=written_at WHERE id=target_change;
    ELSE INSERT INTO public.occurrence_changes(budget_id,flow_id,schedule_id,position,patch,created_at,updated_at)
      VALUES(target_budget,target_flow,target_schedule,target_position,overrides,written_at,written_at) RETURNING id INTO target_change; END IF;
  END IF;
  new_context := eb_private.fn_open_occurrence_context(target_budget,target_flow,target_schedule,target_position);
  IF old_context->'accountId' IS DISTINCT FROM new_context->'accountId' OR old_context->'categoryId' IS DISTINCT FROM new_context->'categoryId'
    OR old_context->'transferToAccountId' IS DISTINCT FROM new_context->'transferToAccountId' THEN
    IF EXISTS(SELECT 1 FROM public.transactions t WHERE t.budget_id=target_budget AND t.schedule_id=target_schedule AND t.position=target_position
      AND (t.source<>'manual' OR t.balance_state<>'applied' OR t.source_identity IS NOT NULL OR t.receipt_id IS NOT NULL OR t.history_id IS NOT NULL
        OR t.flow_id IS DISTINCT FROM target_flow OR t.live_schedule_id IS DISTINCT FROM target_schedule
        OR EXISTS(SELECT 1 FROM public.receipt_postings p WHERE p.budget_id=target_budget AND p.transaction_id=t.id)
        OR EXISTS(SELECT 1 FROM public.source_identities s WHERE s.budget_id=target_budget AND s.transaction_id=t.id)))
      OR EXISTS(SELECT 1 FROM public.receipts WHERE budget_id=target_budget AND schedule_id=target_schedule AND position=target_position)
      OR EXISTS(SELECT 1 FROM public.receipt_postings WHERE budget_id=target_budget AND schedule_id=target_schedule AND position=target_position) THEN
      RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE = '23503'; END IF;
    SELECT COALESCE(sum(amount::numeric),0) INTO total FROM public.transactions WHERE budget_id=target_budget AND schedule_id=target_schedule AND position=target_position AND balance_state='applied';
    IF total>9007199254740991 THEN RAISE EXCEPTION 'EB_AMOUNT_OVERFLOW' USING ERRCODE = '22003'; END IF;
    deltas := jsonb_build_array(
      jsonb_build_object('accountId',old_context->'accountId','delta',CASE WHEN old_context->>'direction'='income' THEN -total ELSE total END),
      jsonb_build_object('accountId',new_context->'accountId','delta',CASE WHEN new_context->>'direction'='income' THEN total ELSE -total END));
    IF old_context->>'transferToAccountId' IS NOT NULL THEN deltas := deltas || jsonb_build_array(jsonb_build_object('accountId',old_context->'transferToAccountId','delta',-total)); END IF;
    IF new_context->>'transferToAccountId' IS NOT NULL THEN deltas := deltas || jsonb_build_array(jsonb_build_object('accountId',new_context->'transferToAccountId','delta',total)); END IF;
  END IF;
  entities := eb_private.fn_apply_account_deltas(target_budget,deltas,actor,written_at);
  UPDATE public.flows SET version=version+1,updated_at=written_at WHERE id=target_flow;
  entities := jsonb_build_array(jsonb_build_object('kind','flow','entity',eb_private.fn_flow_json(target_budget,target_flow))) || entities;
  IF command_name='occurrence.update' THEN entities := entities || jsonb_build_array(jsonb_build_object('kind','occurrence-change','entity',eb_private.fn_occurrence_change_json(target_budget,target_change))); END IF;
  SELECT jsonb_agg(jsonb_build_object('kind',entry->>'kind','id',entry->'entity'->>'id','version',entry->'entity'->'version','operation','upsert') ORDER BY ordinality)
    INTO changes FROM jsonb_array_elements(entities) WITH ORDINALITY AS entries(entry,ordinality);
  IF command_name='occurrence.reset' THEN changes := changes || jsonb_build_array((deleted->0) || '{"operation":"delete"}'::jsonb); END IF;
  revision := eb_private.fn_record_budget_entity_changes(target_budget,changes,mutation_request_id);
  result := jsonb_build_object('requestId',mutation_request_id,'scopeRevision',revision,'entities',entities,'deleted',deleted);
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,mutation_request_id,'budget',target_budget,command_name,fingerprint,result,revision,written_at);
  RETURN result;
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_apply_account_deltas(uuid,jsonb,uuid,timestamptz),eb_private.fn_occurrence_command_input(jsonb),eb_private.fn_occurrence_change_json(uuid,uuid),public.fn_occurrence_mutate(jsonb) FROM PUBLIC;
DO $privileges$
DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_apply_account_deltas(uuid,jsonb,uuid,timestamptz),eb_private.fn_occurrence_command_input(jsonb),eb_private.fn_occurrence_change_json(uuid,uuid),public.fn_occurrence_mutate(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM eb_private.installation WHERE mode='local') THEN GRANT EXECUTE ON FUNCTION public.fn_occurrence_mutate(jsonb) TO eb_local_app;
  ELSE GRANT EXECUTE ON FUNCTION public.fn_occurrence_mutate(jsonb) TO authenticated; END IF;
END $privileges$;

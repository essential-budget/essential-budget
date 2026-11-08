-- Resolution and restoration retain complete occurrence identities and derive
-- snapshots and money from stored data. Receipt/import transitions are separate.
CREATE FUNCTION eb_private.fn_resolution_command_input(request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog
AS $function$
DECLARE normalized jsonb := request; command_name text; keys text[]; key text;
BEGIN
  IF jsonb_typeof(request) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  command_name := request->>'command'; keys := ARRAY['command','requestId','budgetId','flowId','scheduleId','position','expectedFlowVersion'];
  IF command_name='occurrence.resolve' THEN keys := keys || ARRAY['paidDate'];
  ELSIF command_name='occurrence.unresolve' THEN keys := keys || ARRAY['historyId','expectedVersion','reverseBalance'];
  ELSIF command_name IS DISTINCT FROM 'occurrence.skip' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  IF NOT eb_private.fn_json_object_shape(request,keys) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  FOREACH key IN ARRAY ARRAY['requestId','budgetId','flowId','scheduleId'] || CASE WHEN command_name='occurrence.unresolve' THEN ARRAY['historyId'] ELSE '{}'::text[] END LOOP
    IF NOT eb_private.fn_json_uuid_valid(request->key) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  END LOOP;
  FOREACH key IN ARRAY ARRAY['position','expectedFlowVersion'] || CASE WHEN command_name='occurrence.unresolve' THEN ARRAY['expectedVersion'] ELSE '{}'::text[] END LOOP
    IF NOT eb_private.fn_json_integer_valid(request->key,1,9007199254740991) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
    normalized := jsonb_set(normalized,ARRAY[key],to_jsonb((request->>key)::numeric::bigint));
  END LOOP;
  IF command_name='occurrence.resolve' AND request->'paidDate'<>'null'::jsonb AND NOT eb_private.fn_json_date_valid(request->'paidDate') THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  IF command_name='occurrence.unresolve' AND jsonb_typeof(request->'reverseBalance') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  RETURN normalized;
END $function$;

CREATE FUNCTION eb_private.fn_category_snapshot(target_budget uuid,target_category uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $function$
  SELECT jsonb_build_object('id',c.id,'name',c.name,'type',c.type,'iconName',c.icon_name,
    'parent',CASE WHEN p.id IS NULL THEN NULL ELSE jsonb_build_object('id',p.id,'name',p.name,'iconName',p.icon_name) END,
    'paletteIndex',CASE WHEN c.type='income' THEN NULL ELSE
      (SELECT count(*) FROM public.categories ranked WHERE ranked.budget_id=target_budget AND ranked.parent_id IS NULL AND ranked.type IN ('expense','transfer')
        AND (ranked.sort_order,ranked.id)<(COALESCE(p.sort_order,c.sort_order),COALESCE(p.id,c.id))) END)
  FROM public.categories c LEFT JOIN public.categories p ON p.budget_id=c.budget_id AND p.id=c.parent_id
  WHERE c.budget_id=target_budget AND c.id=target_category
$function$;

CREATE FUNCTION public.fn_resolution_mutate(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid; normalized jsonb; command_name text; mutation_request_id uuid; target_budget uuid; target_flow uuid; target_schedule uuid; target_position bigint;
  fingerprint text; prior public.mutation_receipts%ROWTYPE; current_flow public.flows%ROWTYPE; current_schedule public.schedules%ROWTYPE; current_history public.history%ROWTYPE;
  context jsonb; overrides jsonb; change_id uuid; definition jsonb; target_history uuid; expected_history uuid; transaction_ids uuid[]; magnitude numeric;
  source_snapshot jsonb; destination_snapshot jsonb; category_snapshot jsonb; history_status text; signed_amount bigint;
  entities jsonb := '[]'::jsonb; deleted jsonb := '[]'::jsonb; transaction_entities jsonb; changes jsonb; revision bigint; result jsonb; written_at timestamptz;
BEGIN
  actor := eb_private.fn_require_mutation_actor(); normalized := eb_private.fn_resolution_command_input(request);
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
  SELECT * INTO current_schedule FROM public.schedules WHERE budget_id=target_budget AND flow_id=target_flow AND id=target_schedule FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_SCHEDULE_NOT_FOUND' USING ERRCODE = '23503'; END IF;
  IF current_schedule.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE = '22003'; END IF;
  definition := eb_private.fn_schedule_definition(target_budget,target_schedule) || jsonb_build_object('flowId',target_flow);
  IF command_name='occurrence.unresolve' THEN
    target_history := (normalized->>'historyId')::uuid; expected_history := target_history;
    SELECT * INTO current_history FROM public.history WHERE budget_id=target_budget AND id=target_history FOR UPDATE;
    IF NOT FOUND OR current_history.flow_id IS DISTINCT FROM target_flow OR current_history.schedule_id<>target_schedule OR current_history.position<>target_position
      OR current_history.live_schedule_id IS DISTINCT FROM target_schedule THEN RAISE EXCEPTION 'EB_HISTORY_NOT_FOUND' USING ERRCODE = '23503'; END IF;
    IF current_history.version<>(normalized->>'expectedVersion')::bigint THEN RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE = 'P0001'; END IF;
    IF current_history.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE = '22003'; END IF;
    IF current_history.schedule_snapshot<>definition OR NOT EXISTS(SELECT 1 FROM public.schedule_positions WHERE budget_id=target_budget AND schedule_id=target_schedule AND position=target_position AND history_id=target_history AND state=current_history.status) THEN
      RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE = '23503'; END IF;
  ELSE context := eb_private.fn_open_occurrence_context(target_budget,target_flow,target_schedule,target_position);
  END IF;
  -- Refuse linked/protected rows before changing their archival state. The
  -- stable schedule and position are required even when a flow has many schedules.
  IF EXISTS(SELECT 1 FROM public.transactions t WHERE t.budget_id=target_budget AND t.schedule_id=target_schedule AND t.position=target_position
    AND (t.source<>'manual' OR t.balance_state<>'applied' OR t.source_identity IS NOT NULL OR t.receipt_id IS NOT NULL OR t.history_id IS DISTINCT FROM expected_history
      OR t.flow_id IS DISTINCT FROM target_flow OR t.live_schedule_id IS DISTINCT FROM target_schedule
      OR EXISTS(SELECT 1 FROM public.receipt_postings p WHERE p.budget_id=target_budget AND p.transaction_id=t.id)
      OR EXISTS(SELECT 1 FROM public.source_identities s WHERE s.budget_id=target_budget AND s.transaction_id=t.id)))
    OR EXISTS(SELECT 1 FROM public.receipts WHERE budget_id=target_budget AND ((schedule_id=target_schedule AND position=target_position) OR history_id=expected_history))
    OR EXISTS(SELECT 1 FROM public.receipt_postings WHERE budget_id=target_budget AND schedule_id=target_schedule AND position=target_position) THEN
    RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE = '23503'; END IF;
  IF EXISTS(SELECT 1 FROM public.transactions WHERE budget_id=target_budget AND schedule_id=target_schedule AND position=target_position AND version=9007199254740991) THEN
    RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE = '22003'; END IF;
  SELECT COALESCE(array_agg(id ORDER BY id),'{}'::uuid[]),COALESCE(sum(amount::numeric),0) INTO transaction_ids,magnitude
    FROM public.transactions WHERE budget_id=target_budget AND flow_id=target_flow AND schedule_id=target_schedule AND position=target_position;
  IF magnitude>9007199254740991 THEN RAISE EXCEPTION 'EB_AMOUNT_OVERFLOW' USING ERRCODE = '22003'; END IF;
  written_at := date_trunc('milliseconds',clock_timestamp());
  IF command_name='occurrence.unresolve' THEN
    UPDATE public.transactions SET history_id=NULL,version=version+1,updated_at=written_at
      WHERE budget_id=target_budget AND flow_id=target_flow AND schedule_id=target_schedule AND position=target_position AND history_id=target_history;
    DELETE FROM public.schedule_positions WHERE budget_id=target_budget AND schedule_id=target_schedule AND position=target_position AND history_id=target_history;
    DELETE FROM public.history WHERE budget_id=target_budget AND id=target_history;
    context := eb_private.fn_open_occurrence_context(target_budget,target_flow,target_schedule,target_position);
    IF current_history.account_id IS DISTINCT FROM (context->>'accountId')::uuid OR current_history.category_id IS DISTINCT FROM (context->>'categoryId')::uuid
      OR current_history.transfer_to_account_id IS DISTINCT FROM (context->>'transferToAccountId')::uuid OR current_history.category_snapshot->>'type'<>context->>'direction' THEN
      RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE = '23503'; END IF;
    IF current_history.status='resolved' AND cardinality(transaction_ids)=0 AND (normalized->>'reverseBalance')::boolean THEN
      entities := eb_private.fn_apply_occurrence_balance(target_budget,current_history.account_id,current_history.transfer_to_account_id,current_history.category_snapshot->>'type',-abs(current_history.amount::numeric),actor,written_at);
    END IF;
    deleted := jsonb_build_array(jsonb_build_object('kind','history','id',target_history,'version',current_history.version+1));
  ELSE
    history_status := CASE WHEN command_name='occurrence.resolve' THEN 'resolved' ELSE 'deleted' END;
    SELECT c.id,c.patch INTO change_id,overrides FROM public.occurrence_changes c WHERE c.budget_id=target_budget AND c.flow_id=target_flow AND c.schedule_id=target_schedule AND c.position=target_position;
    overrides := COALESCE(overrides,'{}'::jsonb);
    IF cardinality(transaction_ids)=0 THEN magnitude := (context->>'amount')::numeric; END IF;
    signed_amount := CASE WHEN context->>'direction'='income' THEN magnitude ELSE -magnitude END;
    SELECT jsonb_build_object('id',a.id,'name',a.name,'type',a.type,'iconName',a.icon_name) INTO source_snapshot FROM public.accounts a WHERE a.budget_id=target_budget AND a.id=(context->>'accountId')::uuid;
    SELECT jsonb_build_object('id',a.id,'name',a.name,'type',a.type,'iconName',a.icon_name) INTO destination_snapshot FROM public.accounts a WHERE a.budget_id=target_budget AND a.id=(context->>'transferToAccountId')::uuid;
    category_snapshot := eb_private.fn_category_snapshot(target_budget,(context->>'categoryId')::uuid);
    INSERT INTO public.history(budget_id,flow_id,schedule_id,live_schedule_id,position,status,due_date,pay_on_date,paid_date,name,description,amount,budgeted_amount,
      account_id,category_id,transfer_to_account_id,account_snapshot,category_snapshot,transfer_snapshot,schedule_snapshot,change_id,track_actuals,created_at,updated_at)
    VALUES(target_budget,target_flow,target_schedule,target_schedule,target_position,history_status,(context->>'dueDate')::date,COALESCE(overrides->>'payOnDate',context->>'dueDate')::date,
      CASE WHEN command_name='occurrence.resolve' THEN (normalized->>'paidDate')::date ELSE NULL END,COALESCE(overrides->>'name',current_flow.name),
      CASE WHEN overrides ? 'description' THEN overrides->>'description' ELSE current_flow.description END,signed_amount,current_schedule.amount,
      (context->>'accountId')::uuid,(context->>'categoryId')::uuid,(context->>'transferToAccountId')::uuid,source_snapshot,category_snapshot,destination_snapshot,definition,change_id,false,written_at,written_at)
      RETURNING id INTO target_history;
    INSERT INTO public.schedule_positions(budget_id,schedule_id,position,state,history_id) VALUES(target_budget,target_schedule,target_position,history_status,target_history);
    UPDATE public.transactions SET history_id=target_history,version=version+1,updated_at=written_at
      WHERE budget_id=target_budget AND flow_id=target_flow AND schedule_id=target_schedule AND position=target_position AND history_id IS NULL;
    IF command_name='occurrence.resolve' AND cardinality(transaction_ids)=0 THEN
      entities := eb_private.fn_apply_occurrence_balance(target_budget,(context->>'accountId')::uuid,(context->>'transferToAccountId')::uuid,context->>'direction',magnitude,actor,written_at);
    END IF;
    entities := jsonb_build_array(jsonb_build_object('kind','history','entity',eb_private.fn_history_json(target_budget,target_history))) || entities;
  END IF;
  PERFORM eb_private.fn_account_totals(target_budget);
  UPDATE public.schedules SET version=version+1,updated_at=written_at WHERE budget_id=target_budget AND id=target_schedule;
  UPDATE public.flows SET version=version+1,updated_at=written_at WHERE budget_id=target_budget AND id=target_flow;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('kind','transaction','entity',eb_private.fn_transaction_json(target_budget,t.id)) ORDER BY t.id),'[]'::jsonb) INTO transaction_entities
    FROM public.transactions t WHERE t.budget_id=target_budget AND t.id=ANY(transaction_ids);
  entities := jsonb_build_array(jsonb_build_object('kind','flow','entity',eb_private.fn_flow_json(target_budget,target_flow))) || entities || transaction_entities;
  SELECT jsonb_agg(jsonb_build_object('kind',entry->>'kind','id',entry->'entity'->>'id','version',entry->'entity'->'version','operation','upsert') ORDER BY ordinality)
    INTO changes FROM jsonb_array_elements(entities) WITH ORDINALITY AS entries(entry,ordinality);
  IF command_name='occurrence.unresolve' THEN changes := changes || jsonb_build_array((deleted->0) || '{"operation":"delete"}'::jsonb); END IF;
  revision := eb_private.fn_record_budget_entity_changes(target_budget,changes,mutation_request_id);
  result := jsonb_build_object('requestId',mutation_request_id,'scopeRevision',revision,'entities',entities,'deleted',deleted);
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,mutation_request_id,'budget',target_budget,command_name,fingerprint,result,revision,written_at);
  RETURN result;
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_resolution_command_input(jsonb),eb_private.fn_category_snapshot(uuid,uuid),public.fn_resolution_mutate(jsonb) FROM PUBLIC;
DO $privileges$
DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_resolution_command_input(jsonb),eb_private.fn_category_snapshot(uuid,uuid),public.fn_resolution_mutate(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM eb_private.installation WHERE mode='local') THEN GRANT EXECUTE ON FUNCTION public.fn_resolution_mutate(jsonb) TO eb_local_app;
  ELSE GRANT EXECUTE ON FUNCTION public.fn_resolution_mutate(jsonb) TO authenticated; END IF;
END $privileges$;

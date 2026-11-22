-- Retained header Save applies field edits and explicit payment edits atomically.
-- Existing single-operation RPCs share the authoritative apply routine below.
CREATE FUNCTION eb_private.fn_occurrence_save_input(request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog
AS $function$
DECLARE normalized jsonb := request; base jsonb; item jsonb; parsed jsonb; operations jsonb := '[]'::jsonb; operation_name text; key text;
  target_keys text[] := ARRAY['command','requestId','budgetId','flowId','scheduleId','position','expectedFlowVersion'];
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,target_keys || ARRAY['change','transactions'])
    OR request->>'command' IS DISTINCT FROM 'occurrence.save' OR octet_length(request::text)>8388608
    OR jsonb_typeof(request->'transactions') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  FOREACH key IN ARRAY ARRAY['requestId','budgetId','flowId','scheduleId'] LOOP
    IF NOT eb_private.fn_json_uuid_valid(request->key) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  END LOOP;
  FOREACH key IN ARRAY ARRAY['position','expectedFlowVersion'] LOOP
    IF NOT eb_private.fn_json_integer_valid(request->key,1,9007199254740991) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
    normalized := jsonb_set(normalized,ARRAY[key],to_jsonb((request->>key)::numeric::bigint));
  END LOOP;
  base := normalized-ARRAY['command','change','transactions'];
  IF request->'change'<>'null'::jsonb THEN
    item := request->'change'; operation_name := item->>'operation';
    IF operation_name='update' AND eb_private.fn_json_object_shape(item,ARRAY['operation','expectedVersion','patch'])
      OR operation_name='reset' AND eb_private.fn_json_object_shape(item,ARRAY['operation','expectedVersion']) THEN
      parsed := eb_private.fn_occurrence_command_input(base || (item-'operation') || jsonb_build_object('command','occurrence.' || operation_name));
      normalized := jsonb_set(normalized,'{change}',(parsed-target_keys) || jsonb_build_object('operation',operation_name));
    ELSE RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  END IF;
  FOR item IN SELECT jsonb_array_elements(request->'transactions') LOOP
    operation_name := item->>'operation';
    IF NOT eb_private.fn_json_uuid_valid(item->'operationId') THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
    IF operation_name='create' AND eb_private.fn_json_object_shape(item,ARRAY['operation','operationId','input'])
      OR operation_name='update' AND eb_private.fn_json_object_shape(item,ARRAY['operation','operationId','transactionId','expectedVersion','patch'])
      OR operation_name='delete' AND eb_private.fn_json_object_shape(item,ARRAY['operation','operationId','transactionId','expectedVersion']) THEN
      parsed := eb_private.fn_transaction_command_input(base || (item-ARRAY['operation','operationId'])
        || jsonb_build_object('command','transaction.' || operation_name,'requestId',item->'operationId'));
      operations := operations || jsonb_build_array((parsed-target_keys) || jsonb_build_object('operation',operation_name,'operationId',item->'operationId'));
    ELSE RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  END LOOP;
  IF normalized->'change'='null'::jsonb AND operations='[]'::jsonb
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(operations) e GROUP BY e->>'operationId' HAVING count(*)>1)
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(operations) e WHERE e->>'operation'<>'create' GROUP BY e->>'transactionId' HAVING count(*)>1) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  RETURN jsonb_set(normalized,'{transactions}',operations);
END $function$;

-- Only authorized wrappers may call this helper while holding the budget guard.
-- Normalized inputs contain no client-derived account identities or deltas.
CREATE FUNCTION eb_private.fn_apply_occurrence_save(request jsonb,actor uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog
AS $function$
DECLARE target_budget uuid := (request->>'budgetId')::uuid; target_flow uuid := (request->>'flowId')::uuid;
  target_schedule uuid := (request->>'scheduleId')::uuid; target_position bigint := (request->>'position')::bigint;
  mutation_request_id uuid := (request->>'requestId')::uuid; current_flow public.flows%ROWTYPE;
  current_change public.occurrence_changes%ROWTYPE; current_transaction public.transactions%ROWTYPE;
  change_operation jsonb := request->'change'; item jsonb; payload jsonb; key text; action jsonb; overrides jsonb;
  old_context jsonb; new_context jsonb; context_changed boolean; existed boolean; target_change uuid; target_transaction uuid;
  old_total numeric; new_total numeric; final_total numeric; next_version bigint; written_at timestamptz;
  deltas jsonb; entities jsonb; edited jsonb := '[]'::jsonb; deleted jsonb := '[]'::jsonb; created jsonb := '[]'::jsonb;
  changes jsonb; revision bigint;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  SELECT * INTO current_flow FROM public.flows WHERE budget_id=target_budget AND id=target_flow FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE = '42501'; END IF;
  IF current_flow.version<>(request->>'expectedFlowVersion')::bigint THEN RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE = 'P0001'; END IF;
  IF current_flow.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE = '22003'; END IF;
  old_context := eb_private.fn_open_occurrence_context(target_budget,target_flow,target_schedule,target_position);
  SELECT COALESCE(sum(amount::numeric),0) INTO old_total FROM public.transactions
    WHERE budget_id=target_budget AND schedule_id=target_schedule AND position=target_position AND balance_state='applied';
  written_at := date_trunc('milliseconds',clock_timestamp());
  IF change_operation<>'null'::jsonb THEN
    SELECT * INTO current_change FROM public.occurrence_changes WHERE budget_id=target_budget AND flow_id=target_flow AND schedule_id=target_schedule AND position=target_position FOR UPDATE;
    existed := FOUND;
    IF (existed AND current_change.version IS DISTINCT FROM (change_operation->>'expectedVersion')::bigint)
      OR (NOT existed AND change_operation->'expectedVersion'<>'null'::jsonb) THEN RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE = 'P0001'; END IF;
    IF existed AND current_change.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE = '22003'; END IF;
    next_version := CASE WHEN existed THEN current_change.version+1 ELSE 1 END;
    target_change := current_change.id;
    IF change_operation->>'operation'='reset' THEN
      DELETE FROM public.occurrence_changes WHERE id=target_change;
      deleted := jsonb_build_array(jsonb_build_object('kind','occurrence-change','id',target_change,'version',next_version));
    ELSE
      overrides := COALESCE(current_change.patch,'{}'::jsonb);
      FOR key,action IN SELECT * FROM jsonb_each(change_operation->'patch') LOOP
        IF action->>'operation'='inherit' THEN overrides := overrides-key;
        ELSE overrides := jsonb_set(overrides,ARRAY[key],action->'value'); END IF;
      END LOOP;
      overrides := eb_private.fn_occurrence_overrides(overrides);
      IF existed THEN UPDATE public.occurrence_changes SET patch=overrides,version=next_version,updated_at=written_at WHERE id=target_change;
      ELSE INSERT INTO public.occurrence_changes(budget_id,flow_id,schedule_id,position,patch,created_at,updated_at)
        VALUES(target_budget,target_flow,target_schedule,target_position,overrides,written_at,written_at) RETURNING id INTO target_change; END IF;
      edited := jsonb_build_array(jsonb_build_object('kind','occurrence-change','entity',eb_private.fn_occurrence_change_json(target_budget,target_change)));
    END IF;
  END IF;
  new_context := eb_private.fn_open_occurrence_context(target_budget,target_flow,target_schedule,target_position);
  context_changed := old_context->'accountId' IS DISTINCT FROM new_context->'accountId' OR old_context->'categoryId' IS DISTINCT FROM new_context->'categoryId'
    OR old_context->'transferToAccountId' IS DISTINCT FROM new_context->'transferToAccountId';
  IF context_changed AND (
    EXISTS(SELECT 1 FROM public.transactions t WHERE t.budget_id=target_budget AND t.schedule_id=target_schedule AND t.position=target_position
      AND (t.source<>'manual' OR t.balance_state<>'applied' OR t.source_identity IS NOT NULL OR t.receipt_id IS NOT NULL OR t.history_id IS NOT NULL
        OR t.flow_id IS DISTINCT FROM target_flow OR t.live_schedule_id IS DISTINCT FROM target_schedule
        OR EXISTS(SELECT 1 FROM public.receipt_postings p WHERE p.budget_id=target_budget AND p.transaction_id=t.id)
        OR EXISTS(SELECT 1 FROM public.source_identities s WHERE s.budget_id=target_budget AND s.transaction_id=t.id)))
    OR EXISTS(SELECT 1 FROM public.receipts WHERE budget_id=target_budget AND schedule_id=target_schedule AND position=target_position)
    OR EXISTS(SELECT 1 FROM public.receipt_postings WHERE budget_id=target_budget AND schedule_id=target_schedule AND position=target_position)) THEN
    RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE = '23503'; END IF;
  FOR item IN SELECT jsonb_array_elements(request->'transactions') LOOP
    payload := CASE WHEN item->>'operation'='create' THEN item->'input' ELSE COALESCE(item->'patch','{}'::jsonb) END;
    IF item->>'operation'<>'create' THEN
      target_transaction := (item->>'transactionId')::uuid;
      SELECT * INTO current_transaction FROM public.transactions WHERE budget_id=target_budget AND flow_id=target_flow AND schedule_id=target_schedule AND position=target_position AND id=target_transaction FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'EB_TRANSACTION_NOT_FOUND' USING ERRCODE = '23503'; END IF;
      IF current_transaction.source<>'manual' OR current_transaction.source_identity IS NOT NULL OR current_transaction.receipt_id IS NOT NULL OR current_transaction.history_id IS NOT NULL
        OR current_transaction.balance_state<>'applied' OR current_transaction.live_schedule_id IS DISTINCT FROM target_schedule
        OR EXISTS(SELECT 1 FROM public.receipt_postings WHERE budget_id=target_budget AND transaction_id=target_transaction)
        OR EXISTS(SELECT 1 FROM public.source_identities WHERE budget_id=target_budget AND transaction_id=target_transaction) THEN
        RAISE EXCEPTION 'EB_TRANSACTION_PROTECTED' USING ERRCODE = '42501'; END IF;
      IF current_transaction.version<>(item->>'expectedVersion')::bigint THEN RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE = 'P0001'; END IF;
      IF current_transaction.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE = '22003'; END IF;
      next_version := current_transaction.version+1;
    END IF;
    IF item->>'operation'='create' THEN
      INSERT INTO public.transactions(budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,description,source,balance_state,created_at,updated_at)
        VALUES(target_budget,target_flow,target_schedule,target_schedule,target_position,(payload->>'date')::date,(payload->>'amount')::bigint,payload->>'description','manual','applied',written_at,written_at) RETURNING id INTO target_transaction;
      created := created || jsonb_build_array(jsonb_build_object('operationId',item->'operationId','transactionId',target_transaction));
    ELSIF item->>'operation'='update' THEN
      UPDATE public.transactions SET date=CASE WHEN payload ? 'date' THEN (payload->>'date')::date ELSE date END,
        amount=CASE WHEN payload ? 'amount' THEN (payload->>'amount')::bigint ELSE amount END,
        description=CASE WHEN payload ? 'description' THEN payload->>'description' ELSE description END,
        version=next_version,updated_at=written_at WHERE id=target_transaction;
    ELSE
      DELETE FROM public.transactions WHERE id=target_transaction;
      deleted := deleted || jsonb_build_array(jsonb_build_object('kind','transaction','id',target_transaction,'version',next_version));
    END IF;
    IF item->>'operation'<>'delete' THEN edited := edited || jsonb_build_array(jsonb_build_object('kind','transaction','entity',eb_private.fn_transaction_json(target_budget,target_transaction))); END IF;
  END LOOP;
  SELECT COALESCE(sum(amount::numeric) FILTER (WHERE balance_state='applied'),0),COALESCE(sum(amount::numeric) FILTER (WHERE balance_state<>'inert'),0)
    INTO new_total,final_total FROM public.transactions WHERE budget_id=target_budget AND schedule_id=target_schedule AND position=target_position;
  IF (context_changed OR jsonb_array_length(request->'transactions')>0) AND final_total>9007199254740991 THEN
    RAISE EXCEPTION 'EB_AMOUNT_OVERFLOW' USING ERRCODE = '22003'; END IF;
  deltas := jsonb_build_array(
    jsonb_build_object('accountId',old_context->'accountId','delta',CASE WHEN old_context->>'direction'='income' THEN -old_total ELSE old_total END),
    jsonb_build_object('accountId',new_context->'accountId','delta',CASE WHEN new_context->>'direction'='income' THEN new_total ELSE -new_total END));
  IF old_context->>'transferToAccountId' IS NOT NULL THEN deltas := deltas || jsonb_build_array(jsonb_build_object('accountId',old_context->'transferToAccountId','delta',-old_total)); END IF;
  IF new_context->>'transferToAccountId' IS NOT NULL THEN deltas := deltas || jsonb_build_array(jsonb_build_object('accountId',new_context->'transferToAccountId','delta',new_total)); END IF;
  entities := eb_private.fn_apply_account_deltas(target_budget,deltas,actor,written_at);
  UPDATE public.flows SET version=version+1,updated_at=written_at WHERE id=target_flow;
  entities := jsonb_build_array(jsonb_build_object('kind','flow','entity',eb_private.fn_flow_json(target_budget,target_flow))) || entities || edited;
  SELECT jsonb_agg(jsonb_build_object('kind',entry->>'kind','id',entry->'entity'->>'id','version',entry->'entity'->'version','operation','upsert') ORDER BY ordinality)
    INTO changes FROM jsonb_array_elements(entities) WITH ORDINALITY AS entries(entry,ordinality);
  FOR item IN SELECT jsonb_array_elements(deleted) LOOP changes := changes || jsonb_build_array(item || '{"operation":"delete"}'::jsonb); END LOOP;
  revision := eb_private.fn_record_budget_entity_changes(target_budget,changes,mutation_request_id);
  RETURN jsonb_build_object('requestId',mutation_request_id,'scopeRevision',revision,'entities',entities,'deleted',deleted,'created',created);
END $function$;

CREATE FUNCTION public.fn_occurrence_save(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid; normalized jsonb; command_name text; mutation_request_id uuid; target_budget uuid; fingerprint text;
  prior public.mutation_receipts%ROWTYPE; combined jsonb; result jsonb;
BEGIN
  actor := eb_private.fn_require_mutation_actor(); normalized := eb_private.fn_occurrence_save_input(request);
  command_name := normalized->>'command'; mutation_request_id := (normalized->>'requestId')::uuid; target_budget := (normalized->>'budgetId')::uuid;
  IF NOT EXISTS(SELECT 1 FROM public.budget_access WHERE budget_id=target_budget AND user_id=actor AND role IN ('edit','owner')) THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE = '42501'; END IF;
  PERFORM eb_private.fn_lock_budget(target_budget);
  fingerprint := encode(sha256(convert_to(normalized::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.mutation_receipts r WHERE r.actor_id=actor AND r.request_id=mutation_request_id;
  IF FOUND THEN
    IF prior.command<>command_name OR prior.input_sha256<>fingerprint THEN RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE = '22023'; END IF;
    RETURN prior.result;
  END IF;
  combined := normalized;
  result := eb_private.fn_apply_occurrence_save(combined,actor);
  IF octet_length(result::text)>8388608 THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,mutation_request_id,'budget',target_budget,command_name,fingerprint,result,(result->>'scopeRevision')::bigint,(result->'entities'->0->'entity'->>'updatedAt')::timestamptz);
  RETURN result;
END $function$;

CREATE OR REPLACE FUNCTION public.fn_transaction_mutate(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid; normalized jsonb; command_name text; mutation_request_id uuid; target_budget uuid; fingerprint text;
  prior public.mutation_receipts%ROWTYPE; combined jsonb; result jsonb;
BEGIN
  actor := eb_private.fn_require_mutation_actor(); normalized := eb_private.fn_transaction_command_input(request);
  command_name := normalized->>'command'; mutation_request_id := (normalized->>'requestId')::uuid; target_budget := (normalized->>'budgetId')::uuid;
  IF NOT EXISTS(SELECT 1 FROM public.budget_access WHERE budget_id=target_budget AND user_id=actor AND role IN ('edit','owner')) THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE = '42501'; END IF;
  PERFORM eb_private.fn_lock_budget(target_budget);
  fingerprint := encode(sha256(convert_to(normalized::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.mutation_receipts r WHERE r.actor_id=actor AND r.request_id=mutation_request_id;
  IF FOUND THEN
    IF prior.command<>command_name OR prior.input_sha256<>fingerprint THEN RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE = '22023'; END IF;
    RETURN prior.result;
  END IF;
  combined := jsonb_build_object('command','occurrence.save','requestId',normalized->'requestId','budgetId',normalized->'budgetId',
    'flowId',normalized->'flowId','scheduleId',normalized->'scheduleId','position',normalized->'position','expectedFlowVersion',normalized->'expectedFlowVersion',
    'change',NULL,'transactions',jsonb_build_array((normalized-ARRAY['command','requestId','budgetId','flowId','scheduleId','position','expectedFlowVersion'])
      || jsonb_build_object('operation',split_part(command_name,'.',2),'operationId',mutation_request_id)));
  result := eb_private.fn_apply_occurrence_save(combined,actor)-'created';
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,mutation_request_id,'budget',target_budget,command_name,fingerprint,result,(result->>'scopeRevision')::bigint,(result->'entities'->0->'entity'->>'updatedAt')::timestamptz);
  RETURN result;
END $function$;

CREATE OR REPLACE FUNCTION public.fn_occurrence_mutate(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid; normalized jsonb; command_name text; mutation_request_id uuid; target_budget uuid; fingerprint text;
  prior public.mutation_receipts%ROWTYPE; combined jsonb; result jsonb;
BEGIN
  actor := eb_private.fn_require_mutation_actor(); normalized := eb_private.fn_occurrence_command_input(request);
  command_name := normalized->>'command'; mutation_request_id := (normalized->>'requestId')::uuid; target_budget := (normalized->>'budgetId')::uuid;
  IF NOT EXISTS(SELECT 1 FROM public.budget_access WHERE budget_id=target_budget AND user_id=actor AND role IN ('edit','owner')) THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE = '42501'; END IF;
  PERFORM eb_private.fn_lock_budget(target_budget);
  fingerprint := encode(sha256(convert_to(normalized::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.mutation_receipts r WHERE r.actor_id=actor AND r.request_id=mutation_request_id;
  IF FOUND THEN
    IF prior.command<>command_name OR prior.input_sha256<>fingerprint THEN RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE = '22023'; END IF;
    RETURN prior.result;
  END IF;
  combined := jsonb_build_object('command','occurrence.save','requestId',normalized->'requestId','budgetId',normalized->'budgetId',
    'flowId',normalized->'flowId','scheduleId',normalized->'scheduleId','position',normalized->'position','expectedFlowVersion',normalized->'expectedFlowVersion',
    'change',(normalized-ARRAY['command','requestId','budgetId','flowId','scheduleId','position','expectedFlowVersion']) || jsonb_build_object('operation',split_part(command_name,'.',2)),
    'transactions','[]'::jsonb);
  result := eb_private.fn_apply_occurrence_save(combined,actor)-'created';
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,mutation_request_id,'budget',target_budget,command_name,fingerprint,result,(result->>'scopeRevision')::bigint,(result->'entities'->0->'entity'->>'updatedAt')::timestamptz);
  RETURN result;
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_occurrence_save_input(jsonb),eb_private.fn_apply_occurrence_save(jsonb,uuid),public.fn_occurrence_save(jsonb),public.fn_transaction_mutate(jsonb),public.fn_occurrence_mutate(jsonb) FROM PUBLIC;
DO $privileges$
DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_occurrence_save_input(jsonb),eb_private.fn_apply_occurrence_save(jsonb,uuid),public.fn_occurrence_save(jsonb),public.fn_transaction_mutate(jsonb),public.fn_occurrence_mutate(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM eb_private.installation WHERE mode='local') THEN GRANT EXECUTE ON FUNCTION public.fn_occurrence_save(jsonb),public.fn_transaction_mutate(jsonb),public.fn_occurrence_mutate(jsonb) TO eb_local_app;
  ELSE GRANT EXECUTE ON FUNCTION public.fn_occurrence_save(jsonb),public.fn_transaction_mutate(jsonb),public.fn_occurrence_mutate(jsonb) TO authenticated; END IF;
END $privileges$;

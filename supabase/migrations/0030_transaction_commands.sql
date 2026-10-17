-- Occurrence context is derived from stored definitions and explicit overrides.
-- Null clearing is distinct from an absent override. Resolution state belongs
-- to history/schedule positions, never to this ordinary pending-edit boundary.
CREATE FUNCTION eb_private.fn_occurrence_overrides(input jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog
AS $function$
DECLARE normalized jsonb := input; key text; amount bigint;
BEGIN
  IF jsonb_typeof(input) IS DISTINCT FROM 'object' OR input - ARRAY['name','description','accountId','categoryId','transferToAccountId','amount','sortOrder','status','payOnDate','paidDate'] <> '{}'::jsonb THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  IF input ? 'name' THEN normalized := jsonb_set(normalized,'{name}',to_jsonb(eb_private.fn_json_budget_name(input->'name'))); END IF;
  IF input ? 'description' AND (jsonb_typeof(input->'description') NOT IN ('string','null') OR length(input->>'description')>1000) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  FOREACH key IN ARRAY ARRAY['accountId','categoryId'] LOOP
    IF input ? key AND NOT eb_private.fn_json_uuid_valid(input->key) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  END LOOP;
  IF input ? 'transferToAccountId' AND input->'transferToAccountId' <> 'null'::jsonb AND NOT eb_private.fn_json_uuid_valid(input->'transferToAccountId') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  IF input ? 'amount' THEN
    amount := eb_private.fn_json_minor_units(input->'amount');
    IF amount < 0 THEN RAISE EXCEPTION 'EB_INVALID_MONEY' USING ERRCODE = '22023'; END IF;
    normalized := jsonb_set(normalized,'{amount}',to_jsonb(amount));
  END IF;
  IF input ? 'sortOrder' THEN PERFORM eb_private.fn_json_sort_rank(input->'sortOrder'); END IF;
  IF input ? 'status' AND (jsonb_typeof(input->'status') IS DISTINCT FROM 'string' OR input->>'status' NOT IN ('scheduled','pending')) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  IF input ? 'payOnDate' AND NOT eb_private.fn_json_date_valid(input->'payOnDate') THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  IF input ? 'paidDate' AND input->'paidDate'<>'null'::jsonb AND NOT eb_private.fn_json_date_valid(input->'paidDate') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  RETURN normalized;
END $function$;

CREATE FUNCTION eb_private.fn_open_occurrence_context(target_budget uuid,target_flow uuid,target_schedule uuid,target_position bigint) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog
AS $function$
DECLARE current_flow public.flows%ROWTYPE; definition jsonb; overrides jsonb; due_date date;
  source_account uuid; destination uuid; category uuid; direction text;
BEGIN
  SELECT * INTO current_flow FROM public.flows WHERE budget_id=target_budget AND id=target_flow;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.schedules WHERE budget_id=target_budget AND flow_id=target_flow AND id=target_schedule) THEN
    RAISE EXCEPTION 'EB_SCHEDULE_NOT_FOUND' USING ERRCODE = '23503'; END IF;
  definition := eb_private.fn_schedule_definition(target_budget,target_schedule);
  due_date := eb_private.fn_schedule_occurrence_date(definition->'timing',to_jsonb(target_position));
  IF EXISTS(SELECT 1 FROM public.schedule_positions WHERE budget_id=target_budget AND schedule_id=target_schedule AND position=target_position)
    OR EXISTS(SELECT 1 FROM public.history WHERE budget_id=target_budget AND schedule_id=target_schedule AND position=target_position) THEN
    RAISE EXCEPTION 'EB_OCCURRENCE_CLOSED' USING ERRCODE = '23503'; END IF;
  SELECT patch INTO overrides FROM public.occurrence_changes WHERE budget_id=target_budget AND flow_id=target_flow AND schedule_id=target_schedule AND position=target_position;
  overrides := eb_private.fn_occurrence_overrides(COALESCE(overrides,'{}'::jsonb));
  source_account := COALESCE((overrides->>'accountId')::uuid,current_flow.account_id);
  category := COALESCE((overrides->>'categoryId')::uuid,current_flow.category_id);
  destination := CASE WHEN overrides ? 'transferToAccountId' THEN (overrides->>'transferToAccountId')::uuid ELSE current_flow.transfer_to_account_id END;
  IF NOT EXISTS(SELECT 1 FROM public.accounts WHERE budget_id=target_budget AND id=source_account)
    OR (destination IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.accounts WHERE budget_id=target_budget AND id=destination)) THEN
    RAISE EXCEPTION 'EB_ACCOUNT_NOT_FOUND' USING ERRCODE = '23503'; END IF;
  SELECT type INTO direction FROM public.categories WHERE budget_id=target_budget AND id=category;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_CATEGORY_NOT_FOUND' USING ERRCODE = '23503'; END IF;
  IF (direction='transfer') <> (destination IS NOT NULL) THEN RAISE EXCEPTION 'EB_TRANSFER_CATEGORY' USING ERRCODE = '23514'; END IF;
  IF source_account=destination THEN RAISE EXCEPTION 'EB_TRANSFER_ACCOUNT' USING ERRCODE = '23514'; END IF;
  RETURN jsonb_build_object('accountId',source_account,'categoryId',category,'transferToAccountId',destination,'direction',direction,
    'dueDate',eb_private.fn_date_only_text(due_date),'amount',COALESCE(overrides->'amount',definition->'amount'));
END $function$;

CREATE FUNCTION eb_private.fn_transaction_command_input(request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog
AS $function$
DECLARE normalized jsonb := request; command_name text; payload jsonb; key text; keys text[]; amount bigint;
BEGIN
  IF jsonb_typeof(request) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  command_name := request->>'command';
  keys := ARRAY['command','requestId','budgetId','flowId','scheduleId','position','expectedFlowVersion'];
  CASE command_name
    WHEN 'transaction.create' THEN
      keys := keys || ARRAY['input'];
      IF jsonb_typeof(request->'input') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
      payload := '{"description":null}'::jsonb || (request->'input');
      IF NOT eb_private.fn_json_object_shape(payload,ARRAY['date','amount','description']) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
    WHEN 'transaction.update' THEN
      keys := keys || ARRAY['transactionId','expectedVersion','patch']; payload := request->'patch';
      IF jsonb_typeof(payload) IS DISTINCT FROM 'object' OR payload='{}'::jsonb OR payload-ARRAY['date','amount','description']<>'{}'::jsonb THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
    WHEN 'transaction.delete' THEN keys := keys || ARRAY['transactionId','expectedVersion']; payload := '{}'::jsonb;
    ELSE RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023';
  END CASE;
  IF NOT eb_private.fn_json_object_shape(request,keys) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  FOREACH key IN ARRAY ARRAY['requestId','budgetId','flowId','scheduleId'] || CASE WHEN command_name='transaction.create' THEN '{}'::text[] ELSE ARRAY['transactionId'] END LOOP
    IF NOT eb_private.fn_json_uuid_valid(request->key) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  END LOOP;
  FOREACH key IN ARRAY ARRAY['position','expectedFlowVersion'] || CASE WHEN command_name='transaction.create' THEN '{}'::text[] ELSE ARRAY['expectedVersion'] END LOOP
    IF NOT eb_private.fn_json_integer_valid(request->key,1,9007199254740991) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
    normalized := jsonb_set(normalized,ARRAY[key],to_jsonb((request->>key)::numeric::bigint));
  END LOOP;
  IF payload ? 'date' AND NOT eb_private.fn_json_date_valid(payload->'date') THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  IF payload ? 'description' AND (jsonb_typeof(payload->'description') NOT IN ('string','null') OR length(payload->>'description')>1000) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  IF payload ? 'amount' THEN
    amount := eb_private.fn_json_minor_units(payload->'amount');
    IF amount < 0 THEN RAISE EXCEPTION 'EB_INVALID_MONEY' USING ERRCODE = '22023'; END IF;
    payload := jsonb_set(payload,'{amount}',to_jsonb(amount));
  END IF;
  IF command_name='transaction.delete' THEN RETURN normalized; END IF;
  RETURN jsonb_set(normalized,CASE WHEN command_name='transaction.create' THEN ARRAY['input'] ELSE ARRAY['patch'] END,payload);
END $function$;

CREATE FUNCTION eb_private.fn_transaction_json(target_budget uuid,target_transaction uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $function$
  SELECT jsonb_build_object('id',t.id,'budgetId',t.budget_id,'flowId',t.flow_id,'scheduleId',t.schedule_id,'position',t.position,
    'date',eb_private.fn_date_only_text(t.date),'amount',t.amount,'description',t.description,'source',t.source,
    'sourceIdentity',t.source_identity,'receiptId',t.receipt_id,'historyId',t.history_id,'balanceState',t.balance_state,
    'createdAt',to_char(t.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updatedAt',to_char(t.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'version',t.version)
  FROM public.transactions t WHERE t.budget_id=target_budget AND t.id=target_transaction
$function$;

-- The caller holds the budget guard. Exact numeric sums are checked before
-- integer assignment; transfer totals are checked after both sides change.
CREATE FUNCTION eb_private.fn_apply_occurrence_balance(target_budget uuid,source_account uuid,destination uuid,direction text,magnitude_delta numeric,actor uuid,written_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog
AS $function$
DECLARE current_account public.accounts%ROWTYPE; next_balance numeric; delta numeric; entities jsonb := '[]'::jsonb;
BEGIN
  IF direction IS NULL OR direction NOT IN ('income','expense','transfer') OR magnitude_delta IS NULL OR magnitude_delta<>trunc(magnitude_delta)
    OR magnitude_delta NOT BETWEEN -9007199254740991 AND 9007199254740991 OR actor IS NULL OR written_at IS NULL THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  IF (direction='transfer')<>(destination IS NOT NULL) THEN RAISE EXCEPTION 'EB_TRANSFER_CATEGORY' USING ERRCODE = '23514'; END IF;
  IF source_account=destination THEN RAISE EXCEPTION 'EB_TRANSFER_ACCOUNT' USING ERRCODE = '23514'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.accounts WHERE budget_id=target_budget AND id=source_account)
    OR (destination IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.accounts WHERE budget_id=target_budget AND id=destination)) THEN
    RAISE EXCEPTION 'EB_ACCOUNT_NOT_FOUND' USING ERRCODE = '23503'; END IF;
  IF magnitude_delta<>0 THEN
    FOR current_account IN SELECT * FROM public.accounts WHERE budget_id=target_budget AND id IN (source_account,destination) ORDER BY id FOR UPDATE LOOP
      delta := CASE WHEN current_account.id=destination OR direction='income' THEN magnitude_delta ELSE -magnitude_delta END;
      next_balance := current_account.balance::numeric+delta;
      IF next_balance NOT BETWEEN -9007199254740991 AND 9007199254740991 THEN RAISE EXCEPTION 'EB_AMOUNT_OVERFLOW' USING ERRCODE = '22003'; END IF;
      IF current_account.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE = '22003'; END IF;
      UPDATE public.accounts SET balance=next_balance::bigint,version=version+1,updated_at=written_at,last_modified_by=actor WHERE id=current_account.id;
      entities := entities || jsonb_build_array(jsonb_build_object('kind','account','entity',eb_private.fn_account_json(target_budget,current_account.id)));
    END LOOP;
  END IF;
  PERFORM eb_private.fn_account_totals(target_budget);
  RETURN entities;
END $function$;

CREATE FUNCTION eb_private.fn_record_budget_entity_changes(target_budget uuid,changes jsonb,request_id uuid) RETURNS bigint
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog
AS $function$
DECLARE revision bigint; item jsonb; written_at timestamptz := date_trunc('milliseconds',clock_timestamp());
BEGIN
  IF request_id IS NULL OR jsonb_typeof(changes) IS DISTINCT FROM 'array' OR jsonb_array_length(changes)=0 THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  FOR item IN SELECT jsonb_array_elements(changes) LOOP
    IF NOT eb_private.fn_json_object_shape(item,ARRAY['kind','id','version','operation'])
      OR jsonb_typeof(item->'kind') IS DISTINCT FROM 'string' OR length(item->>'kind')=0
      OR NOT eb_private.fn_json_uuid_valid(item->'id') OR NOT eb_private.fn_json_integer_valid(item->'version',1,9007199254740991)
      OR jsonb_typeof(item->'operation') IS DISTINCT FROM 'string' OR item->>'operation' NOT IN ('upsert','delete','invalidate') THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(changes) AS entries(value) GROUP BY entries.value->>'kind',entries.value->>'id' HAVING count(*)>1) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  UPDATE public.scope_revisions s SET revision=s.revision+1,updated_at=written_at
    WHERE s.kind='budget' AND s.id=target_budget AND s.revision<9007199254740991 RETURNING s.revision INTO revision;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_REVISION_OVERFLOW' USING ERRCODE = '22003'; END IF;
  INSERT INTO public.scope_changes(scope_kind,scope_id,revision,ordinal,entity_kind,entity_id,entity_version,operation,request_id,created_at)
    SELECT 'budget',target_budget,revision,entries.ordinality,entries.item->>'kind',(entries.item->>'id')::uuid,(entries.item->>'version')::numeric::bigint,entries.item->>'operation',request_id,written_at
    FROM jsonb_array_elements(changes) WITH ORDINALITY AS entries(item,ordinality);
  INSERT INTO public.change_delivery(scope_kind,scope_id,revision) VALUES('budget',target_budget,revision);
  RETURN revision;
END $function$;

CREATE OR REPLACE FUNCTION eb_private.fn_record_budget_entity_change(target_budget_id uuid,entity_kind text,entity_id uuid,entity_version bigint,operation text,request_id uuid) RETURNS bigint
LANGUAGE sql VOLATILE SET search_path = pg_catalog
AS $function$
  SELECT eb_private.fn_record_budget_entity_changes(target_budget_id,jsonb_build_array(jsonb_build_object('kind',entity_kind,'id',entity_id,'version',entity_version,'operation',operation)),request_id)
$function$;

CREATE FUNCTION public.fn_transaction_mutate(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid; normalized jsonb; command_name text; mutation_request_id uuid; target_budget uuid; target_flow uuid; target_schedule uuid; target_position bigint; target_transaction uuid;
  fingerprint text; prior public.mutation_receipts%ROWTYPE; current_flow public.flows%ROWTYPE; current_transaction public.transactions%ROWTYPE;
  context jsonb; payload jsonb; old_amount bigint := 0; new_amount bigint := 0; next_version bigint; total numeric;
  entities jsonb; deleted jsonb := '[]'::jsonb; changes jsonb; item jsonb; revision bigint; result jsonb; written_at timestamptz;
BEGIN
  actor := eb_private.fn_require_mutation_actor(); normalized := eb_private.fn_transaction_command_input(request);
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
  context := eb_private.fn_open_occurrence_context(target_budget,target_flow,target_schedule,target_position);
  payload := CASE WHEN command_name='transaction.create' THEN normalized->'input' ELSE COALESCE(normalized->'patch','{}'::jsonb) END;
  IF command_name<>'transaction.create' THEN
    target_transaction := (normalized->>'transactionId')::uuid;
    SELECT * INTO current_transaction FROM public.transactions WHERE budget_id=target_budget AND flow_id=target_flow AND schedule_id=target_schedule AND position=target_position AND id=target_transaction FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_TRANSACTION_NOT_FOUND' USING ERRCODE = '23503'; END IF;
    IF current_transaction.source<>'manual' OR current_transaction.source_identity IS NOT NULL OR current_transaction.receipt_id IS NOT NULL OR current_transaction.history_id IS NOT NULL
      OR current_transaction.balance_state<>'applied' OR current_transaction.live_schedule_id IS DISTINCT FROM target_schedule
      OR EXISTS(SELECT 1 FROM public.receipt_postings WHERE budget_id=target_budget AND transaction_id=target_transaction)
      OR EXISTS(SELECT 1 FROM public.source_identities WHERE budget_id=target_budget AND transaction_id=target_transaction) THEN
      RAISE EXCEPTION 'EB_TRANSACTION_PROTECTED' USING ERRCODE = '42501'; END IF;
    IF current_transaction.version<>(normalized->>'expectedVersion')::bigint THEN RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE = 'P0001'; END IF;
    IF current_transaction.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE = '22003'; END IF;
    old_amount := current_transaction.amount; next_version := current_transaction.version+1;
  ELSE next_version := 1; END IF;
  written_at := date_trunc('milliseconds',clock_timestamp());
  IF command_name='transaction.create' THEN
    new_amount := (payload->>'amount')::bigint;
    INSERT INTO public.transactions(budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,description,source,balance_state,created_at,updated_at)
      VALUES(target_budget,target_flow,target_schedule,target_schedule,target_position,(payload->>'date')::date,new_amount,payload->>'description','manual','applied',written_at,written_at) RETURNING id INTO target_transaction;
  ELSIF command_name='transaction.update' THEN
    new_amount := COALESCE((payload->>'amount')::bigint,old_amount);
    UPDATE public.transactions SET date=CASE WHEN payload ? 'date' THEN (payload->>'date')::date ELSE date END,
      amount=new_amount,description=CASE WHEN payload ? 'description' THEN payload->>'description' ELSE description END,version=next_version,updated_at=written_at WHERE id=target_transaction;
  ELSE
    DELETE FROM public.transactions WHERE id=target_transaction;
    deleted := jsonb_build_array(jsonb_build_object('kind','transaction','id',target_transaction,'version',next_version));
  END IF;
  SELECT COALESCE(sum(amount::numeric),0) INTO total FROM public.transactions WHERE budget_id=target_budget AND schedule_id=target_schedule AND position=target_position AND balance_state<>'inert';
  IF total>9007199254740991 THEN RAISE EXCEPTION 'EB_AMOUNT_OVERFLOW' USING ERRCODE = '22003'; END IF;
  entities := eb_private.fn_apply_occurrence_balance(target_budget,(context->>'accountId')::uuid,(context->>'transferToAccountId')::uuid,context->>'direction',new_amount::numeric-old_amount::numeric,actor,written_at);
  UPDATE public.flows SET version=version+1,updated_at=written_at WHERE id=target_flow;
  entities := jsonb_build_array(jsonb_build_object('kind','flow','entity',eb_private.fn_flow_json(target_budget,target_flow))) || entities;
  IF command_name<>'transaction.delete' THEN entities := entities || jsonb_build_array(jsonb_build_object('kind','transaction','entity',eb_private.fn_transaction_json(target_budget,target_transaction))); END IF;
  SELECT jsonb_agg(jsonb_build_object('kind',entry->>'kind','id',entry->'entity'->>'id','version',entry->'entity'->'version','operation','upsert') ORDER BY ordinality)
    INTO changes FROM jsonb_array_elements(entities) WITH ORDINALITY AS entries(entry,ordinality);
  FOR item IN SELECT jsonb_array_elements(deleted) LOOP changes := changes || jsonb_build_array(item || '{"operation":"delete"}'::jsonb); END LOOP;
  revision := eb_private.fn_record_budget_entity_changes(target_budget,changes,mutation_request_id);
  result := jsonb_build_object('requestId',mutation_request_id,'scopeRevision',revision,'entities',entities,'deleted',deleted);
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,mutation_request_id,'budget',target_budget,command_name,fingerprint,result,revision,written_at);
  RETURN result;
END $function$;

-- An occurrence-only category also fixes the direction of posted transactions.
CREATE OR REPLACE FUNCTION public.fn_category_mutate(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid; normalized jsonb; command_name text; mutation_request_id uuid; target_budget uuid; target_category uuid;
  payload jsonb; fingerprint text; prior public.mutation_receipts%ROWTYPE; current_category public.categories%ROWTYPE;
  parent uuid; parent_type text; category_type text; next_rank numeric; next_version bigint; revision bigint;
  result jsonb; written_at timestamptz; violated_constraint text;
BEGIN
  actor := eb_private.fn_require_mutation_actor(); normalized := eb_private.fn_category_command_input(request);
  command_name := normalized->>'command'; mutation_request_id := (normalized->>'requestId')::uuid; target_budget := (normalized->>'budgetId')::uuid;
  IF NOT EXISTS (SELECT 1 FROM public.budget_access WHERE budget_id=target_budget AND user_id=actor AND role IN ('edit','owner')) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE = '42501'; END IF;
  PERFORM eb_private.fn_lock_budget(target_budget);
  fingerprint := encode(sha256(convert_to(normalized::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.mutation_receipts r WHERE r.actor_id=actor AND r.request_id=mutation_request_id;
  IF FOUND THEN
    IF prior.command <> command_name OR prior.input_sha256 <> fingerprint THEN RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE = '22023'; END IF;
    RETURN prior.result;
  END IF;
  payload := CASE WHEN command_name='category.create' THEN normalized->'input' ELSE normalized->'patch' END;
  IF command_name='category.create' THEN
    parent := (payload->>'parentId')::uuid; category_type := payload->>'type'; next_version := 1;
  ELSE
    target_category := (normalized->>'categoryId')::uuid;
    SELECT * INTO current_category FROM public.categories WHERE budget_id=target_budget AND id=target_category FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE = '42501'; END IF;
    IF current_category.version <> (normalized->>'expectedVersion')::bigint THEN RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE = 'P0001'; END IF;
    IF current_category.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE = '22003'; END IF;
    next_version := current_category.version+1;
    parent := CASE WHEN payload ? 'parentId' THEN (payload->>'parentId')::uuid ELSE current_category.parent_id END;
    category_type := COALESCE(payload->>'type',current_category.type);
    IF category_type <> current_category.type AND (
      EXISTS (SELECT 1 FROM public.categories WHERE budget_id=target_budget AND parent_id=target_category)
      OR EXISTS (SELECT 1 FROM public.flows WHERE budget_id=target_budget AND category_id=target_category)
      OR EXISTS (SELECT 1 FROM public.occurrence_changes WHERE budget_id=target_budget AND patch->>'categoryId'=target_category::text)) THEN
      -- Retyping dependents requires its later coherent financial command.
      RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE = '23503'; END IF;
  END IF;
  IF parent IS NOT NULL THEN
    SELECT type INTO parent_type FROM public.categories WHERE budget_id=target_budget AND id=parent;
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_CATEGORY_PARENT_NOT_FOUND' USING ERRCODE = '23503'; END IF;
    IF parent_type <> category_type THEN RAISE EXCEPTION 'EB_CATEGORY_TYPE_MISMATCH' USING ERRCODE = '23514'; END IF;
  END IF;
  written_at := date_trunc('milliseconds',clock_timestamp());
  IF command_name='category.create' THEN
    IF payload ? 'sortOrder' THEN next_rank := eb_private.fn_json_sort_rank(payload->'sortOrder');
    ELSE SELECT COALESCE(max(sort_order),0)+1 INTO next_rank FROM public.categories
      WHERE budget_id=target_budget AND parent_id IS NOT DISTINCT FROM parent AND type=category_type;
      PERFORM eb_private.fn_json_sort_rank(to_jsonb(trim_scale(next_rank)::text)); END IF;
    INSERT INTO public.categories(budget_id,name,description,type,parent_id,icon_name,sort_order,created_at,updated_at)
      VALUES (target_budget,payload->>'name',payload->>'description',category_type,parent,payload->>'iconName',next_rank,written_at,written_at)
      RETURNING id INTO target_category;
  ELSE
    UPDATE public.categories SET name=CASE WHEN payload ? 'name' THEN payload->>'name' ELSE name END,
      description=CASE WHEN payload ? 'description' THEN payload->>'description' ELSE description END,
      icon_name=CASE WHEN payload ? 'iconName' THEN payload->>'iconName' ELSE icon_name END,
      sort_order=CASE WHEN payload ? 'sortOrder' THEN (payload->>'sortOrder')::numeric ELSE sort_order END,
      parent_id=parent,type=category_type,version=next_version,updated_at=written_at WHERE id=target_category;
  END IF;
  revision := eb_private.fn_record_budget_entity_change(target_budget,'category',target_category,next_version,'upsert',mutation_request_id);
  result := jsonb_build_object('requestId',mutation_request_id,'scopeRevision',revision,
    'entities',jsonb_build_array(jsonb_build_object('kind','category','entity',eb_private.fn_category_json(target_budget,target_category))),'deleted','[]'::jsonb);
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES (actor,mutation_request_id,'budget',target_budget,command_name,fingerprint,result,revision,written_at);
  RETURN result;
EXCEPTION WHEN unique_violation THEN
  GET STACKED DIAGNOSTICS violated_constraint = CONSTRAINT_NAME;
  IF violated_constraint='idx_categories_budget_name' THEN RAISE EXCEPTION 'EB_DUPLICATE_NAME' USING ERRCODE = '23505'; END IF;
  RAISE;
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_occurrence_overrides(jsonb),eb_private.fn_open_occurrence_context(uuid,uuid,uuid,bigint),eb_private.fn_transaction_command_input(jsonb),eb_private.fn_transaction_json(uuid,uuid),eb_private.fn_apply_occurrence_balance(uuid,uuid,uuid,text,numeric,uuid,timestamptz),eb_private.fn_record_budget_entity_changes(uuid,jsonb,uuid),public.fn_transaction_mutate(jsonb) FROM PUBLIC;
DO $privileges$
DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_occurrence_overrides(jsonb),eb_private.fn_open_occurrence_context(uuid,uuid,uuid,bigint),eb_private.fn_transaction_command_input(jsonb),eb_private.fn_transaction_json(uuid,uuid),eb_private.fn_apply_occurrence_balance(uuid,uuid,uuid,text,numeric,uuid,timestamptz),eb_private.fn_record_budget_entity_changes(uuid,jsonb,uuid),public.fn_transaction_mutate(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM eb_private.installation WHERE mode='local') THEN GRANT EXECUTE ON FUNCTION public.fn_transaction_mutate(jsonb) TO eb_local_app;
  ELSE GRANT EXECUTE ON FUNCTION public.fn_transaction_mutate(jsonb) TO authenticated; END IF;
END $privileges$;

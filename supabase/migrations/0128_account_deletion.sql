-- Explicit account deletion preserves archived facts and durable source identities.
-- Other account commands keep their existing normalization and receipt contracts.

CREATE OR REPLACE FUNCTION eb_private.fn_account_command_input(request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog
AS $function$
DECLARE command_name text; payload jsonb; normalized jsonb := request; key text; order_entry jsonb; normalized_order jsonb := '[]'::jsonb; seen uuid[] := ARRAY[]::uuid[];
BEGIN
  IF jsonb_typeof(request) IS DISTINCT FROM 'object' OR NOT eb_private.fn_json_uuid_valid(request->'requestId')
    OR NOT eb_private.fn_json_uuid_valid(request->'budgetId') THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  command_name := request->>'command';
  CASE command_name
    WHEN 'account.delete' THEN
      IF NOT eb_private.fn_json_object_shape(request,ARRAY['command','requestId','budgetId','accountId','expectedVersion','expectedScopeRevision','replacement'])
        OR NOT eb_private.fn_json_uuid_valid(request->'accountId')
        OR NOT eb_private.fn_json_integer_valid(request->'expectedVersion',1,9007199254740991)
        OR NOT eb_private.fn_json_integer_valid(request->'expectedScopeRevision',0,9007199254740991) THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
      normalized:=jsonb_set(jsonb_set(normalized,'{expectedVersion}',to_jsonb((request->>'expectedVersion')::numeric::bigint)),
        '{expectedScopeRevision}',to_jsonb((request->>'expectedScopeRevision')::numeric::bigint));
      IF request->'replacement'<>'null'::jsonb THEN
        payload:=request->'replacement';
        IF NOT eb_private.fn_json_object_shape(payload,ARRAY['accountId','expectedVersion'])
          OR NOT eb_private.fn_json_uuid_valid(payload->'accountId')
          OR NOT eb_private.fn_json_integer_valid(payload->'expectedVersion',1,9007199254740991)
          OR payload->>'accountId'=request->>'accountId' THEN
          RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
        normalized:=jsonb_set(normalized,'{replacement,expectedVersion}',to_jsonb((payload->>'expectedVersion')::numeric::bigint));
      END IF;
      RETURN normalized;
    WHEN 'account.reorder' THEN
      IF NOT eb_private.fn_json_object_shape(request,ARRAY['command','requestId','budgetId','order'])
        OR jsonb_typeof(request->'order') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
      IF jsonb_array_length(request->'order')=0 THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
      FOR order_entry IN SELECT jsonb_array_elements(request->'order') LOOP
        IF NOT eb_private.fn_json_object_shape(order_entry,ARRAY['accountId','expectedVersion'])
          OR NOT eb_private.fn_json_uuid_valid(order_entry->'accountId')
          OR NOT eb_private.fn_json_integer_valid(order_entry->'expectedVersion',1,9007199254740991) THEN
          RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
        IF (order_entry->>'accountId')::uuid=ANY(seen) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
        seen:=array_append(seen,(order_entry->>'accountId')::uuid);
        normalized_order:=normalized_order || jsonb_build_array(jsonb_set(order_entry,'{expectedVersion}',to_jsonb((order_entry->>'expectedVersion')::numeric::bigint)));
      END LOOP;
      RETURN jsonb_set(normalized,'{order}',normalized_order);
    WHEN 'account.create' THEN
      IF NOT eb_private.fn_json_object_shape(request, ARRAY['command','requestId','budgetId','input'])
        OR jsonb_typeof(request->'input') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
      payload := '{"description":null,"iconName":null,"type":"checking"}'::jsonb || (request->'input');
      IF NOT eb_private.fn_json_object_shape(payload - 'sortOrder', ARRAY['name','description','iconName','type','balance']) THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
    WHEN 'account.update' THEN
      IF NOT eb_private.fn_json_object_shape(request, ARRAY['command','requestId','budgetId','accountId','expectedVersion','patch'])
        OR jsonb_typeof(request->'patch') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
      payload := request->'patch';
      IF payload = '{}'::jsonb OR payload - ARRAY['name','description','iconName','type','sortOrder'] <> '{}'::jsonb THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
    WHEN 'account.edit' THEN
      IF NOT eb_private.fn_json_object_shape(request, ARRAY['command','requestId','budgetId','accountId','expectedVersion','input'])
        OR NOT eb_private.fn_json_object_shape(request->'input', ARRAY['name','description','iconName','type','balance']) THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
      payload := request->'input';
    WHEN 'account.adjustBalance' THEN
      IF NOT eb_private.fn_json_object_shape(request, ARRAY['command','requestId','budgetId','accountId','expectedVersion','input'])
        OR NOT eb_private.fn_json_object_shape(request->'input', ARRAY['balance']) THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
      payload := request->'input';
    ELSE RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023';
  END CASE;
  IF command_name <> 'account.create' THEN
    IF NOT eb_private.fn_json_uuid_valid(request->'accountId') OR NOT eb_private.fn_json_integer_valid(request->'expectedVersion', 1, 9007199254740991) THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
    normalized := jsonb_set(normalized, '{expectedVersion}', to_jsonb((request->>'expectedVersion')::numeric::bigint));
  END IF;
  -- Budget and account names deliberately share one Unicode normalization rule.
  IF payload ? 'name' THEN payload := jsonb_set(payload, '{name}', to_jsonb(eb_private.fn_json_budget_name(payload->'name'))); END IF;
  FOREACH key IN ARRAY ARRAY['description','iconName'] LOOP
    IF payload ? key AND jsonb_typeof(payload->key) NOT IN ('string','null') THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  END LOOP;
  IF length(payload->>'description') > 1000 THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  IF payload ? 'type' AND (jsonb_typeof(payload->'type') IS DISTINCT FROM 'string' OR payload->>'type' NOT IN ('checking','savings')) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  IF payload ? 'balance' THEN payload := jsonb_set(payload, '{balance}', to_jsonb(eb_private.fn_json_minor_units(payload->'balance'))); END IF;
  IF payload ? 'sortOrder' THEN PERFORM eb_private.fn_json_sort_rank(payload->'sortOrder'); END IF;
  RETURN jsonb_set(normalized, CASE WHEN command_name = 'account.update' THEN ARRAY['patch'] ELSE ARRAY['input'] END, payload);
END $function$;

CREATE OR REPLACE FUNCTION public.fn_account_mutate(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid; normalized jsonb; command_name text; mutation_request_id uuid; target_budget uuid; target_account uuid;
  payload jsonb; fingerprint text; prior public.mutation_receipts%ROWTYPE; current_account public.accounts%ROWTYPE;
  next_version bigint; revision bigint; result jsonb; written_at timestamptz; next_rank numeric; violated_constraint text; ordered_changes jsonb; ordered_entities jsonb;
BEGIN
  actor := eb_private.fn_require_mutation_actor();
  normalized := eb_private.fn_account_command_input(request);
  command_name := normalized->>'command'; mutation_request_id := (normalized->>'requestId')::uuid;
  target_budget := (normalized->>'budgetId')::uuid;
  IF NOT EXISTS (SELECT 1 FROM public.budget_access WHERE budget_id = target_budget AND user_id = actor AND role IN ('edit','owner')) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE = '42501'; END IF;
  PERFORM eb_private.fn_lock_budget(target_budget);
  fingerprint := encode(sha256(convert_to(normalized::text, 'UTF8')), 'hex');
  SELECT * INTO prior FROM public.mutation_receipts r WHERE r.actor_id = actor AND r.request_id = mutation_request_id;
  IF FOUND THEN
    IF prior.command <> command_name OR prior.input_sha256 <> fingerprint THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE = '22023'; END IF;
    IF command_name='account.delete' AND prior.result#>>'{deleted,0,bankAccountId}' IS NOT NULL
      AND NOT EXISTS(SELECT 1 FROM public.budget_access WHERE budget_id=target_budget AND user_id=actor AND role='owner') THEN
      RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
    RETURN prior.result;
  END IF;
  IF command_name='account.delete' THEN RETURN eb_private.fn_account_delete(normalized,actor); END IF;
  IF command_name='account.reorder' THEN
    -- The budget lock serializes collection membership; stable account lock order
    -- also composes with other financial writers.
    PERFORM 1 FROM public.accounts WHERE budget_id=target_budget ORDER BY id FOR UPDATE;
    IF (SELECT count(*) FROM public.accounts WHERE budget_id=target_budget) <> jsonb_array_length(normalized->'order')
      OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(normalized->'order') AS requested(item)
        LEFT JOIN public.accounts a ON a.budget_id=target_budget AND a.id=(requested.item->>'accountId')::uuid
        WHERE a.id IS NULL OR a.version<>(requested.item->>'expectedVersion')::bigint
      ) THEN RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001'; END IF;
    IF EXISTS (SELECT 1 FROM public.accounts WHERE budget_id=target_budget AND version=9007199254740991) THEN
      RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003'; END IF;
    written_at:=date_trunc('milliseconds',clock_timestamp());
    UPDATE public.accounts a SET sort_order=requested.ordinality,version=a.version+1,
      last_modified_by=actor,updated_at=written_at
      FROM jsonb_array_elements(normalized->'order') WITH ORDINALITY AS requested(item,ordinality)
      WHERE a.budget_id=target_budget AND a.id=(requested.item->>'accountId')::uuid;
    SELECT jsonb_agg(jsonb_build_object('kind','account','id',a.id,'version',a.version,'operation','upsert') ORDER BY requested.ordinality),
      jsonb_agg(jsonb_build_object('kind','account','entity',eb_private.fn_account_json(target_budget,a.id)) ORDER BY requested.ordinality)
      INTO ordered_changes,ordered_entities
      FROM jsonb_array_elements(normalized->'order') WITH ORDINALITY AS requested(item,ordinality)
      JOIN public.accounts a ON a.budget_id=target_budget AND a.id=(requested.item->>'accountId')::uuid;
    revision:=eb_private.fn_record_budget_entity_changes(target_budget,ordered_changes,mutation_request_id);
    result:=jsonb_build_object('requestId',mutation_request_id,'scopeRevision',revision,'entities',ordered_entities,'deleted','[]'::jsonb);
    INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
      VALUES(actor,mutation_request_id,'budget',target_budget,command_name,fingerprint,result,revision,written_at);
    RETURN result;
  END IF;
  payload := CASE WHEN command_name = 'account.update' THEN normalized->'patch' ELSE normalized->'input' END;
  IF command_name = 'account.create' THEN
    IF payload ? 'sortOrder' THEN next_rank := eb_private.fn_json_sort_rank(payload->'sortOrder');
    ELSE SELECT COALESCE(max(sort_order), 0) + 1 INTO next_rank FROM public.accounts WHERE budget_id = target_budget;
      PERFORM eb_private.fn_json_sort_rank(to_jsonb(trim_scale(next_rank)::text)); END IF;
    written_at := date_trunc('milliseconds', clock_timestamp()); next_version := 1;
    INSERT INTO public.accounts(budget_id, name, description, balance, type, icon_name, sort_order, last_modified_by, created_at, updated_at)
      VALUES (target_budget, payload->>'name', payload->>'description', (payload->>'balance')::numeric::bigint,
        payload->>'type', payload->>'iconName', next_rank, actor, written_at, written_at) RETURNING id INTO target_account;
  ELSE
    target_account := (normalized->>'accountId')::uuid;
    SELECT * INTO current_account FROM public.accounts WHERE budget_id = target_budget AND id = target_account FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE = '42501'; END IF;
    IF current_account.version <> (normalized->>'expectedVersion')::bigint THEN RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE = 'P0001'; END IF;
    IF current_account.version = 9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE = '22003'; END IF;
    written_at := date_trunc('milliseconds', clock_timestamp()); next_version := current_account.version + 1;
    UPDATE public.accounts SET
      name = CASE WHEN payload ? 'name' THEN payload->>'name' ELSE name END,
      description = CASE WHEN payload ? 'description' THEN payload->>'description' ELSE description END,
      icon_name = CASE WHEN payload ? 'iconName' THEN payload->>'iconName' ELSE icon_name END,
      type = CASE WHEN payload ? 'type' THEN payload->>'type' ELSE type END,
      sort_order = CASE WHEN payload ? 'sortOrder' THEN (payload->>'sortOrder')::numeric ELSE sort_order END,
      balance = CASE WHEN command_name IN ('account.adjustBalance','account.edit') THEN (payload->>'balance')::numeric::bigint ELSE balance END,
      last_modified_by = actor, version = next_version, updated_at = written_at WHERE id = target_account;
  END IF;
  PERFORM eb_private.fn_account_totals(target_budget);
  revision := eb_private.fn_record_budget_entity_change(target_budget, 'account', target_account, next_version, 'upsert', mutation_request_id);
  result := jsonb_build_object('requestId', mutation_request_id, 'scopeRevision', revision,
    'entities', jsonb_build_array(jsonb_build_object('kind','account','entity',eb_private.fn_account_json(target_budget, target_account))), 'deleted', '[]'::jsonb);
  INSERT INTO public.mutation_receipts(actor_id, request_id, scope_kind, scope_id, command, input_sha256, result, committed_revision, created_at)
    VALUES (actor, mutation_request_id, 'budget', target_budget, command_name, fingerprint, result, revision, written_at);
  RETURN result;
EXCEPTION WHEN unique_violation THEN
  GET STACKED DIAGNOSTICS violated_constraint = CONSTRAINT_NAME;
  IF violated_constraint = 'idx_accounts_budget_name' THEN RAISE EXCEPTION 'EB_DUPLICATE_NAME' USING ERRCODE = '23505'; END IF;
  RAISE;
END $function$;

-- Called only after the public command owns the identity/budget locks and replay check.
CREATE FUNCTION eb_private.fn_account_delete(request jsonb,actor uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog
AS $function$
DECLARE target_budget uuid:=(request->>'budgetId')::uuid; target_account uuid:=(request->>'accountId')::uuid;
  replacement uuid:=(request#>>'{replacement,accountId}')::uuid; request_id uuid:=(request->>'requestId')::uuid;
  current_account public.accounts%ROWTYPE; replacement_account public.accounts%ROWTYPE;
  affected_flows uuid[]; affected_schedules uuid[]; change_ids uuid[]; history_ids uuid[]; transaction_ids uuid[];
  receipt_ids uuid[]; posting_ids uuid[]; batch_ids uuid[]; bank_transaction_ids uuid[];
  impact jsonb; target_set record; exhausted boolean; payment record; context jsonb; replacement_delta numeric:=0;
  changes jsonb:='[]'::jsonb; entities jsonb:='[]'::jsonb; result jsonb; revision bigint;
  written_at timestamptz:=date_trunc('milliseconds',clock_timestamp());
BEGIN
  SELECT * INTO current_account FROM public.accounts WHERE budget_id=target_budget AND id=target_account;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  IF current_account.bank_account_id IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM public.budget_access WHERE budget_id=target_budget AND user_id=actor AND role='owner') THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  IF current_account.version<>(request->>'expectedVersion')::bigint
    OR COALESCE((SELECT s.revision FROM public.scope_revisions s WHERE s.kind='budget' AND s.id=target_budget),0)<>(request->>'expectedScopeRevision')::bigint THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001'; END IF;
  IF current_account.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003'; END IF;
  IF replacement IS NOT NULL THEN
    SELECT * INTO replacement_account FROM public.accounts WHERE budget_id=target_budget AND id=replacement;
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_ACCOUNT_NOT_FOUND' USING ERRCODE='23503'; END IF;
    IF replacement_account.version<>(request#>>'{replacement,expectedVersion}')::bigint THEN
      RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001'; END IF;
    impact:=public.fn_account_deletion_read(jsonb_build_object('budgetId',target_budget,'accountId',target_account));
    IF EXISTS(SELECT 1 FROM jsonb_array_elements(impact->'replacements') entry
      WHERE entry#>>'{account,id}'=replacement::text AND (entry->>'blockedByTransfer')::boolean) THEN
      RAISE EXCEPTION 'EB_TRANSFER_ACCOUNT' USING ERRCODE='23514'; END IF;
  END IF;
  SELECT ARRAY(SELECT eb_private.fn_account_affected_flows(target_budget,target_account)) INTO affected_flows;
  SELECT ARRAY(SELECT id FROM public.schedules WHERE budget_id=target_budget AND flow_id=ANY(affected_flows)) INTO affected_schedules;
  SELECT ARRAY(SELECT id FROM public.occurrence_changes WHERE budget_id=target_budget AND flow_id=ANY(affected_flows)
    AND (replacement IS NULL OR patch->>'accountId'=target_account::text OR patch->>'transferToAccountId'=target_account::text)) INTO change_ids;
  SELECT ARRAY(SELECT id FROM public.history WHERE budget_id=target_budget AND
    (account_id=target_account OR transfer_to_account_id=target_account OR (replacement IS NULL AND
      (flow_id=ANY(affected_flows) OR live_schedule_id=ANY(affected_schedules) OR change_id=ANY(change_ids))))) INTO history_ids;
  SELECT ARRAY(SELECT id FROM public.transactions WHERE budget_id=target_budget AND replacement IS NULL AND
    (flow_id=ANY(affected_flows) OR live_schedule_id=ANY(affected_schedules))) INTO transaction_ids;
  SELECT ARRAY(SELECT id FROM public.receipts WHERE budget_id=target_budget AND
    (paid_from_account_id=target_account OR (replacement IS NULL AND live_schedule_id=ANY(affected_schedules)))) INTO receipt_ids;
  SELECT ARRAY(SELECT id FROM public.receipt_postings WHERE budget_id=target_budget AND replacement IS NULL AND
    (flow_id=ANY(affected_flows) OR live_schedule_id=ANY(affected_schedules))) INTO posting_ids;
  SELECT ARRAY(SELECT id FROM public.import_batches WHERE budget_id=target_budget AND account_id=target_account) INTO batch_ids;
  SELECT ARRAY(SELECT id FROM public.bank_transactions WHERE budget_id=target_budget AND account_id=target_account) INTO bank_transaction_ids;

  -- All collections share the budget guard. Lock each affected set in stable order,
  -- and refuse version exhaustion before any mutation or dependent FK action.
  FOR target_set IN SELECT * FROM (VALUES
    ('flows',affected_flows),('occurrence_changes',change_ids),('history',history_ids),('transactions',transaction_ids),
    ('receipts',receipt_ids),('receipt_postings',posting_ids),('import_batches',batch_ids),('bank_transactions',bank_transaction_ids)
  ) sets(table_name,ids) LOOP
    EXECUTE format('SELECT id FROM public.%I WHERE budget_id=$1 AND id=ANY($2) ORDER BY id FOR UPDATE',target_set.table_name)
      USING target_budget,target_set.ids;
    EXECUTE format('SELECT EXISTS(SELECT 1 FROM public.%I WHERE budget_id=$1 AND id=ANY($2) AND version=9007199254740991)',target_set.table_name)
      INTO exhausted USING target_budget,target_set.ids;
    IF exhausted THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003'; END IF;
  END LOOP;
  PERFORM 1 FROM public.accounts WHERE budget_id=target_budget AND (id=target_account OR id=replacement) ORDER BY id FOR UPDATE;

  IF replacement IS NOT NULL THEN
    -- Only live, applied, unarchived payments acquire a different future reversal
    -- account. Move their stored financial contribution, not the opening balance
    -- or immutable archived history. Detached and unapplied rows remain inert here.
    FOR payment IN SELECT t.flow_id,t.live_schedule_id,t.position,sum(t.amount::numeric) AS magnitude
      FROM public.transactions t JOIN public.schedules s ON s.budget_id=t.budget_id AND s.flow_id=t.flow_id AND s.id=t.live_schedule_id
      WHERE t.budget_id=target_budget AND t.flow_id=ANY(affected_flows) AND t.history_id IS NULL AND t.balance_state='applied'
      GROUP BY t.flow_id,t.live_schedule_id,t.position ORDER BY t.flow_id,t.live_schedule_id,t.position LOOP
      IF payment.magnitude>9007199254740991 THEN RAISE EXCEPTION 'EB_AMOUNT_OVERFLOW' USING ERRCODE='22003'; END IF;
      context:=eb_private.fn_open_occurrence_context(target_budget,payment.flow_id,payment.live_schedule_id,payment.position);
      IF context->>'accountId'=target_account::text THEN
        replacement_delta:=replacement_delta+CASE WHEN context->>'direction'='income' THEN payment.magnitude ELSE -payment.magnitude END;
      ELSIF context->>'transferToAccountId'=target_account::text THEN
        replacement_delta:=replacement_delta+payment.magnitude;
      END IF;
    END LOOP;
  END IF;

  SELECT COALESCE(jsonb_agg(item ORDER BY kind,id),'[]'::jsonb) INTO changes FROM (
    SELECT 'flow' AS kind,id,jsonb_build_object('kind','flow','id',id,'version',version+1,'operation',CASE WHEN replacement IS NULL THEN 'delete' ELSE 'upsert' END) AS item
      FROM public.flows WHERE budget_id=target_budget AND id=ANY(affected_flows)
    UNION ALL SELECT 'occurrence-change',id,jsonb_build_object('kind','occurrence-change','id',id,'version',version+1,'operation',CASE WHEN replacement IS NULL THEN 'delete' ELSE 'upsert' END)
      FROM public.occurrence_changes WHERE budget_id=target_budget AND id=ANY(change_ids)
    UNION ALL SELECT 'history',id,jsonb_build_object('kind','history','id',id,'version',version+1,'operation','upsert')
      FROM public.history WHERE budget_id=target_budget AND id=ANY(history_ids)
    UNION ALL SELECT 'transaction',id,jsonb_build_object('kind','transaction','id',id,'version',version+1,'operation','upsert')
      FROM public.transactions WHERE budget_id=target_budget AND id=ANY(transaction_ids)
  ) affected;

  UPDATE public.history SET
    account_id=CASE WHEN account_id=target_account THEN NULL ELSE account_id END,
    transfer_to_account_id=CASE WHEN transfer_to_account_id=target_account THEN NULL ELSE transfer_to_account_id END,
    flow_id=CASE WHEN replacement IS NULL AND flow_id=ANY(affected_flows) THEN NULL ELSE flow_id END,
    live_schedule_id=CASE WHEN replacement IS NULL AND live_schedule_id=ANY(affected_schedules) THEN NULL ELSE live_schedule_id END,
    change_id=CASE WHEN replacement IS NULL AND change_id=ANY(change_ids) THEN NULL ELSE change_id END,
    version=version+1,updated_at=written_at WHERE budget_id=target_budget AND id=ANY(history_ids);
  UPDATE public.transactions SET
    flow_id=CASE WHEN flow_id=ANY(affected_flows) THEN NULL ELSE flow_id END,
    live_schedule_id=CASE WHEN live_schedule_id=ANY(affected_schedules) THEN NULL ELSE live_schedule_id END,
    version=version+1,updated_at=written_at WHERE budget_id=target_budget AND id=ANY(transaction_ids);
  UPDATE public.receipts SET
    paid_from_account_id=CASE WHEN paid_from_account_id=target_account THEN NULL ELSE paid_from_account_id END,
    live_schedule_id=CASE WHEN replacement IS NULL AND live_schedule_id=ANY(affected_schedules) THEN NULL ELSE live_schedule_id END,
    version=version+1,updated_at=written_at WHERE budget_id=target_budget AND id=ANY(receipt_ids);
  UPDATE public.receipt_postings SET
    flow_id=CASE WHEN flow_id=ANY(affected_flows) THEN NULL ELSE flow_id END,
    live_schedule_id=CASE WHEN live_schedule_id=ANY(affected_schedules) THEN NULL ELSE live_schedule_id END,
    version=version+1,updated_at=written_at WHERE budget_id=target_budget AND id=ANY(posting_ids);
  UPDATE public.import_batches SET account_id=NULL,
    state=CASE WHEN state IN ('pending','review','committing') THEN 'cancelled' ELSE state END,
    version=version+1,updated_at=written_at WHERE budget_id=target_budget AND id=ANY(batch_ids);
  UPDATE public.bank_transactions SET account_id=NULL,version=version+1,updated_at=written_at
    WHERE budget_id=target_budget AND id=ANY(bank_transaction_ids);
  UPDATE public.source_identities SET account_id=NULL WHERE budget_id=target_budget AND account_id=target_account;

  IF replacement IS NULL THEN
    DELETE FROM public.schedule_positions WHERE budget_id=target_budget AND schedule_id=ANY(affected_schedules);
    DELETE FROM public.occurrence_changes WHERE budget_id=target_budget AND id=ANY(change_ids);
    DELETE FROM public.product_mappings WHERE budget_id=target_budget AND flow_id=ANY(affected_flows);
    DELETE FROM public.receipt_sync_rules WHERE budget_id=target_budget AND flow_id=ANY(affected_flows);
    DELETE FROM public.schedules WHERE budget_id=target_budget AND id=ANY(affected_schedules);
    DELETE FROM public.flows WHERE budget_id=target_budget AND id=ANY(affected_flows);
  ELSE
    UPDATE public.occurrence_changes SET patch=patch
      || CASE WHEN patch->>'accountId'=target_account::text THEN jsonb_build_object('accountId',replacement) ELSE '{}'::jsonb END
      || CASE WHEN patch->>'transferToAccountId'=target_account::text THEN jsonb_build_object('transferToAccountId',replacement) ELSE '{}'::jsonb END,
      version=version+1,updated_at=written_at WHERE budget_id=target_budget AND id=ANY(change_ids);
    UPDATE public.flows SET account_id=CASE WHEN account_id=target_account THEN replacement ELSE account_id END,
      transfer_to_account_id=CASE WHEN transfer_to_account_id=target_account THEN replacement ELSE transfer_to_account_id END,
      version=version+1,updated_at=written_at WHERE budget_id=target_budget AND id=ANY(affected_flows);
  END IF;
  DELETE FROM public.accounts WHERE budget_id=target_budget AND id=target_account;
  IF replacement IS NOT NULL THEN
    entities:=eb_private.fn_apply_account_deltas(target_budget,jsonb_build_array(jsonb_build_object('accountId',replacement,'delta',replacement_delta)),actor,written_at);
  ELSE PERFORM eb_private.fn_account_totals(target_budget); END IF;

  changes:=changes || jsonb_build_array(
    jsonb_build_object('kind','account','id',target_account,'version',current_account.version+1,'operation','delete'),
    -- One scope invalidation covers bank/receipt/source/mapping consumers as well as
    -- complete financial entry, including dependencies without independent versions.
    jsonb_build_object('kind','budget','id',target_budget,'version',(SELECT version FROM public.budgets WHERE id=target_budget),'operation','invalidate')
  ) || COALESCE((SELECT jsonb_agg(jsonb_build_object('kind','account','id',entry#>'{entity,id}','version',entry#>'{entity,version}','operation','upsert'))
    FROM jsonb_array_elements(entities) entry),'[]'::jsonb);
  revision:=eb_private.fn_record_budget_entity_changes(target_budget,changes,request_id);
  result:=jsonb_build_object('requestId',request_id,'scopeRevision',revision,'entities',entities,'deleted',jsonb_build_array(
    jsonb_build_object('kind','account','id',target_account,'budgetId',target_budget,'version',current_account.version+1,'bankAccountId',current_account.bank_account_id)));
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,request_id,'budget',target_budget,'account.delete',encode(sha256(convert_to(request::text,'UTF8')),'hex'),result,revision,written_at);
  RETURN result;
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_account_delete(jsonb,uuid) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_account_delete(jsonb,uuid) FROM %I',role_name);
  END LOOP;
END $privileges$;

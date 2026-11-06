-- Reorder a complete versioned account set atomically with server-derived integer ranks.
-- Existing account commands and exact historical receipt replay remain unchanged.

CREATE OR REPLACE FUNCTION eb_private.fn_account_command_input(request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog
AS $function$
DECLARE command_name text; payload jsonb; normalized jsonb := request; key text; order_entry jsonb; normalized_order jsonb := '[]'::jsonb; seen uuid[] := ARRAY[]::uuid[];
BEGIN
  IF jsonb_typeof(request) IS DISTINCT FROM 'object' OR NOT eb_private.fn_json_uuid_valid(request->'requestId')
    OR NOT eb_private.fn_json_uuid_valid(request->'budgetId') THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  command_name := request->>'command';
  CASE command_name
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
    RETURN prior.result;
  END IF;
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

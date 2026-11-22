-- Reviewed flow removal preserves financial history and supports explicit product reassignment.

CREATE OR REPLACE FUNCTION eb_private.fn_flow_command_input(request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog
AS $function$
DECLARE command_name text; payload jsonb; normalized jsonb := request; key text; schedules jsonb := '[]'; item jsonb; ids uuid[] := '{}'; schedule_id uuid; order_entry jsonb; normalized_order jsonb := '[]'::jsonb; seen uuid[] := ARRAY[]::uuid[];
BEGIN
  IF jsonb_typeof(request) IS DISTINCT FROM 'object' OR NOT eb_private.fn_json_uuid_valid(request->'requestId')
    OR NOT eb_private.fn_json_uuid_valid(request->'budgetId') THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  command_name := request->>'command';
  CASE command_name
    WHEN 'flow.delete' THEN
      IF NOT eb_private.fn_json_object_shape(request,ARRAY['command','requestId','budgetId','flowId','expectedVersion','expectedScopeRevision','replacement'])
        OR NOT eb_private.fn_json_uuid_valid(request->'flowId')
        OR NOT eb_private.fn_json_integer_valid(request->'expectedVersion',1,9007199254740991)
        OR NOT eb_private.fn_json_integer_valid(request->'expectedScopeRevision',0,9007199254740991) THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
      IF request->'replacement'<>'null'::jsonb THEN
        IF NOT eb_private.fn_json_object_shape(request->'replacement',ARRAY['flowId','expectedVersion'])
          OR NOT eb_private.fn_json_uuid_valid(request#>'{replacement,flowId}')
          OR NOT eb_private.fn_json_integer_valid(request#>'{replacement,expectedVersion}',1,9007199254740991)
          OR request#>>'{replacement,flowId}'=request->>'flowId' THEN
          RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
        normalized:=jsonb_set(normalized,'{replacement,expectedVersion}',to_jsonb((request#>>'{replacement,expectedVersion}')::numeric::bigint));
      END IF;
      RETURN jsonb_set(jsonb_set(normalized,'{expectedVersion}',to_jsonb((request->>'expectedVersion')::numeric::bigint)),
        '{expectedScopeRevision}',to_jsonb((request->>'expectedScopeRevision')::numeric::bigint));
    WHEN 'flow.reorder' THEN
      IF NOT eb_private.fn_json_object_shape(request,ARRAY['command','requestId','budgetId','order'])
        OR jsonb_typeof(request->'order') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
      IF jsonb_array_length(request->'order')=0 THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
      FOR order_entry IN SELECT jsonb_array_elements(request->'order') LOOP
        IF NOT eb_private.fn_json_object_shape(order_entry,ARRAY['flowId','expectedVersion'])
          OR NOT eb_private.fn_json_uuid_valid(order_entry->'flowId')
          OR NOT eb_private.fn_json_integer_valid(order_entry->'expectedVersion',1,9007199254740991) THEN
          RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
        IF (order_entry->>'flowId')::uuid=ANY(seen) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
        seen:=array_append(seen,(order_entry->>'flowId')::uuid);
        normalized_order:=normalized_order || jsonb_build_array(jsonb_set(order_entry,'{expectedVersion}',to_jsonb((order_entry->>'expectedVersion')::numeric::bigint)));
      END LOOP;
      RETURN jsonb_set(normalized,'{order}',normalized_order);
    WHEN 'flow.create' THEN
      IF NOT eb_private.fn_json_object_shape(request, ARRAY['command','requestId','budgetId','input'])
        OR jsonb_typeof(request->'input') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
      payload := '{"description":null,"transferToAccountId":null,"autoPay":false,"showProgress":false,"spansPeriod":false,"bankDescription":null,"schedules":[]}'::jsonb || (request->'input');
      IF NOT eb_private.fn_json_object_shape(payload - 'sortOrder', ARRAY['name','description','accountId','categoryId','transferToAccountId','autoPay','showProgress','spansPeriod','bankDescription','schedules']) THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
    WHEN 'flow.update' THEN
      IF NOT eb_private.fn_json_object_shape(request, ARRAY['command','requestId','budgetId','flowId','expectedVersion','patch'])
        OR jsonb_typeof(request->'patch') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
      payload := request->'patch';
      IF payload = '{}'::jsonb OR payload - ARRAY['name','description','accountId','categoryId','transferToAccountId','autoPay','showProgress','spansPeriod','bankDescription','sortOrder','schedules'] <> '{}'::jsonb
        OR NOT eb_private.fn_json_uuid_valid(request->'flowId') OR NOT eb_private.fn_json_integer_valid(request->'expectedVersion',1,9007199254740991) THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
      normalized := jsonb_set(normalized,'{expectedVersion}',to_jsonb((request->>'expectedVersion')::numeric::bigint));
    ELSE RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023';
  END CASE;
  IF payload ? 'name' THEN payload := jsonb_set(payload,'{name}',to_jsonb(eb_private.fn_json_budget_name(payload->'name'))); END IF;
  FOREACH key IN ARRAY ARRAY['description','bankDescription'] LOOP
    IF payload ? key AND jsonb_typeof(payload->key) NOT IN ('string','null') THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  END LOOP;
  IF length(payload->>'description') > 1000 THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  FOREACH key IN ARRAY ARRAY['autoPay','showProgress','spansPeriod'] LOOP
    IF payload ? key AND jsonb_typeof(payload->key) IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  END LOOP;
  FOREACH key IN ARRAY ARRAY['accountId','categoryId'] LOOP
    IF payload ? key AND NOT eb_private.fn_json_uuid_valid(payload->key) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  END LOOP;
  IF payload ? 'transferToAccountId' AND payload->'transferToAccountId' <> 'null'::jsonb AND NOT eb_private.fn_json_uuid_valid(payload->'transferToAccountId') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  IF payload ? 'sortOrder' THEN PERFORM eb_private.fn_json_sort_rank(payload->'sortOrder'); END IF;
  IF payload ? 'schedules' THEN
    IF jsonb_typeof(payload->'schedules') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
    FOR item IN SELECT jsonb_array_elements(payload->'schedules') LOOP
      item := eb_private.fn_flow_schedule_input(item,command_name='flow.update');
      IF item ? 'id' THEN
        schedule_id := (item->>'id')::uuid;
        IF schedule_id=ANY(ids) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
        ids := array_append(ids,schedule_id);
      END IF;
      schedules := schedules || jsonb_build_array(item);
    END LOOP;
    payload := jsonb_set(payload,'{schedules}',schedules);
  END IF;
  RETURN jsonb_set(normalized,CASE WHEN command_name='flow.create' THEN ARRAY['input'] ELSE ARRAY['patch'] END,payload);
END $function$;

-- The public command holds the identity and budget guards before dispatch.
CREATE FUNCTION eb_private.fn_flow_delete(request jsonb,actor uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog
AS $function$
DECLARE target_budget uuid:=(request->>'budgetId')::uuid; target_flow uuid:=(request->>'flowId')::uuid;
  replacement uuid:=(request#>>'{replacement,flowId}')::uuid; request_id uuid:=(request->>'requestId')::uuid;
  current_flow public.flows%ROWTYPE; replacement_flow public.flows%ROWTYPE;
  schedule_ids uuid[]; change_ids uuid[]; history_ids uuid[]; transaction_ids uuid[];
  receipt_ids uuid[]; posting_ids uuid[]; mapping_ids uuid[]; rule_ids uuid[];
  target_set record; exhausted boolean; changes jsonb:='[]'::jsonb; result jsonb; revision bigint;
  written_at timestamptz:=date_trunc('milliseconds',clock_timestamp());
BEGIN
  SELECT * INTO current_flow FROM public.flows WHERE budget_id=target_budget AND id=target_flow FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  IF current_flow.version<>(request->>'expectedVersion')::bigint
    OR COALESCE((SELECT s.revision FROM public.scope_revisions s WHERE s.kind='budget' AND s.id=target_budget),0)<>(request->>'expectedScopeRevision')::bigint THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001'; END IF;
  IF current_flow.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003'; END IF;
  IF replacement IS NOT NULL THEN
    SELECT * INTO replacement_flow FROM public.flows WHERE budget_id=target_budget AND id=replacement FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_FLOW_NOT_FOUND' USING ERRCODE='23503'; END IF;
    IF replacement_flow.version<>(request#>>'{replacement,expectedVersion}')::bigint THEN
      RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001'; END IF;
  END IF;
  SELECT ARRAY(SELECT id FROM public.schedules WHERE budget_id=target_budget AND flow_id=target_flow) INTO schedule_ids;
  SELECT ARRAY(SELECT id FROM public.occurrence_changes WHERE budget_id=target_budget AND flow_id=target_flow) INTO change_ids;
  -- Already detached marker history is preserved byte-for-byte. Only rows whose
  -- live references change acquire a new version; immutable occurrence keys stay.
  SELECT ARRAY(SELECT id FROM public.history WHERE budget_id=target_budget AND
    (flow_id=target_flow OR live_schedule_id=ANY(schedule_ids) OR change_id=ANY(change_ids))) INTO history_ids;
  SELECT ARRAY(SELECT id FROM public.transactions WHERE budget_id=target_budget AND
    (flow_id=target_flow OR live_schedule_id=ANY(schedule_ids))) INTO transaction_ids;
  SELECT ARRAY(SELECT id FROM public.receipts WHERE budget_id=target_budget AND live_schedule_id=ANY(schedule_ids)) INTO receipt_ids;
  SELECT ARRAY(SELECT id FROM public.receipt_postings WHERE budget_id=target_budget AND
    (flow_id=target_flow OR live_schedule_id=ANY(schedule_ids))) INTO posting_ids;
  SELECT ARRAY(SELECT id FROM public.product_mappings WHERE budget_id=target_budget AND flow_id=target_flow) INTO mapping_ids;
  SELECT ARRAY(SELECT id FROM public.receipt_sync_rules WHERE budget_id=target_budget AND flow_id=target_flow) INTO rule_ids;
  FOR target_set IN SELECT * FROM (VALUES
    ('schedules',schedule_ids),('occurrence_changes',change_ids),('history',history_ids),('transactions',transaction_ids),
    ('receipts',receipt_ids),('receipt_postings',posting_ids),('product_mappings',mapping_ids),('receipt_sync_rules',rule_ids)
  ) sets(table_name,ids) LOOP
    EXECUTE format('SELECT id FROM public.%I WHERE budget_id=$1 AND id=ANY($2) ORDER BY id FOR UPDATE',target_set.table_name)
      USING target_budget,target_set.ids;
    EXECUTE format('SELECT EXISTS(SELECT 1 FROM public.%I WHERE budget_id=$1 AND id=ANY($2) AND version=9007199254740991)',target_set.table_name)
      INTO exhausted USING target_budget,target_set.ids;
    IF exhausted THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003'; END IF;
  END LOOP;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('kind',kind,'id',id,'version',version+1,'operation',operation) ORDER BY kind,id),'[]'::jsonb)
    INTO changes FROM (
      SELECT 'occurrence-change' AS kind,id,version,'delete' AS operation FROM public.occurrence_changes WHERE budget_id=target_budget AND id=ANY(change_ids)
      UNION ALL SELECT 'history',id,version,'upsert' FROM public.history WHERE budget_id=target_budget AND id=ANY(history_ids)
      UNION ALL SELECT 'transaction',id,version,'upsert' FROM public.transactions WHERE budget_id=target_budget AND id=ANY(transaction_ids)
    ) affected;
  UPDATE public.history SET
    flow_id=CASE WHEN flow_id=target_flow THEN NULL ELSE flow_id END,
    live_schedule_id=CASE WHEN live_schedule_id=ANY(schedule_ids) THEN NULL ELSE live_schedule_id END,
    change_id=CASE WHEN change_id=ANY(change_ids) THEN NULL ELSE change_id END,
    version=version+1,updated_at=written_at WHERE budget_id=target_budget AND id=ANY(history_ids);
  UPDATE public.transactions SET
    flow_id=CASE WHEN flow_id=target_flow THEN NULL ELSE flow_id END,
    live_schedule_id=CASE WHEN live_schedule_id=ANY(schedule_ids) THEN NULL ELSE live_schedule_id END,
    version=version+1,updated_at=written_at WHERE budget_id=target_budget AND id=ANY(transaction_ids);
  UPDATE public.receipts SET live_schedule_id=NULL,version=version+1,updated_at=written_at
    WHERE budget_id=target_budget AND id=ANY(receipt_ids);
  UPDATE public.receipt_postings SET
    flow_id=CASE WHEN flow_id=target_flow THEN NULL ELSE flow_id END,
    live_schedule_id=CASE WHEN live_schedule_id=ANY(schedule_ids) THEN NULL ELSE live_schedule_id END,
    version=version+1,updated_at=written_at WHERE budget_id=target_budget AND id=ANY(posting_ids);
  IF replacement IS NULL THEN
    DELETE FROM public.product_mappings WHERE budget_id=target_budget AND id=ANY(mapping_ids);
  ELSE
    UPDATE public.product_mappings SET flow_id=replacement,version=version+1,updated_at=written_at
      WHERE budget_id=target_budget AND id=ANY(mapping_ids);
  END IF;
  DELETE FROM public.receipt_sync_rules WHERE budget_id=target_budget AND id=ANY(rule_ids);
  DELETE FROM public.schedule_positions WHERE budget_id=target_budget AND schedule_id=ANY(schedule_ids);
  DELETE FROM public.occurrence_changes WHERE budget_id=target_budget AND id=ANY(change_ids);
  DELETE FROM public.schedules WHERE budget_id=target_budget AND id=ANY(schedule_ids);
  DELETE FROM public.flows WHERE budget_id=target_budget AND id=target_flow;
  -- Deletion changes no financial contribution, source identity or immutable
  -- history field. Schedules belong to the flow aggregate; one budget invalidation
  -- also covers receipt and mapping consumers without unsupported event kinds.
  changes:=changes||jsonb_build_array(
    jsonb_build_object('kind','flow','id',target_flow,'version',current_flow.version+1,'operation','delete'),
    jsonb_build_object('kind','budget','id',target_budget,'version',(SELECT version FROM public.budgets WHERE id=target_budget),'operation','invalidate'));
  revision:=eb_private.fn_record_budget_entity_changes(target_budget,changes,request_id);
  result:=jsonb_build_object('requestId',request_id,'scopeRevision',revision,'entities','[]'::jsonb,'deleted',jsonb_build_array(
    jsonb_build_object('kind','flow','id',target_flow,'budgetId',target_budget,'version',current_flow.version+1)));
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,request_id,'budget',target_budget,'flow.delete',encode(sha256(convert_to(request::text,'UTF8')),'hex'),result,revision,written_at);
  RETURN result;
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_flow_delete(jsonb,uuid) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_flow_delete(jsonb,uuid) FROM %I',role_name);
  END LOOP;
END $privileges$;

CREATE OR REPLACE FUNCTION public.fn_flow_mutate(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid; normalized jsonb; command_name text; mutation_request_id uuid; target_budget uuid; target_flow uuid;
  payload jsonb; fingerprint text; prior public.mutation_receipts%ROWTYPE; current_flow public.flows%ROWTYPE;
  source_account uuid; destination uuid; category uuid; category_type text; next_rank numeric; next_version bigint; revision bigint;
  result jsonb; written_at timestamptz; item jsonb; timing jsonb; existing public.schedules%ROWTYPE; keep_ids uuid[] := '{}'; schedule_id uuid; violated_constraint text; ordered_changes jsonb; ordered_entities jsonb;
BEGIN
  actor := eb_private.fn_require_mutation_actor(); normalized := eb_private.fn_flow_command_input(request);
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
  IF command_name='flow.delete' THEN RETURN eb_private.fn_flow_delete(normalized,actor); END IF;
  IF command_name='flow.reorder' THEN
    -- The budget lock serializes collection membership; stable flow lock order
    -- also composes with other financial writers. Schedules and their history stay unchanged.
    PERFORM 1 FROM public.flows WHERE budget_id=target_budget ORDER BY id FOR UPDATE;
    IF (SELECT count(*) FROM public.flows WHERE budget_id=target_budget) <> jsonb_array_length(normalized->'order')
      OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(normalized->'order') AS requested(item)
        LEFT JOIN public.flows a ON a.budget_id=target_budget AND a.id=(requested.item->>'flowId')::uuid
        WHERE a.id IS NULL OR a.version<>(requested.item->>'expectedVersion')::bigint
      ) THEN RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001'; END IF;
    IF EXISTS (SELECT 1 FROM public.flows WHERE budget_id=target_budget AND version=9007199254740991) THEN
      RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003'; END IF;
    written_at:=date_trunc('milliseconds',clock_timestamp());
    UPDATE public.flows a SET sort_order=requested.ordinality,version=a.version+1,
      updated_at=written_at
      FROM jsonb_array_elements(normalized->'order') WITH ORDINALITY AS requested(item,ordinality)
      WHERE a.budget_id=target_budget AND a.id=(requested.item->>'flowId')::uuid;
    SELECT jsonb_agg(jsonb_build_object('kind','flow','id',a.id,'version',a.version,'operation','upsert') ORDER BY requested.ordinality),
      jsonb_agg(jsonb_build_object('kind','flow','entity',eb_private.fn_flow_json(target_budget,a.id)) ORDER BY requested.ordinality)
      INTO ordered_changes,ordered_entities
      FROM jsonb_array_elements(normalized->'order') WITH ORDINALITY AS requested(item,ordinality)
      JOIN public.flows a ON a.budget_id=target_budget AND a.id=(requested.item->>'flowId')::uuid;
    revision:=eb_private.fn_record_budget_entity_changes(target_budget,ordered_changes,mutation_request_id);
    result:=jsonb_build_object('requestId',mutation_request_id,'scopeRevision',revision,'entities',ordered_entities,'deleted','[]'::jsonb);
    INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
      VALUES(actor,mutation_request_id,'budget',target_budget,command_name,fingerprint,result,revision,written_at);
    RETURN result;
  END IF;
  payload := CASE WHEN command_name='flow.create' THEN normalized->'input' ELSE normalized->'patch' END;
  IF command_name='flow.create' THEN
    source_account := (payload->>'accountId')::uuid; destination := (payload->>'transferToAccountId')::uuid;
    category := (payload->>'categoryId')::uuid; next_version := 1;
  ELSE
    target_flow := (normalized->>'flowId')::uuid;
    SELECT * INTO current_flow FROM public.flows WHERE budget_id=target_budget AND id=target_flow FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE = '42501'; END IF;
    IF current_flow.version <> (normalized->>'expectedVersion')::bigint THEN RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE = 'P0001'; END IF;
    IF current_flow.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE = '22003'; END IF;
    next_version := current_flow.version+1;
    source_account := COALESCE((payload->>'accountId')::uuid,current_flow.account_id);
    destination := CASE WHEN payload ? 'transferToAccountId' THEN (payload->>'transferToAccountId')::uuid ELSE current_flow.transfer_to_account_id END;
    category := COALESCE((payload->>'categoryId')::uuid,current_flow.category_id);
    IF (source_account IS DISTINCT FROM current_flow.account_id OR destination IS DISTINCT FROM current_flow.transfer_to_account_id OR category IS DISTINCT FROM current_flow.category_id)
      AND (EXISTS(SELECT 1 FROM public.schedules s WHERE s.budget_id=target_budget AND s.flow_id=target_flow AND eb_private.fn_schedule_has_dependencies(target_budget,s.id))
        OR EXISTS(SELECT 1 FROM public.history WHERE budget_id=target_budget AND flow_id=target_flow)
        OR EXISTS(SELECT 1 FROM public.transactions WHERE budget_id=target_budget AND flow_id=target_flow)
        OR EXISTS(SELECT 1 FROM public.receipt_postings WHERE budget_id=target_budget AND flow_id=target_flow)) THEN
      RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE = '23503'; END IF;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.accounts WHERE budget_id=target_budget AND id=source_account)
    OR (destination IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.accounts WHERE budget_id=target_budget AND id=destination)) THEN
    RAISE EXCEPTION 'EB_ACCOUNT_NOT_FOUND' USING ERRCODE = '23503'; END IF;
  SELECT type INTO category_type FROM public.categories WHERE budget_id=target_budget AND id=category;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_CATEGORY_NOT_FOUND' USING ERRCODE = '23503'; END IF;
  IF (category_type='transfer') <> (destination IS NOT NULL) THEN RAISE EXCEPTION 'EB_TRANSFER_CATEGORY' USING ERRCODE = '23514'; END IF;
  IF source_account=destination THEN RAISE EXCEPTION 'EB_TRANSFER_ACCOUNT' USING ERRCODE = '23514'; END IF;
  written_at := date_trunc('milliseconds',clock_timestamp());
  IF command_name='flow.create' THEN
    IF payload ? 'sortOrder' THEN next_rank := eb_private.fn_json_sort_rank(payload->'sortOrder');
    ELSE SELECT COALESCE(max(sort_order),0)+1 INTO next_rank FROM public.flows WHERE budget_id=target_budget;
      PERFORM eb_private.fn_json_sort_rank(to_jsonb(trim_scale(next_rank)::text)); END IF;
    INSERT INTO public.flows(budget_id,name,description,account_id,category_id,transfer_to_account_id,auto_pay,show_progress,spans_period,bank_description,sort_order,created_at,updated_at)
      VALUES (target_budget,payload->>'name',payload->>'description',source_account,category,destination,(payload->>'autoPay')::boolean,
        (payload->>'showProgress')::boolean,(payload->>'spansPeriod')::boolean,payload->>'bankDescription',next_rank,written_at,written_at)
      RETURNING id INTO target_flow;
  ELSE
    UPDATE public.flows SET name=CASE WHEN payload ? 'name' THEN payload->>'name' ELSE name END,
      description=CASE WHEN payload ? 'description' THEN payload->>'description' ELSE description END,
      bank_description=CASE WHEN payload ? 'bankDescription' THEN payload->>'bankDescription' ELSE bank_description END,
      sort_order=CASE WHEN payload ? 'sortOrder' THEN (payload->>'sortOrder')::numeric ELSE sort_order END,
      auto_pay=COALESCE((payload->>'autoPay')::boolean,auto_pay),show_progress=COALESCE((payload->>'showProgress')::boolean,show_progress),
      spans_period=COALESCE((payload->>'spansPeriod')::boolean,spans_period),account_id=source_account,category_id=category,
      transfer_to_account_id=destination,version=next_version,updated_at=written_at WHERE id=target_flow;
  END IF;
  IF payload ? 'schedules' THEN
    -- The aggregate version protects every child. Unchanged children keep their
    -- metadata, and dependent children cannot be silently rewritten or removed.
    FOR item IN SELECT jsonb_array_elements(payload->'schedules') LOOP
      timing := item->'timing'; schedule_id := (item->>'id')::uuid;
      IF schedule_id IS NOT NULL THEN
        SELECT * INTO existing FROM public.schedules WHERE budget_id=target_budget AND flow_id=target_flow AND id=schedule_id FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'EB_SCHEDULE_NOT_FOUND' USING ERRCODE = '23503'; END IF;
        keep_ids := array_append(keep_ids,schedule_id);
        IF eb_private.fn_schedule_definition(target_budget,schedule_id)=item THEN CONTINUE; END IF;
        IF eb_private.fn_schedule_has_dependencies(target_budget,schedule_id) THEN RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE = '23503'; END IF;
        IF existing.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE = '22003'; END IF;
        UPDATE public.schedules SET amount=(item->>'amount')::bigint,kind=timing->>'kind',interval_every=(timing->>'intervalEvery')::integer,
          one_time_date=(timing->>'oneTimeDate')::date,start_date=(timing->>'startDate')::date,end_date=(timing->>'endDate')::date,
          starting_position=(timing->>'startingPosition')::bigint,
          weekdays=ARRAY(SELECT value::smallint FROM jsonb_array_elements_text(timing->'weekdays')),
          month_days=ARRAY(SELECT value::smallint FROM jsonb_array_elements_text(timing->'monthDays')),
          version=version+1,updated_at=written_at WHERE id=schedule_id;
      ELSE
        INSERT INTO public.schedules(budget_id,flow_id,amount,kind,interval_every,one_time_date,start_date,end_date,starting_position,weekdays,month_days,created_at,updated_at)
          VALUES(target_budget,target_flow,(item->>'amount')::bigint,timing->>'kind',(timing->>'intervalEvery')::integer,
            (timing->>'oneTimeDate')::date,(timing->>'startDate')::date,(timing->>'endDate')::date,(timing->>'startingPosition')::bigint,
            ARRAY(SELECT value::smallint FROM jsonb_array_elements_text(timing->'weekdays')),
            ARRAY(SELECT value::smallint FROM jsonb_array_elements_text(timing->'monthDays')),written_at,written_at)
          RETURNING id INTO schedule_id;
        keep_ids := array_append(keep_ids,schedule_id);
      END IF;
    END LOOP;
    IF EXISTS(SELECT 1 FROM public.schedules s WHERE s.budget_id=target_budget AND s.flow_id=target_flow
      AND NOT(s.id=ANY(keep_ids)) AND eb_private.fn_schedule_has_dependencies(target_budget,s.id)) THEN
      RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE = '23503'; END IF;
    DELETE FROM public.schedules WHERE budget_id=target_budget AND flow_id=target_flow AND NOT(id=ANY(keep_ids));
  END IF;
  revision := eb_private.fn_record_budget_entity_change(target_budget,'flow',target_flow,next_version,'upsert',mutation_request_id);
  result := jsonb_build_object('requestId',mutation_request_id,'scopeRevision',revision,
    'entities',jsonb_build_array(jsonb_build_object('kind','flow','entity',eb_private.fn_flow_json(target_budget,target_flow))),'deleted','[]'::jsonb);
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,mutation_request_id,'budget',target_budget,command_name,fingerprint,result,revision,written_at);
  RETURN result;
EXCEPTION WHEN unique_violation THEN
  GET STACKED DIAGNOSTICS violated_constraint = CONSTRAINT_NAME;
  IF violated_constraint='idx_flows_budget_name' THEN RAISE EXCEPTION 'EB_DUPLICATE_NAME' USING ERRCODE = '23505'; END IF;
  RAISE;
END $function$;

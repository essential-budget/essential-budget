CREATE UNIQUE INDEX idx_flows_budget_name ON public.flows (budget_id, lower(name COLLATE pg_catalog.pg_c_utf8));
ALTER TABLE public.flows ADD CONSTRAINT ck_flows_description CHECK (description IS NULL OR length(description) <= 1000);

-- Reuse the retained timing validator after normalizing only unordered selections
-- and integral JSON representations. No occurrence state is accepted as input.
CREATE FUNCTION eb_private.fn_flow_schedule_input(input jsonb, allow_identity boolean) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog
AS $function$
DECLARE normalized jsonb := input; timing jsonb; key text; days jsonb; day jsonb; amount bigint;
BEGIN
  IF jsonb_typeof(input) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  IF allow_identity IS NULL OR NOT eb_private.fn_json_object_shape(input - 'id', ARRAY['amount','timing']) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  IF input ? 'id' AND (NOT allow_identity OR NOT eb_private.fn_json_uuid_valid(input->'id')) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  amount := eb_private.fn_json_minor_units(input->'amount');
  IF amount < 0 THEN RAISE EXCEPTION 'EB_INVALID_MONEY' USING ERRCODE = '22023'; END IF;
  normalized := jsonb_set(normalized,'{amount}',to_jsonb(amount)); timing := input->'timing';
  IF jsonb_typeof(timing) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  FOREACH key IN ARRAY ARRAY['weekdays','monthDays'] LOOP
    IF timing ? key THEN
      days := timing->key;
      IF jsonb_typeof(days) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
      FOR day IN SELECT jsonb_array_elements(days) LOOP
        IF NOT eb_private.fn_json_integer_valid(day,1,32) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
      END LOOP;
      SELECT COALESCE(jsonb_agg(value::text::numeric::integer ORDER BY value::text::numeric),'[]'::jsonb) INTO days FROM jsonb_array_elements(days);
      timing := jsonb_set(timing,ARRAY[key],days);
    END IF;
  END LOOP;
  IF NOT eb_private.fn_history_snapshot_valid(timing,'timing') THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  FOREACH key IN ARRAY ARRAY['startingPosition','intervalEvery'] LOOP
    IF timing ? key THEN timing := jsonb_set(timing,ARRAY[key],to_jsonb((timing->>key)::numeric::bigint)); END IF;
  END LOOP;
  RETURN jsonb_set(normalized,'{timing}',timing);
END $function$;

CREATE FUNCTION eb_private.fn_flow_command_input(request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog
AS $function$
DECLARE command_name text; payload jsonb; normalized jsonb := request; key text; schedules jsonb := '[]'; item jsonb; ids uuid[] := '{}'; schedule_id uuid;
BEGIN
  IF jsonb_typeof(request) IS DISTINCT FROM 'object' OR NOT eb_private.fn_json_uuid_valid(request->'requestId')
    OR NOT eb_private.fn_json_uuid_valid(request->'budgetId') THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  command_name := request->>'command';
  CASE command_name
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

CREATE FUNCTION eb_private.fn_schedule_definition(target_budget_id uuid, target_schedule_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $function$
  SELECT jsonb_build_object('id',s.id,'amount',s.amount,'timing',
    jsonb_build_object('kind',s.kind,'startingPosition',s.starting_position,'endDate',to_char(s.end_date,'YYYY-MM-DD')) ||
    CASE s.kind WHEN 'one-time' THEN jsonb_build_object('oneTimeDate',to_char(s.one_time_date,'YYYY-MM-DD'))
      WHEN 'weekly' THEN jsonb_build_object('startDate',to_char(s.start_date,'YYYY-MM-DD'),'intervalEvery',s.interval_every,'weekdays',s.weekdays)
      ELSE jsonb_build_object('startDate',to_char(s.start_date,'YYYY-MM-DD'),'intervalEvery',s.interval_every,'monthDays',s.month_days) END)
  FROM public.schedules s WHERE s.budget_id=target_budget_id AND s.id=target_schedule_id
$function$;

CREATE FUNCTION eb_private.fn_schedule_has_dependencies(target_budget_id uuid, target_schedule_id uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $function$
  SELECT EXISTS(SELECT 1 FROM public.occurrence_changes WHERE budget_id=target_budget_id AND schedule_id=target_schedule_id)
    OR EXISTS(SELECT 1 FROM public.history WHERE budget_id=target_budget_id AND schedule_id=target_schedule_id)
    OR EXISTS(SELECT 1 FROM public.transactions WHERE budget_id=target_budget_id AND schedule_id=target_schedule_id)
    OR EXISTS(SELECT 1 FROM public.schedule_positions WHERE budget_id=target_budget_id AND schedule_id=target_schedule_id)
    OR EXISTS(SELECT 1 FROM public.receipts WHERE budget_id=target_budget_id AND schedule_id=target_schedule_id)
    OR EXISTS(SELECT 1 FROM public.receipt_postings WHERE budget_id=target_budget_id AND schedule_id=target_schedule_id)
$function$;

CREATE FUNCTION eb_private.fn_flow_json(target_budget_id uuid, target_flow_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $function$
  SELECT jsonb_build_object('id',f.id,'budgetId',f.budget_id,'name',f.name,'description',f.description,
    'accountId',f.account_id,'categoryId',f.category_id,'transferToAccountId',f.transfer_to_account_id,
    'autoPay',f.auto_pay,'showProgress',f.show_progress,'spansPeriod',f.spans_period,'bankDescription',f.bank_description,
    'sortOrder',trim_scale(f.sort_order)::text,
    'createdAt',to_char(f.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updatedAt',to_char(f.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'version',f.version,
    'schedules',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',s.id,'budgetId',s.budget_id,'flowId',s.flow_id,
      'amount',s.amount,'kind',s.kind,'intervalEvery',s.interval_every,'oneTimeDate',to_char(s.one_time_date,'YYYY-MM-DD'),
      'startDate',to_char(s.start_date,'YYYY-MM-DD'),'endDate',to_char(s.end_date,'YYYY-MM-DD'),
      'startingPosition',s.starting_position,'weekdays',s.weekdays,'monthDays',s.month_days,
      'resolvedPositions',COALESCE((SELECT jsonb_agg(p.position ORDER BY p.position) FROM public.schedule_positions p WHERE p.budget_id=s.budget_id AND p.schedule_id=s.id AND p.state='resolved'),'[]'::jsonb),
      'deletedPositions',COALESCE((SELECT jsonb_agg(p.position ORDER BY p.position) FROM public.schedule_positions p WHERE p.budget_id=s.budget_id AND p.schedule_id=s.id AND p.state='deleted'),'[]'::jsonb),
      'createdAt',to_char(s.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'updatedAt',to_char(s.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'version',s.version) ORDER BY s.id)
      FROM public.schedules s WHERE s.budget_id=f.budget_id AND s.flow_id=f.id),'[]'::jsonb))
  FROM public.flows f WHERE f.budget_id=target_budget_id AND f.id=target_flow_id
$function$;

CREATE FUNCTION public.fn_flow_mutate(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid; normalized jsonb; command_name text; mutation_request_id uuid; target_budget uuid; target_flow uuid;
  payload jsonb; fingerprint text; prior public.mutation_receipts%ROWTYPE; current_flow public.flows%ROWTYPE;
  source_account uuid; destination uuid; category uuid; category_type text; next_rank numeric; next_version bigint; revision bigint;
  result jsonb; written_at timestamptz; item jsonb; timing jsonb; existing public.schedules%ROWTYPE; keep_ids uuid[] := '{}'; schedule_id uuid; violated_constraint text;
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

REVOKE ALL ON FUNCTION eb_private.fn_flow_schedule_input(jsonb,boolean),eb_private.fn_flow_command_input(jsonb),
  eb_private.fn_schedule_definition(uuid,uuid),eb_private.fn_schedule_has_dependencies(uuid,uuid),eb_private.fn_flow_json(uuid,uuid),public.fn_flow_mutate(jsonb) FROM PUBLIC;
DO $privileges$
DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_flow_schedule_input(jsonb,boolean),eb_private.fn_flow_command_input(jsonb),eb_private.fn_schedule_definition(uuid,uuid),eb_private.fn_schedule_has_dependencies(uuid,uuid),eb_private.fn_flow_json(uuid,uuid),public.fn_flow_mutate(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM eb_private.installation WHERE mode='local') THEN GRANT EXECUTE ON FUNCTION public.fn_flow_mutate(jsonb) TO eb_local_app;
  ELSE GRANT EXECUTE ON FUNCTION public.fn_flow_mutate(jsonb) TO authenticated; END IF;
END $privileges$;

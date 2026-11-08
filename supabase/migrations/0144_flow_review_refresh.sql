-- Ordinary reviewed flow edits refresh collections without replacing the budget entry.
-- Explicit invalidation, restore and cursor resync retain their full-entry reset semantics.
CREATE OR REPLACE FUNCTION public.fn_flow_mutate(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid; normalized jsonb; command_name text; mutation_request_id uuid; target_budget uuid; target_flow uuid;
  payload jsonb; fingerprint text; prior public.mutation_receipts%ROWTYPE; current_flow public.flows%ROWTYPE;
  source_account uuid; destination uuid; category uuid; category_type text; next_rank numeric; next_version bigint; revision bigint;
  result jsonb; written_at timestamptz; item jsonb; timing jsonb; existing public.schedules%ROWTYPE; keep_ids uuid[] := '{}'; schedule_id uuid; violated_constraint text; ordered_changes jsonb; ordered_entities jsonb; reviewed_changes jsonb := '[]'::jsonb;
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
  -- Check both edit dimensions before any helper can remove their dependency evidence.
  IF command_name='flow.update' AND payload ? 'schedules' THEN
    FOR item IN SELECT jsonb_array_elements(payload->'schedules') LOOP
      SELECT * INTO existing FROM public.schedules WHERE budget_id=target_budget AND flow_id=target_flow AND id=(item->>'id')::uuid FOR UPDATE;
      IF FOUND AND eb_private.fn_schedule_has_dependencies(target_budget,existing.id) THEN
        IF existing.amount<>(item->>'amount')::bigint AND NOT EXISTS(
          SELECT 1 FROM jsonb_array_elements(normalized#>'{scheduleAmounts,schedules}') AS reviewed(entry)
          WHERE reviewed.entry->>'scheduleId'=existing.id::text AND reviewed.entry->'amount'=item->'amount') THEN
          RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE='23503';END IF;
        IF eb_private.fn_schedule_definition(target_budget,existing.id)->'timing'<>item->'timing' AND NOT EXISTS(
          SELECT 1 FROM jsonb_array_elements(normalized#>'{scheduleTimings,schedules}') AS reviewed(entry)
          WHERE reviewed.entry->>'scheduleId'=existing.id::text AND reviewed.entry->'timing'=item->'timing') THEN
          RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE='23503';END IF;
      END IF;
    END LOOP;
  END IF;
  IF normalized ? 'scheduleAmounts' THEN
    PERFORM eb_private.fn_flow_schedule_amount(target_budget,target_flow,normalized->'scheduleAmounts');
  END IF;
  written_at := date_trunc('milliseconds',clock_timestamp());
  -- Archive inherited labels from the reviewed definition before root metadata changes.
  IF normalized ? 'scheduleRemovals' THEN
    reviewed_changes:=eb_private.fn_flow_schedule_remove(target_budget,target_flow,normalized->'scheduleRemovals',written_at);
  END IF;
  IF normalized ? 'scheduleTimings' THEN
    reviewed_changes:=reviewed_changes||eb_private.fn_flow_schedule_timing(target_budget,target_flow,normalized->'scheduleTimings',payload->'schedules',written_at);
  END IF;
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
        -- Dependency eligibility was checked against original rows before cleanup.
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
  IF normalized ? 'scheduleRemovals' OR normalized ? 'scheduleTimings' OR normalized ? 'scheduleAmounts' THEN
    reviewed_changes:=reviewed_changes||jsonb_build_array(
      jsonb_build_object('kind','flow','id',target_flow,'version',next_version,'operation','upsert'),
      jsonb_build_object('kind','budget','id',target_budget,'version',(SELECT version FROM public.budgets WHERE id=target_budget),'operation','upsert'));
    revision:=eb_private.fn_record_budget_entity_changes(target_budget,reviewed_changes,mutation_request_id);
  ELSE
  revision := eb_private.fn_record_budget_entity_change(target_budget,'flow',target_flow,next_version,'upsert',mutation_request_id);
  END IF;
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

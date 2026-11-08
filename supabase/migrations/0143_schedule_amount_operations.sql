-- Explicit reviewed amount edits preserve recorded financial values.

CREATE OR REPLACE FUNCTION eb_private.fn_flow_command_input(request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog
AS $function$
DECLARE command_name text; payload jsonb; normalized jsonb := request; key text; schedules jsonb := '[]'; item jsonb; ids uuid[] := '{}'; schedule_id uuid; order_entry jsonb; normalized_order jsonb := '[]'::jsonb; seen uuid[] := ARRAY[]::uuid[]; removal_review jsonb; removal_entry jsonb; removal_ids uuid[] := ARRAY[]::uuid[]; normalized_removals jsonb := '[]'::jsonb; timing_review jsonb; timing_entry jsonb; timing_ids uuid[] := '{}'; normalized_timings jsonb := '[]'::jsonb; proposed_timing jsonb; amount_review jsonb; amount_entry jsonb; amount_ids uuid[]:='{}'; normalized_amounts jsonb:='[]'::jsonb;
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
      IF NOT eb_private.fn_json_object_shape(request-ARRAY['scheduleRemovals','scheduleTimings','scheduleAmounts'], ARRAY['command','requestId','budgetId','flowId','expectedVersion','patch'])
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
  IF normalized ? 'scheduleRemovals' THEN
    removal_review:=normalized->'scheduleRemovals';
    IF NOT (payload ? 'schedules') OR eb_private.fn_json_object_shape(removal_review,ARRAY['expectedScopeRevision','schedules']) IS NOT TRUE
      OR eb_private.fn_json_integer_valid(removal_review->'expectedScopeRevision',0,9007199254740991) IS NOT TRUE
      OR jsonb_typeof(removal_review->'schedules') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    IF jsonb_array_length(removal_review->'schedules')=0 THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    FOR removal_entry IN SELECT jsonb_array_elements(removal_review->'schedules') LOOP
      IF eb_private.fn_json_object_shape(removal_entry,ARRAY['scheduleId','expectedVersion']) IS NOT TRUE
        OR eb_private.fn_json_uuid_valid(removal_entry->'scheduleId') IS NOT TRUE
        OR eb_private.fn_json_integer_valid(removal_entry->'expectedVersion',1,9007199254740991) IS NOT TRUE THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
      schedule_id:=(removal_entry->>'scheduleId')::uuid;
      IF schedule_id=ANY(removal_ids) OR schedule_id=ANY(ids) THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
      removal_ids:=array_append(removal_ids,schedule_id);
      normalized_removals:=normalized_removals||jsonb_build_array(jsonb_set(removal_entry,'{expectedVersion}',to_jsonb((removal_entry->>'expectedVersion')::numeric::bigint)));
    END LOOP;
    normalized:=jsonb_set(normalized,'{scheduleRemovals}',jsonb_build_object(
      'expectedScopeRevision',(removal_review->>'expectedScopeRevision')::numeric::bigint,'schedules',normalized_removals));
  END IF;
  IF normalized ? 'scheduleTimings' THEN
    timing_review:=normalized->'scheduleTimings';
    IF NOT (payload ? 'schedules') OR eb_private.fn_json_object_shape(timing_review,ARRAY['expectedScopeRevision','schedules']) IS NOT TRUE
      OR eb_private.fn_json_integer_valid(timing_review->'expectedScopeRevision',0,9007199254740991) IS NOT TRUE
      OR jsonb_typeof(timing_review->'schedules') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    IF jsonb_array_length(timing_review->'schedules')=0 OR (normalized ? 'scheduleRemovals'
      AND normalized#>'{scheduleRemovals,expectedScopeRevision}'<>timing_review->'expectedScopeRevision') THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    FOR timing_entry IN SELECT jsonb_array_elements(timing_review->'schedules') LOOP
      IF eb_private.fn_json_object_shape(timing_entry,ARRAY['scheduleId','expectedVersion','timing']) IS NOT TRUE
        OR eb_private.fn_json_uuid_valid(timing_entry->'scheduleId') IS NOT TRUE
        OR eb_private.fn_json_integer_valid(timing_entry->'expectedVersion',1,9007199254740991) IS NOT TRUE THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
      schedule_id:=(timing_entry->>'scheduleId')::uuid;
      IF schedule_id=ANY(timing_ids) OR NOT(schedule_id=ANY(ids)) OR schedule_id=ANY(removal_ids) THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
      timing_ids:=array_append(timing_ids,schedule_id);
      proposed_timing:=eb_private.fn_schedule_timing_input(timing_entry->'timing');
      IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(payload->'schedules') AS proposed(item)
        WHERE proposed.item->>'id'=schedule_id::text AND proposed.item->'timing'=proposed_timing) THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
      normalized_timings:=normalized_timings||jsonb_build_array(jsonb_build_object('scheduleId',schedule_id,
        'expectedVersion',(timing_entry->>'expectedVersion')::numeric::bigint,'timing',proposed_timing));
    END LOOP;
    normalized:=jsonb_set(normalized,'{scheduleTimings}',jsonb_build_object(
      'expectedScopeRevision',(timing_review->>'expectedScopeRevision')::numeric::bigint,'schedules',normalized_timings));
  END IF;
  IF normalized ? 'scheduleAmounts' THEN
    amount_review:=normalized->'scheduleAmounts';
    IF NOT(payload ? 'schedules') OR eb_private.fn_json_object_shape(amount_review,ARRAY['expectedScopeRevision','schedules']) IS NOT TRUE
      OR eb_private.fn_json_integer_valid(amount_review->'expectedScopeRevision',0,9007199254740991) IS NOT TRUE
      OR jsonb_typeof(amount_review->'schedules') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    IF jsonb_array_length(amount_review->'schedules')=0
      OR (normalized ? 'scheduleRemovals' AND normalized#>'{scheduleRemovals,expectedScopeRevision}'<>amount_review->'expectedScopeRevision')
      OR (normalized ? 'scheduleTimings' AND normalized#>'{scheduleTimings,expectedScopeRevision}'<>amount_review->'expectedScopeRevision') THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    FOR amount_entry IN SELECT jsonb_array_elements(amount_review->'schedules') LOOP
      IF eb_private.fn_json_object_shape(amount_entry,ARRAY['scheduleId','expectedVersion','amount']) IS NOT TRUE
        OR eb_private.fn_json_uuid_valid(amount_entry->'scheduleId') IS NOT TRUE
        OR eb_private.fn_json_integer_valid(amount_entry->'expectedVersion',1,9007199254740991) IS NOT TRUE
        OR eb_private.fn_json_integer_valid(amount_entry->'amount',0,9007199254740991) IS NOT TRUE THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
      schedule_id:=(amount_entry->>'scheduleId')::uuid;
      IF schedule_id=ANY(amount_ids) OR NOT(schedule_id=ANY(ids)) OR schedule_id=ANY(removal_ids)
        OR EXISTS(SELECT 1 FROM jsonb_array_elements(normalized#>'{scheduleTimings,schedules}') AS reviewed(entry)
          WHERE reviewed.entry->>'scheduleId'=schedule_id::text AND reviewed.entry->'expectedVersion'<>amount_entry->'expectedVersion')
        OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(payload->'schedules') AS proposed(item)
          WHERE proposed.item->>'id'=schedule_id::text AND proposed.item->'amount'=amount_entry->'amount') THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
      amount_ids:=array_append(amount_ids,schedule_id);
      normalized_amounts:=normalized_amounts||jsonb_build_array(jsonb_build_object('scheduleId',schedule_id,
        'expectedVersion',(amount_entry->>'expectedVersion')::numeric::bigint,'amount',(amount_entry->>'amount')::numeric::bigint));
    END LOOP;
    normalized:=jsonb_set(normalized,'{scheduleAmounts}',jsonb_build_object(
      'expectedScopeRevision',(amount_review->>'expectedScopeRevision')::numeric::bigint,'schedules',normalized_amounts));
  END IF;
  RETURN jsonb_set(normalized,CASE WHEN command_name='flow.create' THEN ARRAY['input'] ELSE ARRAY['patch'] END,payload);
END $function$;


-- Called only after current actor/root validation and dependency eligibility checks.
CREATE FUNCTION eb_private.fn_flow_schedule_amount(target_budget uuid,target_flow uuid,review jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog
AS $function$
DECLARE entry jsonb;target_schedule uuid;stored public.schedules%ROWTYPE;
BEGIN
  IF COALESCE((SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id=target_budget),0)
    <>(review->>'expectedScopeRevision')::bigint THEN RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
  FOR entry IN SELECT value FROM jsonb_array_elements(review->'schedules') ORDER BY value->>'scheduleId' LOOP
    target_schedule:=(entry->>'scheduleId')::uuid;
    SELECT * INTO stored FROM public.schedules WHERE budget_id=target_budget AND flow_id=target_flow AND id=target_schedule FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_SCHEDULE_NOT_FOUND' USING ERRCODE='23503';END IF;
    IF stored.version<>(entry->>'expectedVersion')::bigint THEN RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
    IF stored.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
    IF stored.amount=(entry->>'amount')::bigint THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    IF EXISTS(SELECT 1 FROM public.transactions t WHERE t.budget_id=target_budget AND t.schedule_id=target_schedule
      AND (t.live_schedule_id IS NULL OR t.flow_id IS DISTINCT FROM target_flow)
      AND NOT EXISTS(SELECT 1 FROM public.history h WHERE h.budget_id=t.budget_id AND h.schedule_id=t.schedule_id AND h.position=t.position)) THEN
      RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE='23503';END IF;
    -- Existing historical values and all closed keys survive a new planned amount.
    INSERT INTO public.schedule_positions(budget_id,schedule_id,position,state,history_id)
      SELECT h.budget_id,h.schedule_id,h.position,h.status,h.id FROM public.history h
      WHERE h.budget_id=target_budget AND h.schedule_id=target_schedule
        AND NOT EXISTS(SELECT 1 FROM public.schedule_positions p WHERE p.budget_id=h.budget_id AND p.schedule_id=h.schedule_id AND p.position=h.position);
  END LOOP;
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_flow_schedule_amount(uuid,uuid,jsonb) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_flow_schedule_amount(uuid,uuid,jsonb) FROM %I',role_name);
  END LOOP;
END $privileges$;

CREATE OR REPLACE FUNCTION eb_private.fn_flow_schedule_timing(target_budget uuid,target_flow uuid,review jsonb,definitions jsonb,written_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog
AS $function$
DECLARE entry jsonb;target_schedule uuid;stored public.schedules%ROWTYPE;definition jsonb;proposed jsonb;
  timing_change jsonb;unaffected_through bigint;change_ids uuid[];history_ids uuid[];transaction_ids uuid[];
  receipt_ids uuid[];posting_ids uuid[];target_set record;exhausted boolean;changes jsonb:='[]'::jsonb;affected_changes jsonb;
BEGIN
  IF COALESCE((SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id=target_budget),0)
    <>(review->>'expectedScopeRevision')::bigint THEN RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
  FOR entry IN SELECT value FROM jsonb_array_elements(review->'schedules') ORDER BY value->>'scheduleId' LOOP
    target_schedule:=(entry->>'scheduleId')::uuid;
    SELECT * INTO stored FROM public.schedules WHERE budget_id=target_budget AND flow_id=target_flow AND id=target_schedule FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_SCHEDULE_NOT_FOUND' USING ERRCODE='23503';END IF;
    IF stored.version<>(entry->>'expectedVersion')::bigint THEN RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
    IF stored.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
    definition:=eb_private.fn_schedule_definition(target_budget,target_schedule);
    SELECT value INTO proposed FROM jsonb_array_elements(definitions) WHERE value->>'id'=target_schedule::text;
    IF proposed->'timing' IS DISTINCT FROM entry->'timing' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    IF definition->'timing'=entry->'timing' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    -- The public writer checks amount and timing eligibility independently before cleanup.
    timing_change:=eb_private.fn_schedule_timing_change(definition->'timing',entry->'timing');
    unaffected_through:=CASE timing_change->>'kind' WHEN 'reset' THEN 0
      WHEN 'truncate' THEN (timing_change->>'lastKeptPosition')::bigint ELSE 9007199254740991 END;
    -- Legacy detached payments without an archive have no trustworthy old context.
    -- Keep their existing refusal rather than fabricating a historical snapshot.
    IF EXISTS(SELECT 1 FROM public.transactions t WHERE t.budget_id=target_budget AND t.schedule_id=target_schedule
      AND (t.live_schedule_id IS NULL OR t.flow_id IS DISTINCT FROM target_flow)
      AND NOT EXISTS(SELECT 1 FROM public.history h WHERE h.budget_id=t.budget_id AND h.schedule_id=t.schedule_id AND h.position=t.position)) THEN
      RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE='23503';END IF;
    SELECT ARRAY(SELECT id FROM public.occurrence_changes WHERE budget_id=target_budget AND schedule_id=target_schedule AND position>unaffected_through) INTO change_ids;
    SELECT ARRAY(SELECT id FROM public.history WHERE budget_id=target_budget AND schedule_id=target_schedule
      AND position>unaffected_through AND (live_schedule_id IS NOT NULL OR change_id=ANY(change_ids))) INTO history_ids;
    SELECT ARRAY(SELECT id FROM public.transactions WHERE budget_id=target_budget AND live_schedule_id=target_schedule AND position>unaffected_through) INTO transaction_ids;
    SELECT ARRAY(SELECT id FROM public.receipts WHERE budget_id=target_budget AND live_schedule_id=target_schedule AND position>unaffected_through) INTO receipt_ids;
    SELECT ARRAY(SELECT id FROM public.receipt_postings WHERE budget_id=target_budget AND live_schedule_id=target_schedule AND position>unaffected_through) INTO posting_ids;
    FOR target_set IN SELECT * FROM (VALUES
      ('occurrence_changes',change_ids),('history',history_ids),('transactions',transaction_ids),
      ('receipts',receipt_ids),('receipt_postings',posting_ids)
    ) sets(table_name,ids) LOOP
      EXECUTE format('SELECT id FROM public.%I WHERE budget_id=$1 AND id=ANY($2) ORDER BY id FOR UPDATE',target_set.table_name)
        USING target_budget,target_set.ids;
      EXECUTE format('SELECT EXISTS(SELECT 1 FROM public.%I WHERE budget_id=$1 AND id=ANY($2) AND version=9007199254740991)',target_set.table_name)
        INTO exhausted USING target_budget,target_set.ids;
      IF exhausted THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
    END LOOP;
    SELECT COALESCE(jsonb_agg(jsonb_build_object('kind',kind,'id',id,'version',version+1,'operation',operation) ORDER BY kind,id),'[]'::jsonb)
      INTO affected_changes FROM (
        SELECT 'occurrence-change' AS kind,id,version,'delete' AS operation FROM public.occurrence_changes WHERE budget_id=target_budget AND id=ANY(change_ids)
        UNION ALL SELECT 'history',id,version,'upsert' FROM public.history WHERE budget_id=target_budget AND id=ANY(history_ids)
        UNION ALL SELECT 'transaction',id,version,'upsert' FROM public.transactions WHERE budget_id=target_budget AND id=ANY(transaction_ids)
      ) affected;
    changes:=changes||affected_changes||eb_private.fn_archive_removed_payments(target_budget,transaction_ids,written_at);
    UPDATE public.history SET live_schedule_id=NULL,
      change_id=CASE WHEN change_id=ANY(change_ids) THEN NULL ELSE change_id END,
      version=version+1,updated_at=written_at WHERE budget_id=target_budget AND id=ANY(history_ids);
    UPDATE public.transactions SET live_schedule_id=NULL,version=version+1,updated_at=written_at
      WHERE budget_id=target_budget AND id=ANY(transaction_ids);
    UPDATE public.receipts SET live_schedule_id=NULL,version=version+1,updated_at=written_at
      WHERE budget_id=target_budget AND id=ANY(receipt_ids);
    UPDATE public.receipt_postings SET live_schedule_id=NULL,version=version+1,updated_at=written_at
      WHERE budget_id=target_budget AND id=ANY(posting_ids);
    DELETE FROM public.occurrence_changes WHERE budget_id=target_budget AND id=ANY(change_ids);
    -- Retain existing guards and close every historical key, even on safe extension.
    -- A previously detached occurrence never becomes actionable or gains undo again.
    INSERT INTO public.schedule_positions(budget_id,schedule_id,position,state,history_id)
      SELECT h.budget_id,h.schedule_id,h.position,h.status,h.id FROM public.history h
      WHERE h.budget_id=target_budget AND h.schedule_id=target_schedule
        AND NOT EXISTS(SELECT 1 FROM public.schedule_positions p WHERE p.budget_id=h.budget_id AND p.schedule_id=h.schedule_id AND p.position=h.position);
  END LOOP;
  RETURN changes;
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_flow_schedule_timing(uuid,uuid,jsonb,jsonb,timestamptz) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_flow_schedule_timing(uuid,uuid,jsonb,jsonb,timestamptz) FROM %I',role_name);
  END LOOP;
END $privileges$;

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
      jsonb_build_object('kind','budget','id',target_budget,'version',(SELECT version FROM public.budgets WHERE id=target_budget),'operation','invalidate'));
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

-- Reversal uses frozen history amounts; a reopened occurrence uses the current plan.
CREATE OR REPLACE FUNCTION public.fn_resolution_mutate(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid; normalized jsonb; command_name text; mutation_request_id uuid; target_budget uuid; target_flow uuid; target_schedule uuid; target_position bigint;
  fingerprint text; prior public.mutation_receipts%ROWTYPE; current_flow public.flows%ROWTYPE; current_schedule public.schedules%ROWTYPE; current_history public.history%ROWTYPE;
  context jsonb; timing_change jsonb; overrides jsonb; change_id uuid; definition jsonb; target_history uuid; expected_history uuid; transaction_ids uuid[]; magnitude numeric;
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
    timing_change:=eb_private.fn_schedule_timing_change(current_history.schedule_snapshot->'timing',definition->'timing');
    IF current_history.schedule_snapshot-ARRAY['timing','amount']<>definition-ARRAY['timing','amount']
      OR timing_change->>'kind'='reset'
      OR (timing_change->>'kind'='truncate' AND target_position>(timing_change->>'lastKeptPosition')::bigint)
      OR NOT EXISTS(SELECT 1 FROM public.schedule_positions WHERE budget_id=target_budget AND schedule_id=target_schedule AND position=target_position AND history_id=target_history AND state=current_history.status) THEN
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

-- Bounded authoritative timing classification and current writer review.
CREATE FUNCTION eb_private.fn_last_schedule_position(timing_input jsonb,cutoff date) RETURNS bigint
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog
AS $function$
DECLARE timing jsonb:=eb_private.fn_schedule_timing_input(timing_input);
  starting_position bigint:=(timing->>'startingPosition')::bigint;
  lower_position bigint:=0;
  upper_position bigint:=9007199254740991;candidate bigint;occurrence_date date;
BEGIN
  IF cutoff IS NULL OR cutoff NOT BETWEEN DATE '0001-01-01' AND DATE '9999-12-31' THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  -- Count from one before restoring the real offset, so overflow cannot be silently clamped.
  timing:=jsonb_set(timing,'{startingPosition}','1'::jsonb);
  WHILE lower_position<upper_position LOOP
    candidate:=(lower_position+upper_position+1)/2;
    BEGIN
      occurrence_date:=eb_private.fn_schedule_occurrence_date(timing,to_jsonb(candidate));
    EXCEPTION WHEN invalid_parameter_value THEN
      IF SQLERRM<>'EB_OCCURRENCE_NOT_FOUND' THEN RAISE;END IF;
      occurrence_date:=NULL;
    END;
    IF occurrence_date IS NOT NULL AND occurrence_date<=cutoff THEN lower_position:=candidate;
    ELSE upper_position:=candidate-1;END IF;
  END LOOP;
  lower_position:=lower_position+starting_position-1;
  IF lower_position>9007199254740991 THEN RAISE EXCEPTION 'EB_AMOUNT_OVERFLOW' USING ERRCODE='22003';END IF;
  RETURN lower_position;
END $function$;

CREATE FUNCTION eb_private.fn_schedule_timing_change(old_input jsonb,new_input jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog
AS $function$
DECLARE old_timing jsonb:=eb_private.fn_schedule_timing_input(old_input);
  new_timing jsonb:=eb_private.fn_schedule_timing_input(new_input);
  old_end date:=(old_timing->>'endDate')::date;new_end date:=(new_timing->>'endDate')::date;
BEGIN
  IF old_timing-'endDate'<>new_timing-'endDate' THEN RETURN '{"kind":"reset"}'::jsonb;END IF;
  IF old_end IS NOT DISTINCT FROM new_end OR new_end IS NULL OR (old_end IS NOT NULL AND new_end>old_end) THEN
    RETURN '{"kind":"unchanged"}'::jsonb;END IF;
  IF old_timing->>'kind'='one-time' THEN RETURN '{"kind":"reset"}'::jsonb;END IF;
  RETURN jsonb_build_object('kind','truncate','cutoff',eb_private.fn_date_only_text(new_end),
    'lastKeptPosition',eb_private.fn_last_schedule_position(old_timing,new_end));
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_last_schedule_position(jsonb,date),eb_private.fn_schedule_timing_change(jsonb,jsonb) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_last_schedule_position(jsonb,date),eb_private.fn_schedule_timing_change(jsonb,jsonb) FROM %I',role_name);
  END LOOP;
END $privileges$;

-- A review snapshot does not replace mutation authorization or conflict checks.
CREATE FUNCTION public.fn_schedule_timing_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE context jsonb; target_budget uuid; target_flow uuid; target_schedule uuid;
  flow_document jsonb; proposed_timing jsonb; timing_change jsonb; unaffected_through bigint;
BEGIN
  IF eb_private.fn_json_object_shape(request,ARRAY['budgetId','flowId','scheduleId','timing']) IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'flowId') IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'scheduleId') IS NOT TRUE THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  proposed_timing:=eb_private.fn_schedule_timing_input(request->'timing');
  context:=eb_private.fn_budget_contents_context(request-ARRAY['flowId','scheduleId','timing']);
  target_budget:=(context->>'budgetId')::uuid;target_flow:=(request->>'flowId')::uuid;
  target_schedule:=(request->>'scheduleId')::uuid;
  IF context->>'permission' NOT IN ('owner','edit') THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  flow_document:=eb_private.fn_flow_json(target_budget,target_flow);
  IF flow_document IS NULL OR NOT EXISTS(SELECT 1 FROM public.schedules
    WHERE budget_id=target_budget AND flow_id=target_flow AND id=target_schedule) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  timing_change:=eb_private.fn_schedule_timing_change(
    eb_private.fn_schedule_definition(target_budget,target_schedule)->'timing',proposed_timing);
  unaffected_through:=CASE timing_change->>'kind' WHEN 'reset' THEN 0
    WHEN 'truncate' THEN (timing_change->>'lastKeptPosition')::bigint ELSE 9007199254740991 END;
  RETURN context || jsonb_build_object('flow',flow_document,'scheduleId',target_schedule,
    'timing',proposed_timing,'change',timing_change,'affected',jsonb_build_object(
      'occurrenceChanges',(SELECT count(*) FROM public.occurrence_changes WHERE budget_id=target_budget AND schedule_id=target_schedule AND position>unaffected_through),
      'resolvedOccurrences',(SELECT count(*) FROM public.schedule_positions WHERE budget_id=target_budget AND schedule_id=target_schedule AND position>unaffected_through AND state='resolved'),
      'deletedOccurrences',(SELECT count(*) FROM public.schedule_positions WHERE budget_id=target_budget AND schedule_id=target_schedule AND position>unaffected_through AND state='deleted'),
      'history',(SELECT count(*) FROM public.history WHERE budget_id=target_budget AND schedule_id=target_schedule AND position>unaffected_through),
      'transactions',(SELECT count(*) FROM public.transactions WHERE budget_id=target_budget AND schedule_id=target_schedule AND position>unaffected_through),
      'linkedReceipts',(SELECT count(*) FROM public.receipts WHERE budget_id=target_budget AND schedule_id=target_schedule AND position>unaffected_through),
      'receiptPostings',(SELECT count(*) FROM public.receipt_postings WHERE budget_id=target_budget AND schedule_id=target_schedule AND position>unaffected_through)
    ));
END $function$;
REVOKE ALL ON FUNCTION public.fn_schedule_timing_read(jsonb) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.fn_schedule_timing_read(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.fn_schedule_timing_read(jsonb) TO authenticated;
  END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='eb_local_app') THEN
    GRANT EXECUTE ON FUNCTION public.fn_schedule_timing_read(jsonb) TO eb_local_app;
  END IF;
END $privileges$;

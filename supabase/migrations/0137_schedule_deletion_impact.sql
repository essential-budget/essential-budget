-- Current schedule dependencies are reviewed from one authorized stable snapshot.
CREATE FUNCTION public.fn_schedule_deletion_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE context jsonb; target_budget uuid; target_flow uuid; target_schedule uuid;
  flow_document jsonb; change_ids uuid[];
BEGIN
  IF eb_private.fn_json_object_shape(request,ARRAY['budgetId','flowId','scheduleId']) IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'flowId') IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'scheduleId') IS NOT TRUE THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  context:=eb_private.fn_budget_contents_context(request-ARRAY['flowId','scheduleId']);
  target_budget:=(context->>'budgetId')::uuid;target_flow:=(request->>'flowId')::uuid;
  target_schedule:=(request->>'scheduleId')::uuid;
  IF context->>'permission' NOT IN ('owner','edit') THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  flow_document:=eb_private.fn_flow_json(target_budget,target_flow);
  IF flow_document IS NULL OR NOT EXISTS(SELECT 1 FROM public.schedules
    WHERE budget_id=target_budget AND flow_id=target_flow AND id=target_schedule) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  SELECT ARRAY(SELECT id FROM public.occurrence_changes WHERE budget_id=target_budget
    AND flow_id=target_flow AND schedule_id=target_schedule) INTO change_ids;
  RETURN context || jsonb_build_object('flow',flow_document,'scheduleId',target_schedule,
    'affected',jsonb_build_object(
      'occurrenceChanges',cardinality(change_ids),
      'resolvedOccurrences',(SELECT count(*) FROM public.schedule_positions WHERE budget_id=target_budget AND schedule_id=target_schedule AND state='resolved'),
      'deletedOccurrences',(SELECT count(*) FROM public.schedule_positions WHERE budget_id=target_budget AND schedule_id=target_schedule AND state='deleted'),
      'history',(SELECT count(*) FROM public.history WHERE budget_id=target_budget AND schedule_id=target_schedule),
      'transactions',(SELECT count(*) FROM public.transactions WHERE budget_id=target_budget AND schedule_id=target_schedule),
      'linkedReceipts',(SELECT count(*) FROM public.receipts WHERE budget_id=target_budget AND schedule_id=target_schedule),
      'receiptPostings',(SELECT count(*) FROM public.receipt_postings WHERE budget_id=target_budget AND schedule_id=target_schedule)
    ));
END $function$;
REVOKE ALL ON FUNCTION public.fn_schedule_deletion_read(jsonb) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.fn_schedule_deletion_read(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.fn_schedule_deletion_read(jsonb) TO authenticated;
  END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='eb_local_app') THEN
    GRANT EXECUTE ON FUNCTION public.fn_schedule_deletion_read(jsonb) TO eb_local_app;
  END IF;
END $privileges$;

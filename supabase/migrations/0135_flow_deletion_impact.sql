-- A stable authorized snapshot supplies the complete destructive-action review.
CREATE FUNCTION public.fn_flow_deletion_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE context jsonb; target_budget uuid; target_flow uuid; flow_document jsonb;
  schedule_ids uuid[]; change_ids uuid[];
BEGIN
  IF eb_private.fn_json_object_shape(request,ARRAY['budgetId','flowId']) IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'flowId') IS NOT TRUE THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  context:=eb_private.fn_budget_contents_context(request-'flowId');
  target_budget:=(context->>'budgetId')::uuid;target_flow:=(request->>'flowId')::uuid;
  IF context->>'permission' NOT IN ('owner','edit') THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  flow_document:=eb_private.fn_flow_json(target_budget,target_flow);
  IF flow_document IS NULL THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  SELECT ARRAY(SELECT id FROM public.schedules WHERE budget_id=target_budget AND flow_id=target_flow) INTO schedule_ids;
  SELECT ARRAY(SELECT id FROM public.occurrence_changes WHERE budget_id=target_budget AND flow_id=target_flow) INTO change_ids;
  RETURN context || jsonb_build_object(
    'flow',flow_document,
    'affected',jsonb_build_object(
      'schedules',cardinality(schedule_ids),
      'occurrenceChanges',cardinality(change_ids),
      'resolvedOccurrences',(SELECT count(*) FROM public.schedule_positions WHERE budget_id=target_budget AND schedule_id=ANY(schedule_ids) AND state='resolved'),
      'deletedOccurrences',(SELECT count(*) FROM public.schedule_positions WHERE budget_id=target_budget AND schedule_id=ANY(schedule_ids) AND state='deleted'),
      'history',(SELECT count(*) FROM public.history WHERE budget_id=target_budget AND (flow_id=target_flow
        OR live_schedule_id=ANY(schedule_ids) OR change_id=ANY(change_ids)
        OR id IN (SELECT history_id FROM public.schedule_positions WHERE budget_id=target_budget AND schedule_id=ANY(schedule_ids)))),
      'transactions',(SELECT count(*) FROM public.transactions WHERE budget_id=target_budget AND (flow_id=target_flow OR live_schedule_id=ANY(schedule_ids))),
      'linkedReceipts',(SELECT count(*) FROM public.receipts WHERE budget_id=target_budget AND live_schedule_id=ANY(schedule_ids)),
      'receiptPostings',(SELECT count(*) FROM public.receipt_postings WHERE budget_id=target_budget AND (flow_id=target_flow OR live_schedule_id=ANY(schedule_ids))),
      'mappedProducts',(SELECT count(*) FROM public.product_mappings WHERE budget_id=target_budget AND flow_id=target_flow),
      'receiptSyncRules',(SELECT count(*) FROM public.receipt_sync_rules WHERE budget_id=target_budget AND flow_id=target_flow)
    ),
    'changedAttributes',(SELECT jsonb_object_agg(attribute.name,(SELECT count(*) FROM public.occurrence_changes c
      WHERE c.budget_id=target_budget AND c.flow_id=target_flow AND c.patch ? attribute.name))
      FROM unnest(ARRAY['name','description','accountId','categoryId','transferToAccountId','amount','sortOrder','status','payOnDate','paidDate']) attribute(name)),
    'replacements',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',f.id,'budgetId',f.budget_id,
      'name',f.name,'categoryId',f.category_id,'version',f.version) ORDER BY f.sort_order,f.id)
      FROM public.flows f WHERE f.budget_id=target_budget AND f.id<>target_flow),'[]'::jsonb)
  );
END $function$;
REVOKE ALL ON FUNCTION public.fn_flow_deletion_read(jsonb) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.fn_flow_deletion_read(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.fn_flow_deletion_read(jsonb) TO authenticated;
  END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='eb_local_app') THEN
    GRANT EXECUTE ON FUNCTION public.fn_flow_deletion_read(jsonb) TO eb_local_app;
  END IF;
END $privileges$;

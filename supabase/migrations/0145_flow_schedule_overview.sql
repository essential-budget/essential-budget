-- Informational customization counts are available to current budget readers.
CREATE FUNCTION public.fn_flow_schedule_overview_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE context jsonb;target_budget uuid;target_flow uuid;flow_document jsonb;counts jsonb;
BEGIN
  IF eb_private.fn_json_object_shape(request,ARRAY['budgetId','flowId']) IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'flowId') IS NOT TRUE THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  context:=eb_private.fn_budget_contents_context(request-'flowId');
  target_budget:=(context->>'budgetId')::uuid;target_flow:=(request->>'flowId')::uuid;
  flow_document:=eb_private.fn_flow_json(target_budget,target_flow);
  IF flow_document IS NULL THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('scheduleId',s.id,'count',
    (SELECT count(*) FROM public.occurrence_changes c
      WHERE c.budget_id=target_budget AND c.flow_id=target_flow AND c.schedule_id=s.id)) ORDER BY s.id),'[]'::jsonb)
    INTO counts FROM public.schedules s WHERE s.budget_id=target_budget AND s.flow_id=target_flow;
  RETURN context||jsonb_build_object('flow',flow_document,'customizationCounts',counts);
END $function$;
REVOKE ALL ON FUNCTION public.fn_flow_schedule_overview_read(jsonb) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.fn_flow_schedule_overview_read(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.fn_flow_schedule_overview_read(jsonb) TO authenticated;
  END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='eb_local_app') THEN
    GRANT EXECUTE ON FUNCTION public.fn_flow_schedule_overview_read(jsonb) TO eb_local_app;
  END IF;
END $privileges$;

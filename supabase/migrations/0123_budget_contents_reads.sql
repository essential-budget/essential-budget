-- Current budget authority, revision and entity collections share the caller's snapshot.
CREATE FUNCTION eb_private.fn_budget_contents_context(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog
AS $function$
DECLARE actor uuid; target uuid; permission text;
BEGIN
  IF eb_private.fn_json_object_shape(request,ARRAY['budgetId']) IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'budgetId') IS NOT TRUE THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  target:=(request->>'budgetId')::uuid;
  actor:=eb_private.fn_current_actor();
  IF actor IS NULL THEN RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE='42501';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor) THEN
    RAISE EXCEPTION 'EB_MEMBERSHIP_REQUIRED' USING ERRCODE='42501';END IF;
  SELECT a.role INTO permission FROM public.budget_access a JOIN public.budgets b ON b.id=a.budget_id
    WHERE a.budget_id=target AND a.user_id=actor;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  RETURN jsonb_build_object('budgetId',target,'permission',permission,
    'scopeRevision',COALESCE((SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id=target),0));
END $function$;

CREATE FUNCTION public.fn_accounts_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE context jsonb; target uuid;
BEGIN
  context:=eb_private.fn_budget_contents_context(request);
  target:=(context->>'budgetId')::uuid;
  RETURN context || jsonb_build_object('items',COALESCE((
    SELECT jsonb_agg(eb_private.fn_account_json(target,e.id) ORDER BY e.sort_order,e.id)
    FROM public.accounts e WHERE e.budget_id=target
  ),'[]'::jsonb));
END $function$;

CREATE FUNCTION public.fn_categories_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE context jsonb; target uuid;
BEGIN
  context:=eb_private.fn_budget_contents_context(request);
  target:=(context->>'budgetId')::uuid;
  RETURN context || jsonb_build_object('items',COALESCE((
    SELECT jsonb_agg(eb_private.fn_category_json(target,e.id) ORDER BY e.sort_order,e.id)
    FROM public.categories e WHERE e.budget_id=target
  ),'[]'::jsonb));
END $function$;

CREATE FUNCTION public.fn_flows_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE context jsonb; target uuid;
BEGIN
  context:=eb_private.fn_budget_contents_context(request);
  target:=(context->>'budgetId')::uuid;
  RETURN context || jsonb_build_object('items',COALESCE((
    SELECT jsonb_agg(eb_private.fn_flow_json(target,e.id) ORDER BY e.sort_order,e.id)
    FROM public.flows e WHERE e.budget_id=target
  ),'[]'::jsonb));
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_budget_contents_context(jsonb),public.fn_accounts_read(jsonb),public.fn_categories_read(jsonb),public.fn_flows_read(jsonb) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_budget_contents_context(jsonb),public.fn_accounts_read(jsonb),public.fn_categories_read(jsonb),public.fn_flows_read(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.fn_accounts_read(jsonb),public.fn_categories_read(jsonb),public.fn_flows_read(jsonb) TO authenticated;
  END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='eb_local_app') THEN
    GRANT EXECUTE ON FUNCTION public.fn_accounts_read(jsonb),public.fn_categories_read(jsonb),public.fn_flows_read(jsonb) TO eb_local_app;
  END IF;
END $privileges$;

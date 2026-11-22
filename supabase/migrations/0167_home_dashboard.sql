-- One authorized snapshot supplies recent budget items and the caller's private assets.
CREATE FUNCTION public.fn_home_dashboard_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid; recent_limit integer; result jsonb;
  -- Match the core string-trim contract while returning nonblank labels verbatim.
  blank_chars constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
BEGIN
  actor:=eb_private.fn_current_actor();
  IF actor IS NULL THEN RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE='42501';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor) THEN
    RAISE EXCEPTION 'EB_MEMBERSHIP_REQUIRED' USING ERRCODE='42501';END IF;
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['recentLimit'])
    OR NOT eb_private.fn_json_integer_valid(request->'recentLimit',1,50) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  recent_limit:=(request->>'recentLimit')::numeric::integer;
  WITH permitted AS MATERIALIZED (
    SELECT b.id,b.name FROM public.budget_access a JOIN public.budgets b ON b.id=a.budget_id WHERE a.user_id=actor
  ), recent_receipts AS (
    SELECT r.id,r.budget_id,b.name AS budget_name,
      CASE WHEN btrim(COALESCE(r.merchant_raw,''),blank_chars)<>'' THEN r.merchant_raw
        WHEN btrim(COALESCE(r.merchant_normalized,''),blank_chars)<>'' THEN r.merchant_normalized ELSE NULL END AS label,
      r.updated_at
    FROM public.receipts r JOIN permitted b ON b.id=r.budget_id
    WHERE r.parse_status<>'held' ORDER BY r.updated_at DESC,r.id DESC LIMIT recent_limit
  ), recent_lists AS (
    SELECT r.id,r.budget_id,b.name AS budget_name,r.name AS label,r.updated_at
    FROM public.shopping_lists r JOIN permitted b ON b.id=r.budget_id
    WHERE NOT r.archived ORDER BY r.updated_at DESC,r.id DESC LIMIT recent_limit
  ), recent_recipes AS (
    SELECT r.id,r.budget_id,b.name AS budget_name,r.title AS label,r.updated_at
    FROM public.recipes r JOIN permitted b ON b.id=r.budget_id
    WHERE NOT r.archived ORDER BY r.updated_at DESC,r.id DESC LIMIT recent_limit
  ) SELECT jsonb_build_object(
    'recentReceipts',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',id,'budgetId',budget_id,'budgetName',budget_name,'label',label) ORDER BY updated_at DESC,id DESC) FROM recent_receipts),'[]'::jsonb),
    'recentShoppingLists',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',id,'budgetId',budget_id,'budgetName',budget_name,'label',label) ORDER BY updated_at DESC,id DESC) FROM recent_lists),'[]'::jsonb),
    'recentRecipes',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',id,'budgetId',budget_id,'budgetName',budget_name,'label',label) ORDER BY updated_at DESC,id DESC) FROM recent_recipes),'[]'::jsonb),
    'themes',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY updated_at DESC,id DESC) FROM public.user_themes WHERE owner_user_id=actor),'[]'::jsonb),
    'iconSets',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY updated_at DESC,id DESC) FROM public.icon_sets WHERE owner_user_id=actor),'[]'::jsonb)
  ) INTO result;
  RETURN result;
END $function$;

REVOKE ALL ON FUNCTION public.fn_home_dashboard_read(jsonb) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.fn_home_dashboard_read(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.fn_home_dashboard_read(jsonb) TO authenticated;
  END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='eb_local_app') THEN
    GRANT EXECUTE ON FUNCTION public.fn_home_dashboard_read(jsonb) TO eb_local_app;
  END IF;
END $privileges$;

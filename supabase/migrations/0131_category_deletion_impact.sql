-- Current reference counts share one authorized statement snapshot.
CREATE FUNCTION public.fn_category_deletion_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE context jsonb; target_budget uuid; target_category uuid; category_row public.categories%ROWTYPE;
BEGIN
  IF eb_private.fn_json_object_shape(request,ARRAY['budgetId','categoryId']) IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'categoryId') IS NOT TRUE THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  context:=eb_private.fn_budget_contents_context(request-'categoryId');
  target_budget:=(context->>'budgetId')::uuid;target_category:=(request->>'categoryId')::uuid;
  IF context->>'permission' NOT IN ('owner','edit') THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  SELECT * INTO category_row FROM public.categories WHERE budget_id=target_budget AND id=target_category;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  RETURN context || jsonb_build_object(
    'category',eb_private.fn_category_json(target_budget,target_category),
    'affected',jsonb_build_object(
      'subcategories',(SELECT count(*) FROM public.categories WHERE budget_id=target_budget AND parent_id=target_category),
      'flows',(SELECT count(*) FROM public.flows WHERE budget_id=target_budget AND category_id=target_category),
      'occurrenceChanges',(SELECT count(*) FROM public.occurrence_changes WHERE budget_id=target_budget AND patch->>'categoryId'=target_category::text),
      'history',(SELECT count(*) FROM public.history WHERE budget_id=target_budget AND category_id=target_category)
    ),
    'replacements',COALESCE((SELECT jsonb_agg(eb_private.fn_category_json(target_budget,c.id) ORDER BY c.sort_order,c.id)
      FROM public.categories c WHERE c.budget_id=target_budget AND c.id<>target_category
        AND c.parent_id IS DISTINCT FROM target_category AND c.type=category_row.type),'[]'::jsonb)
  );
END $function$;
REVOKE ALL ON FUNCTION public.fn_category_deletion_read(jsonb) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.fn_category_deletion_read(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.fn_category_deletion_read(jsonb) TO authenticated;
  END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='eb_local_app') THEN
    GRANT EXECUTE ON FUNCTION public.fn_category_deletion_read(jsonb) TO eb_local_app;
  END IF;
END $privileges$;

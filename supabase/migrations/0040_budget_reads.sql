-- Read the acting person's complete budget collection without re-running bootstrap.
-- The personal revision and rows share this statement's snapshot. Budget mutation
-- receipts carry budget-scope revisions and must not replace this collection revision.
CREATE FUNCTION public.fn_budgets_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid;
BEGIN
  IF request IS NULL OR jsonb_typeof(request) IS DISTINCT FROM 'object' OR request <> '{}'::jsonb THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023';
  END IF;
  actor := eb_private.fn_current_actor();
  IF actor IS NULL THEN RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.instance_members WHERE user_id = actor) THEN
    RAISE EXCEPTION 'EB_MEMBERSHIP_REQUIRED' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'scopeRevision', COALESCE((SELECT revision FROM public.scope_revisions WHERE kind = 'personal' AND id = actor), 0),
    'budgets', COALESCE((
      SELECT jsonb_agg(eb_private.fn_budget_json(b.id, actor) ORDER BY COALESCE(o.sort_order, 0), b.id)
      FROM public.budget_access a JOIN public.budgets b ON b.id = a.budget_id
      LEFT JOIN public.user_budget_sort o ON o.budget_id = b.id AND o.user_id = actor
      WHERE a.user_id = actor
    ), '[]'::jsonb)
  );
END $function$;
REVOKE ALL ON FUNCTION public.fn_budgets_read(jsonb) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role', 'eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.fn_budgets_read(jsonb) FROM %I', role_name);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.fn_budgets_read(jsonb) TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'eb_local_app') THEN
    GRANT EXECUTE ON FUNCTION public.fn_budgets_read(jsonb) TO eb_local_app;
  END IF;
END $privileges$;

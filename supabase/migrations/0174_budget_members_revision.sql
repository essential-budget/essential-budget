-- Current membership and the existing budget revision share one authorized snapshot.
CREATE OR REPLACE FUNCTION public.fn_budget_members_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE actor uuid; target_budget uuid; authority record; result jsonb;
BEGIN
  actor:=eb_private.fn_current_actor();
  IF actor IS NULL THEN RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE='42501';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor) THEN
    RAISE EXCEPTION 'EB_MEMBERSHIP_REQUIRED' USING ERRCODE='42501';END IF;
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['budgetId'])
    OR NOT eb_private.fn_json_uuid_valid(request->'budgetId') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  target_budget:=(request->>'budgetId')::uuid;
  SELECT a.role,b.version,b.share_details_visible_to_all INTO authority
    FROM public.budgets b JOIN public.budget_access a ON a.budget_id=b.id
    WHERE b.id=target_budget AND a.user_id=actor;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  IF authority.role<>'owner' AND NOT authority.share_details_visible_to_all THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  SELECT jsonb_build_object(
    'budgetId',target_budget,'actorId',actor,'budgetVersion',authority.version,
    'scopeRevision',COALESCE((SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id=target_budget),0),
    'shareDetailsVisibleToAll',authority.share_details_visible_to_all,
    'members',jsonb_agg(jsonb_build_object(
      'userId',a.user_id,'email',u.email,'role',a.role,'version',a.version,
      'createdAt',to_char(a.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'active',eb_private.fn_identity_active(a.user_id)
        AND EXISTS(SELECT 1 FROM public.instance_members m WHERE m.user_id=a.user_id)
    ) ORDER BY lower(u.email) COLLATE "C" NULLS LAST,a.user_id)
  ) INTO result
    FROM public.budget_access a JOIN public.users u ON u.id=a.user_id
    WHERE a.budget_id=target_budget;
  RETURN result;
END $function$;

REVOKE ALL ON FUNCTION public.fn_budget_members_read(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_budget_members_read(jsonb) TO authenticated;

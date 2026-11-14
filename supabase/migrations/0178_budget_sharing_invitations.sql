-- Pending sharing details use the same saved visibility policy as accepted members.
CREATE FUNCTION public.fn_budget_sharing_invitations_read(request jsonb) RETURNS jsonb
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
    'permission',authority.role,'shareDetailsVisibleToAll',authority.share_details_visible_to_all,
    'scopeRevision',COALESCE((SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id=target_budget),0),
    'invitations',COALESCE(jsonb_agg(jsonb_build_object(
      'id',i.id,'recipientId',i.recipient_id,'recipientEmail',COALESCE(recipient.email,i.recipient_email),
      'inviterId',i.created_by,'inviterEmail',inviter.email,'role',i.budget_role,
      'createdAt',to_char(i.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'expiresAt',to_char(i.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'version',i.version
    ) ORDER BY CASE i.budget_role WHEN 'owner' THEN 0 WHEN 'edit' THEN 1 ELSE 2 END,i.created_at,i.id),'[]'::jsonb)
  ) INTO result
    FROM public.invitations i JOIN public.users inviter ON inviter.id=i.created_by
    LEFT JOIN public.users recipient ON recipient.id=i.recipient_id
    WHERE i.budget_id=target_budget AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.declined_at IS NULL;
  RETURN result;
END $function$;

REVOKE ALL ON FUNCTION public.fn_budget_sharing_invitations_read(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_budget_sharing_invitations_read(jsonb) TO authenticated;

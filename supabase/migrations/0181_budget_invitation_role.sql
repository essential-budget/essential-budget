-- Pending role intent never changes accepted grants or their ownership protections.
CREATE FUNCTION public.fn_budget_invitation_role_set(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid; target_budget uuid; target_invitation uuid; mutation_request_id uuid;
  normalized jsonb; fingerprint text; prior public.mutation_receipts%ROWTYPE;
  current_budget public.budgets%ROWTYPE; invitation public.invitations%ROWTYPE;
  next_version bigint; revision bigint; written_at timestamptz; result jsonb;
BEGIN
  actor:=eb_private.fn_require_mutation_actor();
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['command','requestId','budgetId','invitationId','expectedVersion','role'])
    OR request->>'command' IS DISTINCT FROM 'budget-invitation.role.set'
    OR NOT eb_private.fn_json_uuid_valid(request->'requestId')
    OR NOT eb_private.fn_json_uuid_valid(request->'budgetId')
    OR NOT eb_private.fn_json_uuid_valid(request->'invitationId')
    OR NOT eb_private.fn_json_integer_valid(request->'expectedVersion',1,9007199254740991)
    OR jsonb_typeof(request->'role') IS DISTINCT FROM 'string' OR request->>'role' NOT IN ('view','edit','owner') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  normalized:=jsonb_set(request,'{expectedVersion}',to_jsonb((request->>'expectedVersion')::numeric::bigint));
  target_budget:=(normalized->>'budgetId')::uuid;
  target_invitation:=(normalized->>'invitationId')::uuid;
  mutation_request_id:=(normalized->>'requestId')::uuid;
  IF NOT EXISTS(SELECT 1 FROM public.budget_access WHERE budget_id=target_budget AND user_id=actor AND role='owner') THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  fingerprint:=encode(sha256(convert_to(normalized::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.mutation_receipts WHERE actor_id=actor AND request_id=mutation_request_id;
  IF FOUND THEN
    IF prior.command<>'budget-invitation.role.set' OR prior.input_sha256<>fingerprint THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
    RETURN prior.result;
  END IF;
  SELECT * INTO current_budget FROM public.budgets WHERE id=target_budget FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  SELECT * INTO invitation FROM public.invitations WHERE id=target_invitation AND budget_id=target_budget FOR UPDATE;
  IF NOT FOUND OR invitation.accepted_at IS NOT NULL OR invitation.declined_at IS NOT NULL OR invitation.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  IF invitation.version<>(normalized->>'expectedVersion')::bigint THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
  IF invitation.version=9007199254740991 THEN
    RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
  next_version:=invitation.version+1;
  written_at:=date_trunc('milliseconds',clock_timestamp());
  UPDATE public.invitations SET budget_role=normalized->>'role',version=next_version WHERE id=target_invitation;
  -- Invite classification records pending intent, not accepted access changes.
  INSERT INTO public.access_audit(budget_id,actor_id,subject_id,action,previous_role,next_role,created_at)
    VALUES(target_budget,actor,invitation.recipient_id,'invite',invitation.budget_role,normalized->>'role',written_at);
  IF EXISTS(SELECT 1 FROM public.notifications WHERE invitation_id=target_invitation
    AND recipient_id=invitation.recipient_id AND budget_id=target_budget AND kind='budget-invite'
    AND actioned_at IS NULL AND version=9007199254740991) THEN
    RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
  -- Refresh existing actionable notice metadata without claiming accepted access or
  -- creating another notice/delivery. Preserve original inviter attribution.
  UPDATE public.notifications SET parameters=jsonb_build_object('version',1,'budgetName',current_budget.name,
      'permission',normalized->>'role','actor',jsonb_build_object('kind','historical-user','id',invitation.created_by,
      'label',(SELECT COALESCE(email,id::text) FROM public.users WHERE id=invitation.created_by))),
    updated_at=written_at,version=version+1
    WHERE invitation_id=target_invitation AND recipient_id=invitation.recipient_id
      AND budget_id=target_budget AND kind='budget-invite' AND actioned_at IS NULL;
  -- Neither changing-owner nor original-issuer blocking is observable by the caller.
  -- A worker must still fetch current contents and recheck authority before delivery.
  IF eb_private.fn_invitation_is_blocked(invitation.recipient_id,actor)
    OR eb_private.fn_invitation_is_blocked(invitation.recipient_id,invitation.created_by) THEN
    UPDATE public.notification_deliveries d SET state='skipped',error_code='invitation_blocked',updated_at=written_at
      FROM public.notifications n WHERE d.notification_id=n.id AND d.recipient_id=n.recipient_id
        AND n.invitation_id=target_invitation AND n.recipient_id=invitation.recipient_id
        AND n.budget_id=target_budget AND n.kind='budget-invite' AND d.state='pending';
  END IF;
  -- Personal invalidation reaches the invitee even without any accepted budget grant.
  revision:=eb_private.fn_record_budget_change(target_budget,current_budget.version,'upsert',mutation_request_id,
    ARRAY[coalesce(invitation.recipient_id,actor)]);
  result:=jsonb_build_object('command','budget-invitation.role.set','requestId',mutation_request_id,
    'budgetId',target_budget,'invitationId',target_invitation,'actorId',actor,
    'role',normalized->>'role','invitationVersion',next_version,'changedAt',to_char(written_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'scopeRevision',revision);
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,mutation_request_id,'budget',target_budget,'budget-invitation.role.set',fingerprint,result,revision,written_at);
  RETURN result;
END $function$;

REVOKE ALL ON FUNCTION public.fn_budget_invitation_role_set(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_budget_invitation_role_set(jsonb) TO authenticated;

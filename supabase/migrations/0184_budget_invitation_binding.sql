-- Resolve only explicit unbound named intent; joining the instance is separate.
CREATE FUNCTION public.fn_budget_invitation_bind(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE actor uuid; target_budget uuid; target_invitation uuid; mutation_request_id uuid;
  normalized jsonb; fingerprint text; prior public.mutation_receipts%ROWTYPE;
  current_budget public.budgets%ROWTYPE; invitation public.invitations%ROWTYPE;
  target_user uuid; matched_users bigint; next_version bigint; revision bigint;
  written_at timestamptz; notice_id uuid; result jsonb;
BEGIN
  actor:=eb_private.fn_require_mutation_actor();
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['command','requestId','budgetId','invitationId','expectedVersion'])
    OR request->>'command' IS DISTINCT FROM 'budget-invitation.bind'
    OR NOT eb_private.fn_json_uuid_valid(request->'requestId')
    OR NOT eb_private.fn_json_uuid_valid(request->'budgetId')
    OR NOT eb_private.fn_json_uuid_valid(request->'invitationId')
    OR NOT eb_private.fn_json_integer_valid(request->'expectedVersion',1,9007199254740991) THEN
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
    IF prior.command<>'budget-invitation.bind' OR prior.input_sha256<>fingerprint THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
    RETURN prior.result;
  END IF;
  SELECT * INTO current_budget FROM public.budgets WHERE id=target_budget FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  SELECT * INTO invitation FROM public.invitations WHERE id=target_invitation AND budget_id=target_budget FOR UPDATE;
  IF NOT FOUND OR invitation.invitation_kind<>'named' OR invitation.recipient_id IS NOT NULL
    OR invitation.accepted_at IS NOT NULL OR invitation.declined_at IS NOT NULL OR invitation.revoked_at IS NOT NULL
    OR invitation.expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  IF invitation.version<>(normalized->>'expectedVersion')::bigint THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
  IF invitation.version=9007199254740991 THEN
    RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
  -- The mutation actor holds the identity lock before any budget or recipient rows.
  SELECT count(*),(array_agg(id))[1] INTO matched_users,target_user
    FROM (SELECT id FROM public.users WHERE lower(email)=invitation.recipient_email LIMIT 2) matches;
  IF matched_users<>1 OR target_user=actor THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  IF EXISTS(SELECT 1 FROM public.budget_access WHERE budget_id=target_budget AND user_id=target_user) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  IF EXISTS(SELECT 1 FROM public.invitations WHERE budget_id=target_budget
    AND invitation_kind='named' AND recipient_id=target_user
    AND accepted_at IS NULL AND declined_at IS NULL AND revoked_at IS NULL) THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
  next_version:=invitation.version+1;
  written_at:=date_trunc('milliseconds',clock_timestamp());
  UPDATE public.invitations SET recipient_id=target_user,version=next_version WHERE id=target_invitation;
  INSERT INTO public.access_audit(budget_id,actor_id,subject_id,action,previous_role,next_role,created_at)
    VALUES(target_budget,actor,target_user,'invite',invitation.budget_role,invitation.budget_role,written_at);
  -- The owner sees the same binding receipt whether either owner is privately blocked.
  IF NOT eb_private.fn_invitation_is_blocked(target_user,actor)
    AND NOT eb_private.fn_invitation_is_blocked(target_user,invitation.created_by)
    AND NOT EXISTS(SELECT 1 FROM public.notifications WHERE recipient_id=target_user AND kind='budget-invite'
      AND budget_id=target_budget AND invitation_id=target_invitation AND actioned_at IS NULL)
    AND NOT EXISTS(SELECT 1 FROM public.notification_dedup WHERE recipient_id=target_user
      AND kind='budget-invite' AND key='budget-invite:'||target_invitation::text) THEN
    INSERT INTO public.notifications(recipient_id,kind,budget_id,invitation_id,parameters,created_at,updated_at)
      VALUES(target_user,'budget-invite',target_budget,target_invitation,
        jsonb_build_object('version',1,'budgetName',current_budget.name,'permission',invitation.budget_role,
          'actor',jsonb_build_object('kind','historical-user','id',invitation.created_by,
            'label',(SELECT COALESCE(email,id::text) FROM public.users WHERE id=invitation.created_by))),written_at,written_at)
      RETURNING id INTO notice_id;
    INSERT INTO public.notification_dedup(recipient_id,kind,key,notification_id,last_notified_at)
      VALUES(target_user,'budget-invite','budget-invite:'||target_invitation::text,notice_id,written_at);
  END IF;
  revision:=eb_private.fn_record_budget_change(target_budget,current_budget.version,'upsert',mutation_request_id,ARRAY[target_user]);
  result:=jsonb_build_object('command','budget-invitation.bind','requestId',mutation_request_id,
    'budgetId',target_budget,'invitationId',target_invitation,'actorId',actor,'recipientId',target_user,
    'invitationVersion',next_version,'boundAt',to_char(written_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'scopeRevision',revision);
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,mutation_request_id,'budget',target_budget,'budget-invitation.bind',fingerprint,result,revision,written_at);
  RETURN result;
END $function$;

REVOKE ALL ON FUNCTION public.fn_budget_invitation_bind(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_budget_invitation_bind(jsonb) TO authenticated;

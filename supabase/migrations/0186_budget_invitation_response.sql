-- Callers hold the identity lock; only a new block suppresses pending delivery.
CREATE FUNCTION eb_private.fn_add_invitation_block(actor uuid,target uuid,reason text,written_at timestamptz) RETURNS boolean
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $function$
BEGIN
  PERFORM 1 FROM public.invitation_blocks WHERE owner_user_id=actor AND blocked_user_id=target FOR UPDATE;
  IF FOUND THEN RETURN false;END IF;
  IF NOT EXISTS(SELECT 1 FROM public.users WHERE id=target) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  INSERT INTO public.invitation_blocks(owner_user_id,blocked_user_id,reason,created_at)
    VALUES(actor,target,reason,written_at);
  UPDATE public.notification_deliveries d SET state='skipped',error_code='invitation_blocked',updated_at=written_at
    FROM public.notifications n JOIN public.invitations i ON i.id=n.invitation_id
    WHERE d.notification_id=n.id AND d.recipient_id=actor AND n.recipient_id=actor
      AND n.kind='budget-invite' AND n.budget_id=i.budget_id AND i.recipient_id=actor
      AND i.created_by=target AND d.state='pending';
  RETURN true;
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_add_invitation_block(uuid,uuid,text,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.fn_invitation_block_mutate(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid; target uuid; mutation_request_id uuid; normalized jsonb; fingerprint text;
  prior public.mutation_receipts%ROWTYPE; current_block public.invitation_blocks%ROWTYPE;
  added boolean:=false; revision bigint; next_version bigint; restored_count bigint:=0; result jsonb;
  written_at timestamptz;
BEGIN
  actor:=eb_private.fn_require_mutation_actor();
  IF jsonb_typeof(request) IS DISTINCT FROM 'object'
    OR NOT eb_private.fn_json_uuid_valid(request->'requestId')
    OR NOT eb_private.fn_json_uuid_valid(request->'blockedUserId') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  IF request->>'command'='invitation-block.add' THEN
    IF NOT eb_private.fn_json_object_shape(request,ARRAY['command','requestId','blockedUserId','reason'])
      OR NOT COALESCE(request->'reason'='null'::jsonb OR request->>'reason'=ANY(ARRAY['declined-invitation','manual']),false) THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    normalized:=request;
  ELSIF request->>'command'='invitation-block.remove' THEN
    IF NOT eb_private.fn_json_object_shape(request,ARRAY['command','requestId','blockedUserId','blockId','expectedVersion'])
      OR NOT eb_private.fn_json_uuid_valid(request->'blockId')
      OR NOT eb_private.fn_json_integer_valid(request->'expectedVersion',1,9007199254740991) THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    normalized:=jsonb_set(request,'{expectedVersion}',to_jsonb((request->>'expectedVersion')::numeric::bigint));
  ELSE RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  target:=(normalized->>'blockedUserId')::uuid;
  mutation_request_id:=(normalized->>'requestId')::uuid;
  IF target=actor THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  fingerprint:=encode(sha256(convert_to(normalized::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.mutation_receipts WHERE actor_id=actor AND request_id=mutation_request_id;
  IF FOUND THEN
    IF prior.command<>normalized->>'command' OR prior.input_sha256<>fingerprint THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
    RETURN prior.result;
  END IF;
  SELECT * INTO current_block FROM public.invitation_blocks WHERE owner_user_id=actor AND blocked_user_id=target FOR UPDATE;
  written_at:=date_trunc('milliseconds',clock_timestamp());
  IF normalized->>'command'='invitation-block.add' THEN
    added:=eb_private.fn_add_invitation_block(actor,target,normalized->>'reason',written_at);
    SELECT * INTO STRICT current_block FROM public.invitation_blocks WHERE owner_user_id=actor AND blocked_user_id=target;
    IF added THEN
      revision:=eb_private.fn_invitation_preferences_changed(actor,mutation_request_id);
    ELSE
      SELECT s.revision INTO STRICT revision FROM public.scope_revisions s WHERE s.kind='personal' AND s.id=actor;
      IF revision=0 THEN revision:=eb_private.fn_invitation_preferences_changed(actor,mutation_request_id);END IF;
    END IF;
    result:=jsonb_build_object('command','invitation-block.add','requestId',mutation_request_id,'actorId',actor,
      'blockedUserId',target,'blockId',current_block.id,'blockVersion',current_block.version,'scopeRevision',revision,
      'created',added,'reason',current_block.reason,
      'createdAt',to_char(current_block.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  ELSE
    IF NOT FOUND OR current_block.id<>(normalized->>'blockId')::uuid THEN
      RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
    IF current_block.version<>(normalized->>'expectedVersion')::bigint THEN
      RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
    IF current_block.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
    next_version:=current_block.version+1;
    DELETE FROM public.invitation_blocks WHERE id=current_block.id AND owner_user_id=actor;
    -- Recover only never-created notices; permanent delivery dedup survives inbox deletion.
    WITH restored AS (
      INSERT INTO public.notifications(recipient_id,kind,budget_id,invitation_id,parameters,created_at,updated_at)
      SELECT actor,'budget-invite',i.budget_id,i.id,
        jsonb_build_object('version',1,'budgetName',b.name,'permission',i.budget_role,
          'actor',jsonb_build_object('kind','historical-user','id',target,'label',COALESCE(u.email,u.id::text))),written_at,written_at
      FROM public.invitations i JOIN public.budgets b ON b.id=i.budget_id JOIN public.users u ON u.id=i.created_by
      WHERE i.recipient_id=actor AND i.created_by=target AND i.budget_id IS NOT NULL
        AND i.accepted_at IS NULL AND i.declined_at IS NULL AND i.revoked_at IS NULL AND (i.expires_at IS NULL OR i.expires_at>written_at)
        AND NOT EXISTS(SELECT 1 FROM public.notifications n WHERE n.recipient_id=actor AND n.kind='budget-invite'
          AND n.budget_id=i.budget_id AND n.invitation_id=i.id AND n.actioned_at IS NULL)
        AND NOT EXISTS(SELECT 1 FROM public.notification_dedup d WHERE d.recipient_id=actor AND d.kind='budget-invite'
          AND d.key='budget-invite:'||i.id::text)
      ORDER BY i.created_at,i.id
      RETURNING id,recipient_id,kind,invitation_id
    )
    INSERT INTO public.notification_dedup(recipient_id,kind,key,notification_id,last_notified_at)
      SELECT recipient_id,kind,'budget-invite:'||invitation_id::text,id,written_at FROM restored;
    GET DIAGNOSTICS restored_count=ROW_COUNT;
    revision:=eb_private.fn_invitation_preferences_changed(actor,mutation_request_id);
    result:=jsonb_build_object('command','invitation-block.remove','requestId',mutation_request_id,'actorId',actor,
      'blockedUserId',target,'blockId',current_block.id,'blockVersion',next_version,'scopeRevision',revision,
      'removedAt',to_char(written_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'restoredNotices',restored_count);
  END IF;
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,mutation_request_id,'personal',actor,normalized->>'command',fingerprint,result,revision,written_at);
  RETURN result;
END $function$;

REVOKE ALL ON FUNCTION public.fn_invitation_block_mutate(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_invitation_block_mutate(jsonb) TO authenticated;

CREATE FUNCTION public.fn_budget_invitation_respond(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid; target_budget uuid; target_invitation uuid; mutation_request_id uuid;
  normalized jsonb; fingerprint text; prior public.mutation_receipts%ROWTYPE;
  current_budget public.budgets%ROWTYPE; invitation public.invitations%ROWTYPE;
  next_version bigint; revision bigint; written_at timestamptz; result jsonb;
  accepting boolean; blocking boolean;
BEGIN
  actor:=eb_private.fn_require_mutation_actor();
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['command','requestId','budgetId','invitationId','expectedVersion','expectedRole','action','blockInviter'])
    OR request->>'command' IS DISTINCT FROM 'budget-invitation.respond'
    OR NOT eb_private.fn_json_uuid_valid(request->'requestId')
    OR NOT eb_private.fn_json_uuid_valid(request->'budgetId')
    OR NOT eb_private.fn_json_uuid_valid(request->'invitationId')
    OR NOT eb_private.fn_json_integer_valid(request->'expectedVersion',1,9007199254740991)
    OR NOT COALESCE(request->>'expectedRole'=ANY(ARRAY['view','edit','owner']),false)
    OR NOT COALESCE(request->>'action'=ANY(ARRAY['accept','decline']),false)
    OR jsonb_typeof(request->'blockInviter') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  accepting:=request->>'action'='accept';blocking:=(request->>'blockInviter')::boolean;
  IF accepting AND blocking THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  normalized:=jsonb_set(request,'{expectedVersion}',to_jsonb((request->>'expectedVersion')::numeric::bigint));
  target_budget:=(normalized->>'budgetId')::uuid;
  target_invitation:=(normalized->>'invitationId')::uuid;
  mutation_request_id:=(normalized->>'requestId')::uuid;
  fingerprint:=encode(sha256(convert_to(normalized::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.mutation_receipts WHERE actor_id=actor AND request_id=mutation_request_id;
  IF FOUND THEN
    IF prior.command<>'budget-invitation.respond' OR prior.input_sha256<>fingerprint THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
    RETURN prior.result;
  END IF;
  SELECT * INTO current_budget FROM public.budgets WHERE id=target_budget FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  SELECT * INTO invitation FROM public.invitations WHERE id=target_invitation AND budget_id=target_budget FOR UPDATE;
  IF NOT FOUND OR invitation.recipient_id IS DISTINCT FROM actor
    OR invitation.accepted_at IS NOT NULL OR invitation.declined_at IS NOT NULL OR invitation.revoked_at IS NOT NULL
    OR invitation.expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  IF invitation.version<>(normalized->>'expectedVersion')::bigint OR invitation.budget_role<>normalized->>'expectedRole' THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
  IF invitation.version=9007199254740991 OR EXISTS(SELECT 1 FROM public.notifications
    WHERE recipient_id=actor AND kind='budget-invite' AND budget_id=target_budget AND invitation_id=target_invitation
      AND actioned_at IS NULL AND version=9007199254740991) THEN
    RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
  IF accepting AND EXISTS(SELECT 1 FROM public.budget_access WHERE budget_id=target_budget AND user_id=actor) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  IF blocking AND invitation.created_by=actor THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  next_version:=invitation.version+1;written_at:=date_trunc('milliseconds',clock_timestamp());
  IF accepting THEN
    INSERT INTO public.budget_access(budget_id,user_id,role,created_at)
      VALUES(target_budget,actor,invitation.budget_role,written_at);
    UPDATE public.invitations SET accepted_by=actor,accepted_at=written_at,version=next_version WHERE id=target_invitation;
  ELSE
    UPDATE public.invitations SET declined_at=written_at,version=next_version WHERE id=target_invitation;
  END IF;
  INSERT INTO public.access_audit(budget_id,actor_id,subject_id,action,previous_role,next_role,created_at)
    VALUES(target_budget,actor,actor,CASE WHEN accepting THEN 'accept' ELSE 'decline' END,
      CASE WHEN accepting THEN NULL ELSE invitation.budget_role END,
      CASE WHEN accepting THEN invitation.budget_role ELSE NULL END,written_at);
  UPDATE public.notifications SET actioned_at=written_at,read_at=COALESCE(read_at,written_at),
    response=CASE WHEN accepting THEN 'accepted' WHEN blocking THEN 'declined_blocked' ELSE 'declined' END,
    updated_at=written_at,version=version+1
    WHERE recipient_id=actor AND kind='budget-invite' AND budget_id=target_budget AND invitation_id=target_invitation
      AND actioned_at IS NULL;
  UPDATE public.notification_deliveries d SET state='skipped',error_code='invitation_responded',updated_at=written_at
    FROM public.notifications n WHERE d.notification_id=n.id AND d.recipient_id=actor AND n.recipient_id=actor
      AND n.kind='budget-invite' AND n.budget_id=target_budget AND n.invitation_id=target_invitation AND d.state='pending';
  IF blocking THEN
    IF eb_private.fn_add_invitation_block(actor,invitation.created_by,'declined-invitation',written_at) THEN
      PERFORM eb_private.fn_invitation_preferences_changed(actor,mutation_request_id);
    END IF;
  END IF;
  PERFORM eb_private.fn_record_budget_change(target_budget,current_budget.version,'upsert',mutation_request_id,ARRAY[actor]);
  SELECT s.revision INTO STRICT revision FROM public.scope_revisions s WHERE s.kind='personal' AND s.id=actor;
  result:=jsonb_build_object('command','budget-invitation.respond','requestId',mutation_request_id,
    'budgetId',target_budget,'invitationId',target_invitation,'actorId',actor,'action',normalized->>'action','blockInviter',blocking,
    'role',invitation.budget_role,'memberVersion',CASE WHEN accepting THEN 1 ELSE NULL END,
    'invitationVersion',next_version,'repliedAt',to_char(written_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'scopeRevision',revision);
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,mutation_request_id,'personal',actor,'budget-invitation.respond',fingerprint,result,revision,written_at);
  RETURN result;
END $function$;
REVOKE ALL ON FUNCTION public.fn_budget_invitation_respond(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_budget_invitation_respond(jsonb) TO authenticated;

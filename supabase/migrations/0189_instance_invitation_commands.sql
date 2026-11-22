-- Instance administration never follows from ownership of an individual budget.
CREATE FUNCTION public.fn_instance_invitation_mutate(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid; instance uuid; mutation_request_id uuid; normalized jsonb;
  fingerprint text; prior public.mutation_receipts%ROWTYPE;
  invitation public.invitations%ROWTYPE; target_invitation uuid;
  written_at timestamptz; expires_at timestamptz; next_version bigint;
  audience uuid; audience_revision bigint; revision bigint; result jsonb;
BEGIN
  actor:=eb_private.fn_require_mutation_actor();
  IF request->>'command'='instance-invitation.issue' THEN
    IF eb_private.fn_json_object_shape(request,ARRAY['command','requestId','tokenDigest']) IS NOT TRUE
      OR eb_private.fn_json_uuid_valid(request->'requestId') IS NOT TRUE
      OR jsonb_typeof(request->'tokenDigest') IS DISTINCT FROM 'string'
      OR (request->>'tokenDigest' ~ '^[a-f0-9]{64}$') IS NOT TRUE THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    normalized:=request;
  ELSIF request->>'command'='instance-invitation.revoke' THEN
    IF eb_private.fn_json_object_shape(request,ARRAY['command','requestId','invitationId','expectedVersion']) IS NOT TRUE
      OR eb_private.fn_json_uuid_valid(request->'requestId') IS NOT TRUE
      OR eb_private.fn_json_uuid_valid(request->'invitationId') IS NOT TRUE
      OR eb_private.fn_json_integer_valid(request->'expectedVersion',1,9007199254740991) IS NOT TRUE THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    normalized:=jsonb_set(request,'{expectedVersion}',to_jsonb((request->>'expectedVersion')::numeric::bigint));
  ELSE RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor AND role='administrator') THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  SELECT instance_id INTO STRICT instance FROM eb_private.identity_state WHERE singleton;
  mutation_request_id:=(normalized->>'requestId')::uuid;
  fingerprint:=encode(sha256(convert_to(normalized::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.mutation_receipts WHERE actor_id=actor AND request_id=mutation_request_id;
  IF FOUND THEN
    IF prior.command<>normalized->>'command' OR prior.input_sha256<>fingerprint THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
    RETURN prior.result;
  END IF;
  written_at:=date_trunc('milliseconds',clock_timestamp());
  IF normalized->>'command'='instance-invitation.issue' THEN
    -- Elapsed hours do not vary with the caller's time zone or daylight saving.
    expires_at:=written_at+interval '168 hours';
    INSERT INTO public.invitations(token_digest,created_by,created_at,expires_at,invitation_kind)
      VALUES(normalized->>'tokenDigest',actor,written_at,expires_at,'join-link')
      ON CONFLICT(token_digest) DO NOTHING RETURNING id INTO target_invitation;
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
    INSERT INTO public.access_audit(actor_id,action,created_at) VALUES(actor,'invite',written_at);
    next_version:=1;
  ELSE
    target_invitation:=(normalized->>'invitationId')::uuid;
    SELECT * INTO invitation FROM public.invitations WHERE id=target_invitation
      AND budget_id IS NULL AND invitation_kind='join-link' FOR UPDATE;
    IF NOT FOUND OR invitation.accepted_at IS NOT NULL OR invitation.declined_at IS NOT NULL OR invitation.revoked_at IS NOT NULL THEN
      RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
    IF invitation.version<>(normalized->>'expectedVersion')::bigint THEN
      RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
    IF invitation.version=9007199254740991 THEN
      RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
    next_version:=invitation.version+1;
    UPDATE public.invitations SET revoked_at=written_at,version=next_version WHERE id=target_invitation;
    INSERT INTO public.access_audit(actor_id,subject_id,action,created_at)
      VALUES(actor,invitation.recipient_id,'revoke',written_at);
    IF EXISTS(SELECT 1 FROM public.notifications WHERE invitation_id=target_invitation
      AND budget_id IS NULL AND kind='instance-invite' AND actioned_at IS NULL AND version=9007199254740991) THEN
      RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
    UPDATE public.notifications SET actioned_at=written_at,updated_at=written_at,version=version+1
      WHERE invitation_id=target_invitation AND budget_id IS NULL AND kind='instance-invite' AND actioned_at IS NULL;
    -- Keep the recipient's read state and response; cancel only unsent delivery.
    UPDATE public.notification_deliveries d SET state='skipped',error_code='invitation_cancelled',updated_at=written_at
      FROM public.notifications n WHERE d.notification_id=n.id AND d.recipient_id=n.recipient_id
        AND n.invitation_id=target_invitation AND n.budget_id IS NULL AND n.kind='instance-invite' AND d.state='pending';
  END IF;
  -- Existing personal convergence reaches co-administrators and affected history owners.
  FOR audience IN
    SELECT m.user_id FROM public.instance_members m WHERE m.role='administrator' AND eb_private.fn_identity_active(m.user_id)
    UNION SELECT n.recipient_id FROM public.notifications n WHERE n.invitation_id=target_invitation
      AND n.budget_id IS NULL AND n.kind='instance-invite'
    ORDER BY 1
  LOOP
    audience_revision:=eb_private.fn_invitation_preferences_changed(audience,mutation_request_id);
    IF audience=actor THEN revision:=audience_revision;END IF;
  END LOOP;
  result:=jsonb_build_object('command',normalized->>'command','requestId',mutation_request_id,
    'actorId',actor,'instanceId',instance,'invitationId',target_invitation,'invitationVersion',next_version,'scopeRevision',revision);
  IF normalized->>'command'='instance-invitation.issue' THEN
    result:=result||jsonb_build_object('role','member',
      'createdAt',to_char(written_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'expiresAt',to_char(expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  ELSE
    result:=result||jsonb_build_object('revokedAt',to_char(written_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  END IF;
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,mutation_request_id,'personal',actor,normalized->>'command',fingerprint,result,revision,written_at);
  RETURN result;
END $function$;

REVOKE ALL ON FUNCTION public.fn_instance_invitation_mutate(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_instance_invitation_mutate(jsonb) TO authenticated;

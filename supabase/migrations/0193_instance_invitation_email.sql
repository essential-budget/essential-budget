-- Raw invitation capabilities and provider credentials never enter these recovery records.
CREATE FUNCTION eb_private.fn_instance_invitation_email_intent(request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
BEGIN
  IF eb_private.fn_json_object_shape(request,ARRAY['command','requestId','invitationId','expectedVersion','recipient','language','tokenDigest']) IS NOT TRUE
    OR request->>'command' IS DISTINCT FROM 'instance-invitation.email'
    OR eb_private.fn_json_uuid_valid(request->'requestId') IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'invitationId') IS NOT TRUE
    OR eb_private.fn_json_integer_valid(request->'expectedVersion',1,9007199254740991) IS NOT TRUE
    OR jsonb_typeof(request->'recipient') IS DISTINCT FROM 'string'
    OR length(request->>'recipient')>254 OR request->>'recipient' IS DISTINCT FROM lower(btrim(request->>'recipient'))
    OR (request->>'recipient' ~ $email$^([a-z0-9_'+-]+\.)*[a-z0-9_'+-]*[a-z0-9_+-]@([a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$$email$) IS NOT TRUE
    OR jsonb_typeof(request->'language') IS DISTINCT FROM 'string' OR request->>'language' NOT IN ('en','es')
    OR jsonb_typeof(request->'tokenDigest') IS DISTINCT FROM 'string'
    OR (request->>'tokenDigest' ~ '^[a-f0-9]{64}$') IS NOT TRUE THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  RETURN jsonb_set(request,'{expectedVersion}',to_jsonb((request->>'expectedVersion')::numeric::bigint));
END $function$;

CREATE TABLE eb_private.instance_invitation_emails (
  actor_id uuid NOT NULL CONSTRAINT fk_instance_email_actor REFERENCES public.users(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  invitation_id uuid NOT NULL CONSTRAINT fk_instance_email_invitation REFERENCES public.invitations(id) ON DELETE CASCADE,
  instance_id uuid NOT NULL,
  intent jsonb NOT NULL,
  input_sha256 text NOT NULL,
  attempt_token uuid NOT NULL DEFAULT gen_random_uuid() CONSTRAINT idx_instance_email_token UNIQUE,
  attempted_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'attempting',
  completed_at timestamptz,
  CONSTRAINT idx_instance_email_request PRIMARY KEY(actor_id,request_id),
  CONSTRAINT ck_instance_email_intent CHECK (intent=eb_private.fn_instance_invitation_email_intent(intent)
    AND intent->>'requestId'=request_id::text AND intent->>'invitationId'=invitation_id::text),
  CONSTRAINT ck_instance_email_fingerprint CHECK (input_sha256=encode(sha256(convert_to(intent::text,'UTF8')),'hex')),
  CONSTRAINT ck_instance_email_state CHECK (state IN ('attempting','accepted','rejected','unknown')),
  CONSTRAINT ck_instance_email_time CHECK (isfinite(attempted_at) AND
    ((state='attempting' AND completed_at IS NULL) OR (state<>'attempting' AND completed_at IS NOT NULL
      AND isfinite(completed_at) AND completed_at>=attempted_at)))
);
CREATE INDEX idx_instance_email_invitation ON eb_private.instance_invitation_emails(invitation_id);
REVOKE ALL ON eb_private.instance_invitation_emails FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION eb_private.fn_instance_invitation_email_receipt(target_actor uuid,target_request uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE value eb_private.instance_invitation_emails%ROWTYPE;result_state text;finished timestamptz;
BEGIN
  SELECT * INTO STRICT value FROM eb_private.instance_invitation_emails WHERE actor_id=target_actor AND request_id=target_request;
  result_state:=value.state;finished:=value.completed_at;
  -- Reading an expired attempt never grants another dispatch permit.
  IF result_state='attempting' AND clock_timestamp()>=value.attempted_at+interval '30 seconds' THEN
    result_state:='unknown';finished:=value.attempted_at+interval '30 seconds';
  END IF;
  RETURN (value.intent-'tokenDigest')||jsonb_build_object('actorId',value.actor_id,'instanceId',value.instance_id,
    'state',result_state,'attemptedAt',to_char(value.attempted_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'completedAt',to_char(finished AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
END $function$;

CREATE FUNCTION public.fn_instance_invitation_email_reserve(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid;instance uuid;normalized jsonb;fingerprint text;attempt eb_private.instance_invitation_emails%ROWTYPE;
  invitation public.invitations%ROWTYPE;written_at timestamptz;invitation_value jsonb;session_deadline timestamptz;
BEGIN
  PERFORM eb_private.fn_lock_identity();
  IF eb_private.fn_json_object_shape(request,ARRAY['command','intent','actorId','instanceId','sessionId']) IS NOT TRUE
    OR request->>'command' IS DISTINCT FROM 'instance-invitation.email-reserve'
    OR eb_private.fn_json_uuid_valid(request->'actorId') IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'instanceId') IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'sessionId') IS NOT TRUE THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  normalized:=eb_private.fn_instance_invitation_email_intent(request->'intent');
  actor:=(request->>'actorId')::uuid;
  SELECT instance_id INTO STRICT instance FROM eb_private.identity_state WHERE singleton;
  IF instance<>(request->>'instanceId')::uuid THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.users u JOIN auth.users a ON a.id=u.id WHERE u.id=actor
      AND u.disabled_at IS NULL AND a.deleted_at IS NULL AND (a.banned_until IS NULL OR a.banned_until<=clock_timestamp())) THEN
    RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE='42501';END IF;
  -- Session deletion/expiry changes do not take the identity fence. Hold their row through reservation.
  SELECT not_after INTO session_deadline FROM auth.sessions WHERE id=(request->>'sessionId')::uuid AND user_id=actor FOR SHARE;
  IF NOT FOUND OR (session_deadline IS NOT NULL AND session_deadline<=clock_timestamp()) THEN
    RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE='42501';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor AND role='administrator') THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  fingerprint:=encode(sha256(convert_to(normalized::text,'UTF8')),'hex');
  SELECT * INTO attempt FROM eb_private.instance_invitation_emails WHERE actor_id=actor AND request_id=(normalized->>'requestId')::uuid;
  IF FOUND THEN
    IF attempt.instance_id<>instance THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
    IF attempt.input_sha256<>fingerprint THEN RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
    RETURN jsonb_build_object('dispatch',false,'receipt',eb_private.fn_instance_invitation_email_receipt(attempt.actor_id,attempt.request_id));
  END IF;
  PERFORM eb_private.fn_require_instance_invitation((normalized->>'invitationId')::uuid,normalized->>'tokenDigest');
  SELECT * INTO STRICT invitation FROM public.invitations WHERE id=(normalized->>'invitationId')::uuid;
  written_at:=date_trunc('milliseconds',clock_timestamp());
  IF invitation.accepted_at IS NOT NULL OR invitation.revoked_at IS NOT NULL OR invitation.declined_at IS NOT NULL
    OR date_trunc('milliseconds',invitation.expires_at)<=written_at THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  IF invitation.version<>(normalized->>'expectedVersion')::bigint THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
  INSERT INTO eb_private.instance_invitation_emails(actor_id,request_id,invitation_id,instance_id,intent,input_sha256,attempted_at)
    VALUES(actor,(normalized->>'requestId')::uuid,invitation.id,instance,normalized,fingerprint,written_at) RETURNING * INTO attempt;
  invitation_value:=jsonb_build_object('id',invitation.id,'createdBy',invitation.created_by,'version',invitation.version,
    'createdAt',to_char(invitation.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'expiresAt',to_char(invitation.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'acceptedAt',NULL,'revokedAt',NULL,'declinedAt',NULL);
  RETURN jsonb_build_object('dispatch',true,'attemptToken',attempt.attempt_token,
    'receipt',eb_private.fn_instance_invitation_email_receipt(attempt.actor_id,attempt.request_id),'invitation',invitation_value);
END $function$;

CREATE FUNCTION public.fn_instance_invitation_email_finish(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE attempt eb_private.instance_invitation_emails%ROWTYPE;instance uuid;
BEGIN
  PERFORM eb_private.fn_lock_identity();
  IF eb_private.fn_json_object_shape(request,ARRAY['command','requestId','actorId','instanceId','attemptToken','state']) IS NOT TRUE
    OR request->>'command' IS DISTINCT FROM 'instance-invitation.email-finish'
    OR eb_private.fn_json_uuid_valid(request->'requestId') IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'actorId') IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'instanceId') IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'attemptToken') IS NOT TRUE
    OR jsonb_typeof(request->'state') IS DISTINCT FROM 'string' OR request->>'state' NOT IN ('accepted','rejected','unknown') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  SELECT instance_id INTO STRICT instance FROM eb_private.identity_state WHERE singleton;
  SELECT * INTO attempt FROM eb_private.instance_invitation_emails
    WHERE actor_id=(request->>'actorId')::uuid AND request_id=(request->>'requestId')::uuid FOR UPDATE;
  IF NOT FOUND OR attempt.instance_id<>instance OR instance<>(request->>'instanceId')::uuid
    OR attempt.attempt_token<>(request->>'attemptToken')::uuid THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  IF attempt.state<>'attempting' THEN
    IF attempt.state<>request->>'state' THEN RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
  ELSE
    UPDATE eb_private.instance_invitation_emails SET state=request->>'state',
      completed_at=greatest(attempted_at,date_trunc('milliseconds',clock_timestamp()))
      WHERE actor_id=attempt.actor_id AND request_id=attempt.request_id RETURNING * INTO attempt;
  END IF;
  RETURN eb_private.fn_instance_invitation_email_receipt(attempt.actor_id,attempt.request_id);
END $function$;

CREATE FUNCTION public.fn_instance_invitation_email_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid;instance uuid;normalized jsonb;attempt eb_private.instance_invitation_emails%ROWTYPE;
BEGIN
  actor:=eb_private.fn_require_mutation_actor();
  IF NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor AND role='administrator') THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  normalized:=eb_private.fn_instance_invitation_email_intent(request);
  SELECT * INTO attempt FROM eb_private.instance_invitation_emails WHERE actor_id=actor AND request_id=(normalized->>'requestId')::uuid;
  IF NOT FOUND THEN RETURN 'null'::jsonb;END IF;
  SELECT instance_id INTO STRICT instance FROM eb_private.identity_state WHERE singleton;
  IF attempt.instance_id<>instance THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  IF attempt.input_sha256<>encode(sha256(convert_to(normalized::text,'UTF8')),'hex') THEN
    RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
  RETURN eb_private.fn_instance_invitation_email_receipt(attempt.actor_id,attempt.request_id);
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_instance_invitation_email_intent(jsonb),
  eb_private.fn_instance_invitation_email_receipt(uuid,uuid),
  public.fn_instance_invitation_email_reserve(jsonb),public.fn_instance_invitation_email_finish(jsonb),
  public.fn_instance_invitation_email_read(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_instance_invitation_email_reserve(jsonb),
  public.fn_instance_invitation_email_finish(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_instance_invitation_email_read(jsonb) TO authenticated;

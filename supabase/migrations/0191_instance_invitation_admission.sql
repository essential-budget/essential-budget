-- Enrollment precedes Auth creation. It reserves an identity; it grants no access.
CREATE TABLE eb_private.instance_invitation_enrollments (
  request_id uuid CONSTRAINT idx_instance_enrollments_request PRIMARY KEY,
  invitation_id uuid NOT NULL CONSTRAINT idx_instance_enrollments_invitation UNIQUE
    CONSTRAINT fk_instance_enrollment_invitation REFERENCES public.invitations(id) ON DELETE CASCADE,
  instance_id uuid NOT NULL,
  user_id uuid NOT NULL DEFAULT gen_random_uuid() CONSTRAINT idx_instance_enrollments_user UNIQUE,
  email text NOT NULL,
  input_sha256 text NOT NULL,
  created_at timestamptz NOT NULL,
  CONSTRAINT ck_instance_enrollment_user CHECK (substr(user_id::text,15,1)='4'),
  CONSTRAINT ck_instance_enrollment_email CHECK (email=lower(btrim(email)) AND length(email)<=254
    AND email ~ $email$^([a-z0-9_'+-]+\.)*[a-z0-9_'+-]*[a-z0-9_+-]@([a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$$email$),
  CONSTRAINT ck_instance_enrollment_digest CHECK (input_sha256 ~ '^[a-f0-9]{64}$'),
  CONSTRAINT ck_instance_enrollment_created CHECK (isfinite(created_at))
);
REVOKE ALL ON eb_private.instance_invitation_enrollments FROM PUBLIC,anon,authenticated,service_role;

-- Correlation and confirmation changes must serialize with final admission too.
CREATE TRIGGER tr_auth_users_02_enrollment_lock BEFORE UPDATE OF raw_app_meta_data,email_confirmed_at ON auth.users
  FOR EACH STATEMENT EXECUTE FUNCTION eb_private.fn_lock_identity_statement();

CREATE FUNCTION eb_private.fn_require_instance_invitation(target uuid, token_digest_value text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE invitation public.invitations%ROWTYPE;
BEGIN
  SELECT * INTO invitation FROM public.invitations WHERE id=target
    AND token_digest=token_digest_value AND budget_id IS NULL AND invitation_kind='join-link' FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.instance_members m JOIN public.users u ON u.id=m.user_id
    JOIN auth.users a ON a.id=m.user_id WHERE m.user_id=invitation.created_by AND m.role='administrator'
      AND u.disabled_at IS NULL AND a.deleted_at IS NULL AND (a.banned_until IS NULL OR a.banned_until<=clock_timestamp())) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
END $function$;

CREATE FUNCTION public.fn_instance_invitation_enroll(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE instance uuid; fingerprint text; enrollment eb_private.instance_invitation_enrollments%ROWTYPE;
  invitation public.invitations%ROWTYPE; written_at timestamptz;
BEGIN
  PERFORM eb_private.fn_lock_identity();
  IF eb_private.fn_json_object_shape(request,ARRAY['command','requestId','invitationId','tokenDigest','email']) IS NOT TRUE
    OR request->>'command' IS DISTINCT FROM 'instance-invitation.enroll'
    OR eb_private.fn_json_uuid_valid(request->'requestId') IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'invitationId') IS NOT TRUE
    OR jsonb_typeof(request->'tokenDigest') IS DISTINCT FROM 'string'
    OR (request->>'tokenDigest' ~ '^[a-f0-9]{64}$') IS NOT TRUE
    OR jsonb_typeof(request->'email') IS DISTINCT FROM 'string'
    OR length(request->>'email')>254 OR request->>'email' IS DISTINCT FROM lower(btrim(request->>'email'))
    OR (request->>'email' ~ $email$^([a-z0-9_'+-]+\.)*[a-z0-9_'+-]*[a-z0-9_+-]@([a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$$email$) IS NOT TRUE THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  SELECT instance_id INTO STRICT instance FROM eb_private.identity_state WHERE singleton;
  PERFORM eb_private.fn_require_instance_invitation((request->>'invitationId')::uuid,request->>'tokenDigest');
  SELECT * INTO STRICT invitation FROM public.invitations WHERE id=(request->>'invitationId')::uuid;
  fingerprint:=encode(sha256(convert_to(request::text,'UTF8')),'hex');
  SELECT * INTO enrollment FROM eb_private.instance_invitation_enrollments WHERE request_id=(request->>'requestId')::uuid;
  IF FOUND AND enrollment.input_sha256<>fingerprint THEN
    RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
  -- Exact completed intent may be reconciled, but cannot reserve another account.
  IF invitation.revoked_at IS NOT NULL OR invitation.declined_at IS NOT NULL
    OR (invitation.accepted_at IS NOT NULL AND (enrollment.request_id IS NULL
      OR invitation.accepted_by IS DISTINCT FROM enrollment.user_id))
    OR (invitation.accepted_at IS NULL AND invitation.expires_at<=clock_timestamp()) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  IF enrollment.request_id IS NULL THEN
    IF EXISTS(SELECT 1 FROM eb_private.instance_invitation_enrollments WHERE invitation_id=invitation.id) THEN
      RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
    written_at:=date_trunc('milliseconds',clock_timestamp());
    INSERT INTO eb_private.instance_invitation_enrollments(request_id,invitation_id,instance_id,email,input_sha256,created_at)
      VALUES((request->>'requestId')::uuid,invitation.id,instance,request->>'email',fingerprint,written_at)
      RETURNING * INTO enrollment;
  END IF;
  RETURN jsonb_build_object('command','instance-invitation.enroll','requestId',enrollment.request_id,
    'invitationId',enrollment.invitation_id,'instanceId',enrollment.instance_id,'userId',enrollment.user_id,'email',enrollment.email,
    'createdAt',to_char(enrollment.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
END $function$;

-- Gateway claims are read only for the current caller, including users not yet joined.
CREATE FUNCTION public.fn_instance_admission_identity(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid; session uuid; instance uuid; email_value text;
BEGIN
  IF eb_private.fn_json_object_shape(request,ARRAY[]::text[]) IS NOT TRUE THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  actor:=eb_private.fn_current_actor();
  IF actor IS NULL THEN RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE='42501';END IF;
  session:=(NULLIF(current_setting('request.jwt.claims',true),'')::jsonb->>'session_id')::uuid;
  SELECT lower(email) INTO email_value FROM auth.users WHERE id=actor;
  IF email_value IS NULL OR length(email_value)>254
    OR email_value !~ $email$^([a-z0-9_'+-]+\.)*[a-z0-9_'+-]*[a-z0-9_+-]@([a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$$email$ THEN
    RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE='42501';END IF;
  SELECT instance_id INTO STRICT instance FROM eb_private.identity_state WHERE singleton;
  RETURN jsonb_build_object('actorId',actor,'sessionId',session,'instanceId',instance,'email',email_value);
END $function$;

CREATE FUNCTION public.fn_instance_invitation_admit(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid; instance uuid; mutation_request_id uuid; normalized jsonb; fingerprint text;
  prior public.mutation_receipts%ROWTYPE; enrollment eb_private.instance_invitation_enrollments%ROWTYPE;
  invitation public.invitations%ROWTYPE; written_at timestamptz; membership_created boolean;
  audience uuid; audience_revision bigint; revision bigint; result jsonb;
BEGIN
  PERFORM eb_private.fn_lock_identity();
  IF eb_private.fn_json_object_shape(request,ARRAY['command','requestId','invitationId','tokenDigest','instanceId','actorId','proof']) IS NOT TRUE
    OR request->>'command' IS DISTINCT FROM 'instance-invitation.admit'
    OR eb_private.fn_json_uuid_valid(request->'requestId') IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'invitationId') IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'instanceId') IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'actorId') IS NOT TRUE
    OR jsonb_typeof(request->'tokenDigest') IS DISTINCT FROM 'string'
    OR (request->>'tokenDigest' ~ '^[a-f0-9]{64}$') IS NOT TRUE THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  IF request->'proof'->>'kind'='enrolled' THEN
    IF eb_private.fn_json_object_shape(request->'proof',ARRAY['kind']) IS NOT TRUE THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  ELSIF request->'proof'->>'kind'='authenticated' THEN
    IF eb_private.fn_json_object_shape(request->'proof',ARRAY['kind','sessionId']) IS NOT TRUE
      OR eb_private.fn_json_uuid_valid(request->'proof'->'sessionId') IS NOT TRUE THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  ELSE RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  actor:=(request->>'actorId')::uuid;mutation_request_id:=(request->>'requestId')::uuid;
  SELECT instance_id INTO STRICT instance FROM eb_private.identity_state WHERE singleton;
  IF instance<>(request->>'instanceId')::uuid THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.users u JOIN auth.users a ON a.id=u.id WHERE u.id=actor
    AND u.disabled_at IS NULL AND a.deleted_at IS NULL AND (a.banned_until IS NULL OR a.banned_until<=clock_timestamp())) THEN
    RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE='42501';END IF;
  IF request->'proof'->>'kind'='enrolled' THEN
    SELECT * INTO enrollment FROM eb_private.instance_invitation_enrollments WHERE request_id=mutation_request_id;
    IF NOT FOUND OR enrollment.user_id<>actor OR enrollment.instance_id<>instance
      OR enrollment.invitation_id<>(request->>'invitationId')::uuid
      OR enrollment.input_sha256<>encode(sha256(convert_to(jsonb_build_object('command','instance-invitation.enroll',
        'requestId',mutation_request_id,'invitationId',enrollment.invitation_id,'tokenDigest',request->>'tokenDigest','email',enrollment.email)::text,'UTF8')),'hex')
      OR NOT EXISTS(SELECT 1 FROM auth.users a WHERE a.id=actor AND lower(a.email)=enrollment.email
        AND a.email_confirmed_at IS NOT NULL
        AND a.raw_app_meta_data->'essential_budget_enrollment'=jsonb_build_object('requestId',mutation_request_id,
          'invitationId',enrollment.invitation_id,'instanceId',instance)) THEN
      RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  ELSE
    IF NOT EXISTS(SELECT 1 FROM auth.sessions WHERE id=(request->'proof'->>'sessionId')::uuid
      AND user_id=actor AND (not_after IS NULL OR not_after>clock_timestamp())) THEN
      RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE='42501';END IF;
  END IF;
  PERFORM eb_private.fn_require_instance_invitation((request->>'invitationId')::uuid,request->>'tokenDigest');
  -- Session authority is revalidated above; a new live session does not change original intent.
  normalized:=CASE WHEN request->'proof'->>'kind'='authenticated' THEN jsonb_set(request,'{proof}','{"kind":"authenticated"}'::jsonb) ELSE request END;
  fingerprint:=encode(sha256(convert_to(normalized::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.mutation_receipts WHERE actor_id=actor AND request_id=mutation_request_id;
  IF FOUND THEN
    IF prior.command<>normalized->>'command' OR prior.input_sha256<>fingerprint THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
    RETURN prior.result;
  END IF;
  SELECT * INTO STRICT invitation FROM public.invitations WHERE id=(request->>'invitationId')::uuid;
  written_at:=date_trunc('milliseconds',clock_timestamp());
  IF invitation.accepted_at IS NOT NULL OR invitation.revoked_at IS NOT NULL OR invitation.declined_at IS NOT NULL
    OR invitation.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  IF invitation.version=9007199254740991 OR EXISTS(SELECT 1 FROM public.notifications WHERE invitation_id=invitation.id
    AND budget_id IS NULL AND kind='instance-invite' AND actioned_at IS NULL AND version=9007199254740991) THEN
    RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
  INSERT INTO public.instance_members(user_id,role,created_at) VALUES(actor,'member',written_at) ON CONFLICT(user_id) DO NOTHING;
  membership_created:=FOUND;
  UPDATE public.invitations SET accepted_by=actor,accepted_at=written_at,version=version+1 WHERE id=invitation.id;
  INSERT INTO public.access_audit(actor_id,subject_id,action,created_at) VALUES(actor,actor,'accept',written_at);
  UPDATE public.notifications SET actioned_at=written_at,updated_at=written_at,version=version+1
    WHERE invitation_id=invitation.id AND budget_id IS NULL AND kind='instance-invite' AND actioned_at IS NULL;
  UPDATE public.notification_deliveries d SET state='skipped',error_code='invitation_accepted',updated_at=written_at
    FROM public.notifications n WHERE d.notification_id=n.id AND d.recipient_id=n.recipient_id
      AND n.invitation_id=invitation.id AND n.budget_id IS NULL AND n.kind='instance-invite' AND d.state='pending';
  FOR audience IN
    SELECT m.user_id FROM public.instance_members m WHERE m.role='administrator' AND eb_private.fn_identity_active(m.user_id)
    UNION SELECT actor
    UNION SELECT n.recipient_id FROM public.notifications n WHERE n.invitation_id=invitation.id
      AND n.budget_id IS NULL AND n.kind='instance-invite'
    ORDER BY 1
  LOOP
    audience_revision:=eb_private.fn_invitation_preferences_changed(audience,mutation_request_id);
    IF audience=actor THEN revision:=audience_revision;END IF;
  END LOOP;
  result:=jsonb_build_object('command','instance-invitation.admit','requestId',mutation_request_id,
    'actorId',actor,'instanceId',instance,'invitationId',invitation.id,'invitationVersion',invitation.version+1,
    'scopeRevision',revision,'membershipCreated',membership_created,
    'acceptedAt',to_char(written_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,mutation_request_id,'personal',actor,'instance-invitation.admit',fingerprint,result,revision,written_at);
  RETURN result;
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_require_instance_invitation(uuid,text),public.fn_instance_invitation_enroll(jsonb),
  public.fn_instance_admission_identity(jsonb),public.fn_instance_invitation_admit(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_instance_admission_identity(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_instance_invitation_enroll(jsonb),public.fn_instance_invitation_admit(jsonb) TO service_role;

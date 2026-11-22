-- Private reservation prerequisite. No client or service entry point is installed here.
-- A later deferred Auth fence must consume this original with the credential transaction.
CREATE FUNCTION eb_private.fn_instance_member_reset_attempt_intent(request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
BEGIN
  IF eb_private.fn_json_object_shape(request,ARRAY['resetId','requestId','tokenDigest']) IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'resetId') IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'requestId') IS NOT TRUE
    OR jsonb_typeof(request->'tokenDigest') IS DISTINCT FROM 'string'
    OR (request->>'tokenDigest' ~ '^[a-f0-9]{64}$') IS NOT TRUE THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  RETURN request;
END $function$;

CREATE TABLE eb_private.instance_member_reset_attempts (
  reset_id uuid CONSTRAINT idx_instance_reset_attempts_reset PRIMARY KEY
    CONSTRAINT fk_instance_reset_attempts_grant REFERENCES eb_private.instance_member_resets(id),
  request_id uuid NOT NULL,
  attempt_token uuid NOT NULL DEFAULT gen_random_uuid() CONSTRAINT idx_instance_reset_attempts_token UNIQUE,
  attempted_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'attempting',
  completed_at timestamptz,
  CONSTRAINT ck_instance_reset_attempts_state CHECK(state IN ('attempting','committed','refused')),
  CONSTRAINT ck_instance_reset_attempts_time CHECK(isfinite(attempted_at)
    AND attempted_at=date_trunc('milliseconds',attempted_at)
    AND ((state='attempting' AND completed_at IS NULL) OR (state<>'attempting' AND completed_at IS NOT NULL
      AND isfinite(completed_at) AND completed_at=date_trunc('milliseconds',completed_at)
      AND completed_at>=attempted_at)))
);

-- A trusted server must establish possession before calling this private digest boundary.
-- Persisted digests do not authenticate any public API; every helper remains ungranted.
CREATE FUNCTION eb_private.fn_require_instance_member_reset_original(request jsonb)
RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE normalized jsonb;grant_value eb_private.instance_member_resets%ROWTYPE;instance uuid;
BEGIN
  normalized:=eb_private.fn_instance_member_reset_attempt_intent(request);
  SELECT instance_id INTO STRICT instance FROM eb_private.identity_state WHERE singleton;
  SELECT * INTO grant_value FROM eb_private.instance_member_resets
    WHERE id=(normalized->>'resetId')::uuid AND token_digest=normalized->>'tokenDigest';
  IF NOT FOUND OR grant_value.instance_id<>instance THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  RETURN grant_value.id;
END $function$;

CREATE FUNCTION eb_private.fn_instance_member_reset_attempt_outcome(target_reset uuid,target_request uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE attempt eb_private.instance_member_reset_attempts%ROWTYPE;instance uuid;result jsonb;
BEGIN
  SELECT instance_id INTO STRICT instance FROM eb_private.instance_member_resets WHERE id=target_reset;
  result:=jsonb_build_object('command','instance-member-reset.result','resetId',target_reset,
    'requestId',target_request,'instanceId',instance);
  SELECT * INTO attempt FROM eb_private.instance_member_reset_attempts
    WHERE reset_id=target_reset AND request_id=target_request;
  IF NOT FOUND THEN RETURN result||jsonb_build_object('state','absent');END IF;
  result:=result||jsonb_build_object('state',attempt.state,
    'attemptedAt',to_char(attempt.attempted_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  IF attempt.state<>'attempting' THEN
    result:=result||jsonb_build_object(CASE attempt.state WHEN 'committed' THEN 'committedAt' ELSE 'refusedAt' END,
      to_char(attempt.completed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  END IF;
  RETURN result;
END $function$;

CREATE FUNCTION eb_private.fn_instance_member_reset_attempt_reserve(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE grant_value eb_private.instance_member_resets%ROWTYPE;attempt eb_private.instance_member_reset_attempts%ROWTYPE;
  original_reset uuid;original_request uuid;written_at timestamptz;
BEGIN
  PERFORM eb_private.fn_lock_identity();
  original_reset:=eb_private.fn_require_instance_member_reset_original(request);
  SELECT * INTO STRICT grant_value FROM eb_private.instance_member_resets
    WHERE id=original_reset;
  original_request:=(request->>'requestId')::uuid;
  SELECT * INTO attempt FROM eb_private.instance_member_reset_attempts WHERE reset_id=grant_value.id;
  IF FOUND THEN
    IF attempt.request_id<>original_request THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
    RETURN jsonb_build_object('dispatch',false,
      'outcome',eb_private.fn_instance_member_reset_attempt_outcome(grant_value.id,original_request));
  END IF;
  written_at:=date_trunc('milliseconds',clock_timestamp());
  IF grant_value.state<>'active' OR written_at<grant_value.issued_at OR written_at>=grant_value.expires_at
    OR NOT EXISTS(SELECT 1 FROM public.users u JOIN public.instance_members m ON m.user_id=u.id
      JOIN auth.users a ON a.id=u.id JOIN eb_private.instance_credential_generations g ON g.user_id=u.id
      WHERE u.id=grant_value.actor_id AND u.version=grant_value.actor_user_version
        AND m.role='administrator' AND m.version=grant_value.actor_membership_version
        AND g.generation=grant_value.actor_credential_generation AND u.disabled_at IS NULL
        AND a.deleted_at IS NULL AND (a.banned_until IS NULL OR a.banned_until<=written_at))
    OR NOT EXISTS(SELECT 1 FROM public.users u JOIN public.instance_members m ON m.user_id=u.id
      JOIN auth.users a ON a.id=u.id JOIN eb_private.instance_credential_generations g ON g.user_id=u.id
      WHERE u.id=grant_value.target_user_id AND u.version=(grant_value.intent#>>'{target,userVersion}')::bigint
        AND m.role='member' AND m.version=(grant_value.intent#>>'{target,membershipVersion}')::bigint
        AND lower(u.email)=grant_value.intent#>>'{target,email}'
        AND g.generation=grant_value.target_credential_generation AND u.disabled_at IS NULL
        AND a.deleted_at IS NULL AND (a.banned_until IS NULL OR a.banned_until<=written_at))
    OR (SELECT count(*) FROM (SELECT 1 FROM public.users u JOIN public.instance_members m ON m.user_id=u.id
      WHERE lower(u.email)=grant_value.intent#>>'{target,email}' LIMIT 2) matches)<>1 THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  INSERT INTO eb_private.instance_member_reset_attempts(reset_id,request_id,attempted_at)
    VALUES(grant_value.id,original_request,written_at) RETURNING * INTO attempt;
  RETURN jsonb_build_object('dispatch',true,'attemptToken',attempt.attempt_token,
    'outcome',eb_private.fn_instance_member_reset_attempt_outcome(grant_value.id,original_request));
END $function$;

CREATE FUNCTION eb_private.fn_instance_member_reset_attempt_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE original_reset uuid;
BEGIN
  original_reset:=eb_private.fn_require_instance_member_reset_original(request);
  RETURN eb_private.fn_instance_member_reset_attempt_outcome(original_reset,(request->>'requestId')::uuid);
END $function$;

REVOKE ALL ON eb_private.instance_member_reset_attempts FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION eb_private.fn_instance_member_reset_attempt_intent(jsonb),
  eb_private.fn_require_instance_member_reset_original(jsonb),eb_private.fn_instance_member_reset_attempt_outcome(uuid,uuid),
  eb_private.fn_instance_member_reset_attempt_reserve(jsonb),eb_private.fn_instance_member_reset_attempt_read(jsonb)
  FROM PUBLIC,anon,authenticated,service_role;

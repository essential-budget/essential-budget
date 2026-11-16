-- Management authority is established by the narrow server using the revealed project key.
-- These RPCs accept structured intent only; no Management credential enters PostgreSQL.
CREATE FUNCTION eb_private.fn_instance_owner_recovery_intent(request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE member_intent jsonb;
BEGIN
  IF eb_private.fn_json_object_shape(request,ARRAY['command','projectReference','instanceId','requestId','target','tokenDigest']) IS NOT TRUE
    OR request->>'command' IS DISTINCT FROM 'instance-owner-recovery.issue'
    OR jsonb_typeof(request->'projectReference') IS DISTINCT FROM 'string'
    OR (request->>'projectReference' ~ '^[a-z]{20}$') IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'instanceId') IS NOT TRUE THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  member_intent:=eb_private.fn_instance_member_reset_issue_intent(
    (request-'projectReference'-'instanceId')||jsonb_build_object('command','instance-member-reset.issue'));
  RETURN jsonb_set(request,'{target}',member_intent->'target');
END $function$;

ALTER TABLE eb_private.instance_member_resets
  ADD COLUMN authority_kind text NOT NULL DEFAULT 'member',
  ALTER COLUMN actor_id DROP NOT NULL,
  ALTER COLUMN actor_user_version DROP NOT NULL,
  ALTER COLUMN actor_membership_version DROP NOT NULL,
  ALTER COLUMN actor_credential_generation DROP NOT NULL,
  DROP CONSTRAINT ck_instance_member_resets_distinct,
  DROP CONSTRAINT ck_instance_member_resets_intent,
  ADD CONSTRAINT ck_instance_member_resets_authority CHECK(
    (authority_kind='member' AND actor_id IS NOT NULL AND actor_id<>target_user_id
      AND actor_user_version IS NOT NULL AND actor_membership_version IS NOT NULL AND actor_credential_generation IS NOT NULL)
    OR (authority_kind='management' AND actor_id IS NULL AND actor_user_version IS NULL
      AND actor_membership_version IS NULL AND actor_credential_generation IS NULL)),
  ADD CONSTRAINT ck_instance_member_resets_intent CHECK(
    intent=CASE authority_kind WHEN 'member' THEN eb_private.fn_instance_member_reset_issue_intent(intent)
      WHEN 'management' THEN eb_private.fn_instance_owner_recovery_intent(intent) END
    AND intent->>'requestId'=request_id::text AND intent#>>'{target,userId}'=target_user_id::text
    AND intent->>'tokenDigest'=token_digest
    AND (authority_kind='member' OR intent->>'instanceId'=instance_id::text));
CREATE UNIQUE INDEX idx_instance_owner_recovery_request ON eb_private.instance_member_resets(instance_id,request_id)
  WHERE authority_kind='management';

CREATE OR REPLACE FUNCTION eb_private.fn_instance_member_reset_issue_receipt(reset_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
  SELECT (intent-'tokenDigest')||jsonb_build_object('resetId',id,'actorId',actor_id,'instanceId',instance_id,
    'issuedAt',to_char(issued_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'expiresAt',to_char(expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'scopeRevision',scope_revision)
  FROM eb_private.instance_member_resets WHERE id=reset_id AND authority_kind='member';
$function$;

CREATE FUNCTION eb_private.fn_instance_owner_recovery_receipt(reset_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
  SELECT (intent-'tokenDigest')||jsonb_build_object('resetId',id,
    'issuedAt',to_char(issued_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'expiresAt',to_char(expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'scopeRevision',scope_revision)
  FROM eb_private.instance_member_resets WHERE id=reset_id AND authority_kind='management';
$function$;

CREATE FUNCTION public.fn_instance_owner_recovery_lookup(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE instance uuid;address text;matches jsonb;result jsonb;target jsonb;
BEGIN
  IF eb_private.fn_json_object_shape(request,ARRAY['command','projectReference','requestId','email']) IS NOT TRUE
    OR request->>'command' IS DISTINCT FROM 'instance-owner-recovery.lookup'
    OR jsonb_typeof(request->'projectReference') IS DISTINCT FROM 'string'
    OR (request->>'projectReference' ~ '^[a-z]{20}$') IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'requestId') IS NOT TRUE
    OR jsonb_typeof(request->'email') IS DISTINCT FROM 'string' OR length(request->>'email')>254
    OR request->>'email' IS DISTINCT FROM lower(btrim(request->>'email'))
    OR (request->>'email' ~ $email$^([a-z0-9_'+-]+\.)*[a-z0-9_'+-]*[a-z0-9_+-]@([a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$$email$) IS NOT TRUE THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  address:=request->>'email';
  SELECT instance_id INTO STRICT instance FROM eb_private.identity_state WHERE singleton;
  SELECT coalesce(jsonb_agg(value),'[]'::jsonb) INTO matches FROM (
    SELECT jsonb_build_object('userId',u.id,'userVersion',u.version,'membershipVersion',m.version,
      'email',address,'eligible',m.role='administrator' AND eb_private.fn_identity_active(u.id)) AS value
    FROM public.users u JOIN public.instance_members m ON m.user_id=u.id
    WHERE lower(u.email)=address ORDER BY u.id LIMIT 2
  ) selected;
  result:=request||jsonb_build_object('instanceId',instance);
  IF jsonb_array_length(matches)=0 THEN RETURN result||jsonb_build_object('status','not-found');END IF;
  IF jsonb_array_length(matches)>1 THEN RETURN result||jsonb_build_object('status','ambiguous');END IF;
  target:=matches->0;
  IF target->'eligible' IS DISTINCT FROM 'true'::jsonb THEN
    RETURN result||jsonb_build_object('status','ineligible');END IF;
  RETURN result||jsonb_build_object('status','found','target',target-'eligible');
END $function$;

CREATE FUNCTION public.fn_instance_owner_recovery_issue(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE instance uuid;normalized jsonb;prior eb_private.instance_member_resets%ROWTYPE;
  target record;written_at timestamptz;revision bigint;reset_id uuid;
BEGIN
  PERFORM eb_private.fn_lock_identity();
  normalized:=eb_private.fn_instance_owner_recovery_intent(request);
  SELECT instance_id INTO STRICT instance FROM eb_private.identity_state WHERE singleton;
  IF normalized->>'instanceId' IS DISTINCT FROM instance::text THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  SELECT * INTO prior FROM eb_private.instance_member_resets
    WHERE authority_kind='management' AND instance_id=instance AND request_id=(normalized->>'requestId')::uuid;
  IF FOUND THEN
    IF prior.intent<>normalized THEN RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
    -- Replaying exact history never renews, reactivates or reauthorizes a grant.
    RETURN eb_private.fn_instance_owner_recovery_receipt(prior.id);
  END IF;
  written_at:=date_trunc('milliseconds',clock_timestamp());
  SELECT u.version AS user_version,m.version AS membership_version,g.generation INTO target
    FROM public.users u JOIN public.instance_members m ON m.user_id=u.id
    JOIN auth.users a ON a.id=u.id JOIN eb_private.instance_credential_generations g ON g.user_id=u.id
    WHERE u.id=(normalized#>>'{target,userId}')::uuid AND m.role='administrator'
      AND lower(u.email)=normalized#>>'{target,email}' AND u.disabled_at IS NULL AND a.deleted_at IS NULL
      AND (a.banned_until IS NULL OR a.banned_until<=written_at);
  IF NOT FOUND OR (SELECT count(*) FROM (SELECT 1 FROM public.users u JOIN public.instance_members m ON m.user_id=u.id
    WHERE lower(u.email)=normalized#>>'{target,email}' LIMIT 2) matches)<>1 THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  IF target.user_version<>(normalized#>>'{target,userVersion}')::bigint
    OR target.membership_version<>(normalized#>>'{target,membershipVersion}')::bigint THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
  IF EXISTS(SELECT 1 FROM eb_private.instance_member_resets WHERE token_digest=normalized->>'tokenDigest') THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
  UPDATE eb_private.instance_member_resets SET state='superseded',retired_at=greatest(issued_at,written_at)
    WHERE target_user_id=(normalized#>>'{target,userId}')::uuid AND state='active';
  -- Notify the target's personal scope without attributing the Management action to an app actor.
  revision:=eb_private.fn_invitation_preferences_changed((normalized#>>'{target,userId}')::uuid,(normalized->>'requestId')::uuid);
  INSERT INTO eb_private.instance_member_resets(authority_kind,request_id,instance_id,target_user_id,intent,
    token_digest,target_credential_generation,issued_at,expires_at,scope_revision)
    VALUES('management',(normalized->>'requestId')::uuid,instance,(normalized#>>'{target,userId}')::uuid,
      normalized,normalized->>'tokenDigest',target.generation,written_at,written_at+interval '30 minutes',revision)
    RETURNING id INTO reset_id;
  RETURN eb_private.fn_instance_owner_recovery_receipt(reset_id);
END $function$;

CREATE FUNCTION public.fn_instance_owner_recovery_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE instance uuid;normalized jsonb;prior eb_private.instance_member_resets%ROWTYPE;
BEGIN
  normalized:=eb_private.fn_instance_owner_recovery_intent(request);
  SELECT instance_id INTO STRICT instance FROM eb_private.identity_state WHERE singleton;
  IF normalized->>'instanceId' IS DISTINCT FROM instance::text THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  SELECT * INTO prior FROM eb_private.instance_member_resets
    WHERE authority_kind='management' AND instance_id=instance AND request_id=(normalized->>'requestId')::uuid;
  IF NOT FOUND THEN RETURN 'null'::jsonb;END IF;
  IF prior.intent<>normalized THEN RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
  RETURN eb_private.fn_instance_owner_recovery_receipt(prior.id);
END $function$;

-- Both reservation and the final credential transaction use this one current-authority fence.
CREATE OR REPLACE FUNCTION eb_private.fn_instance_member_reset_authorized(target_reset uuid,target_generation bigint,checked_at timestamptz)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
  SELECT EXISTS(SELECT 1 FROM eb_private.instance_member_resets r
    JOIN eb_private.identity_state i ON i.singleton AND i.instance_id=r.instance_id
    JOIN public.users target ON target.id=r.target_user_id
    JOIN public.instance_members target_member ON target_member.user_id=target.id
    JOIN auth.users target_auth ON target_auth.id=target.id
    JOIN eb_private.instance_credential_generations current_generation ON current_generation.user_id=target.id
    WHERE r.id=target_reset AND r.state='active' AND checked_at>=r.issued_at AND checked_at<r.expires_at
      AND target.version=(r.intent#>>'{target,userVersion}')::bigint AND target.disabled_at IS NULL
      AND target_member.version=(r.intent#>>'{target,membershipVersion}')::bigint
      AND lower(target.email)=r.intent#>>'{target,email}' AND current_generation.generation=target_generation
      AND target_auth.deleted_at IS NULL AND (target_auth.banned_until IS NULL OR target_auth.banned_until<=checked_at)
      AND (SELECT count(*) FROM (SELECT 1 FROM public.users u JOIN public.instance_members m ON m.user_id=u.id
        WHERE lower(u.email)=r.intent#>>'{target,email}' LIMIT 2) matches)=1
      AND ((r.authority_kind='management' AND target_member.role='administrator')
        OR (r.authority_kind='member' AND target_member.role='member' AND EXISTS(
          SELECT 1 FROM public.users issuer JOIN public.instance_members issuer_member ON issuer_member.user_id=issuer.id
            JOIN auth.users issuer_auth ON issuer_auth.id=issuer.id
            JOIN eb_private.instance_credential_generations issuer_generation ON issuer_generation.user_id=issuer.id
          WHERE issuer.id=r.actor_id AND issuer.version=r.actor_user_version AND issuer.disabled_at IS NULL
            AND issuer_member.role='administrator' AND issuer_member.version=r.actor_membership_version
            AND issuer_generation.generation=r.actor_credential_generation AND issuer_auth.deleted_at IS NULL
            AND (issuer_auth.banned_until IS NULL OR issuer_auth.banned_until<=checked_at)))));
$function$;

REVOKE ALL ON FUNCTION eb_private.fn_instance_owner_recovery_intent(jsonb),
  eb_private.fn_instance_owner_recovery_receipt(uuid),public.fn_instance_owner_recovery_lookup(jsonb),
  public.fn_instance_owner_recovery_issue(jsonb),public.fn_instance_owner_recovery_read(jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_instance_owner_recovery_lookup(jsonb),
  public.fn_instance_owner_recovery_issue(jsonb),public.fn_instance_owner_recovery_read(jsonb) TO service_role;

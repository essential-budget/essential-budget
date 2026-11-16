-- Issuance stores a digest and identity fences, never a raw capability or password.
-- Redemption remains unavailable until the protected Auth transaction protocol is installed.
CREATE FUNCTION eb_private.fn_instance_member_reset_issue_intent(request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE target jsonb;
BEGIN
  target:=request->'target';
  IF eb_private.fn_json_object_shape(request,ARRAY['command','requestId','target','tokenDigest']) IS NOT TRUE
    OR request->>'command' IS DISTINCT FROM 'instance-member-reset.issue'
    OR eb_private.fn_json_uuid_valid(request->'requestId') IS NOT TRUE
    OR eb_private.fn_json_object_shape(target,ARRAY['userId','userVersion','membershipVersion','email']) IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(target->'userId') IS NOT TRUE
    OR eb_private.fn_json_integer_valid(target->'userVersion',1,9007199254740991) IS NOT TRUE
    OR eb_private.fn_json_integer_valid(target->'membershipVersion',1,9007199254740991) IS NOT TRUE
    OR jsonb_typeof(target->'email') IS DISTINCT FROM 'string' OR length(target->>'email')>254
    OR target->>'email' IS DISTINCT FROM lower(btrim(target->>'email'))
    OR (target->>'email' ~ $email$^([a-z0-9_'+-]+\.)*[a-z0-9_'+-]*[a-z0-9_+-]@([a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$$email$) IS NOT TRUE
    OR jsonb_typeof(request->'tokenDigest') IS DISTINCT FROM 'string'
    OR (request->>'tokenDigest' ~ '^[a-f0-9]{64}$') IS NOT TRUE THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  target:=jsonb_set(jsonb_set(target,'{userVersion}',to_jsonb((target->>'userVersion')::numeric::bigint)),
    '{membershipVersion}',to_jsonb((target->>'membershipVersion')::numeric::bigint));
  RETURN jsonb_set(request,'{target}',target);
END $function$;

-- Historical originals survive identity removal; current identity is always rechecked separately.
CREATE TABLE eb_private.instance_member_resets (
  id uuid CONSTRAINT idx_instance_member_resets_id PRIMARY KEY DEFAULT public.fn_uuid_v7(),
  actor_id uuid NOT NULL,
  request_id uuid NOT NULL,
  instance_id uuid NOT NULL,
  target_user_id uuid NOT NULL,
  intent jsonb NOT NULL,
  token_digest text NOT NULL CONSTRAINT idx_instance_member_resets_digest UNIQUE,
  actor_user_version public.positive_integer NOT NULL,
  actor_membership_version public.positive_integer NOT NULL,
  actor_credential_generation public.positive_integer NOT NULL,
  target_credential_generation public.positive_integer NOT NULL,
  issued_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  scope_revision public.positive_integer NOT NULL,
  state text NOT NULL DEFAULT 'active',
  retired_at timestamptz,
  CONSTRAINT idx_instance_member_resets_request UNIQUE(actor_id,request_id),
  CONSTRAINT ck_instance_member_resets_distinct CHECK(actor_id<>target_user_id),
  CONSTRAINT ck_instance_member_resets_intent CHECK(intent=eb_private.fn_instance_member_reset_issue_intent(intent)
    AND intent->>'requestId'=request_id::text AND intent#>>'{target,userId}'=target_user_id::text
    AND intent->>'tokenDigest'=token_digest),
  CONSTRAINT ck_instance_member_resets_time CHECK(isfinite(issued_at) AND isfinite(expires_at)
    AND issued_at=date_trunc('milliseconds',issued_at) AND expires_at=issued_at+interval '30 minutes'),
  CONSTRAINT ck_instance_member_resets_state CHECK(state IN ('active','superseded','revoked','consumed')
    AND ((state='active' AND retired_at IS NULL) OR (state<>'active' AND retired_at IS NOT NULL
      AND isfinite(retired_at) AND retired_at>=issued_at)))
);
CREATE UNIQUE INDEX idx_instance_member_resets_active ON eb_private.instance_member_resets(target_user_id) WHERE state='active';
CREATE INDEX idx_instance_member_resets_actor ON eb_private.instance_member_resets(actor_id) WHERE state='active';

CREATE FUNCTION eb_private.fn_instance_member_reset_issue_receipt(reset_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
  SELECT (intent-'tokenDigest')||jsonb_build_object('resetId',id,'actorId',actor_id,'instanceId',instance_id,
    'issuedAt',to_char(issued_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'expiresAt',to_char(expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'scopeRevision',scope_revision)
  FROM eb_private.instance_member_resets WHERE id=reset_id;
$function$;

CREATE FUNCTION public.fn_instance_member_reset_issue(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid;instance uuid;normalized jsonb;fingerprint text;prior public.mutation_receipts%ROWTYPE;
  issuer record;member record;written_at timestamptz;revision bigint;reset_id uuid;result jsonb;
BEGIN
  actor:=eb_private.fn_require_mutation_actor();
  -- Recheck wall-clock session expiry after any wait for the shared identity lock.
  IF NOT EXISTS(SELECT 1 FROM auth.sessions WHERE user_id=actor
    AND id=(NULLIF(current_setting('request.jwt.claims',true),'')::jsonb->>'session_id')::uuid
    AND (not_after IS NULL OR not_after>clock_timestamp())) THEN
    RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE='42501';END IF;
  SELECT u.version AS user_version,m.version AS membership_version,g.generation INTO issuer
    FROM public.users u JOIN public.instance_members m ON m.user_id=u.id
    JOIN auth.users a ON a.id=u.id JOIN eb_private.instance_credential_generations g ON g.user_id=u.id
    WHERE u.id=actor AND m.role='administrator' AND u.disabled_at IS NULL AND a.deleted_at IS NULL
      AND (a.banned_until IS NULL OR a.banned_until<=clock_timestamp());
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  normalized:=eb_private.fn_instance_member_reset_issue_intent(request);
  fingerprint:=encode(sha256(convert_to(normalized::text,'UTF8')),'hex');
  SELECT instance_id INTO STRICT instance FROM eb_private.identity_state WHERE singleton;
  SELECT * INTO prior FROM public.mutation_receipts WHERE actor_id=actor AND request_id=(normalized->>'requestId')::uuid;
  IF FOUND THEN
    IF prior.command<>normalized->>'command' OR prior.input_sha256<>fingerprint THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
    IF prior.result->>'instanceId' IS DISTINCT FROM instance::text THEN
      RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
    -- An immutable historical receipt does not reactivate a retired or expired grant.
    RETURN prior.result;
  END IF;
  IF actor=(normalized#>>'{target,userId}')::uuid THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  SELECT u.version AS user_version,m.version AS membership_version,g.generation INTO member
    FROM public.users u JOIN public.instance_members m ON m.user_id=u.id
    JOIN auth.users a ON a.id=u.id JOIN eb_private.instance_credential_generations g ON g.user_id=u.id
    WHERE u.id=(normalized#>>'{target,userId}')::uuid AND m.role='member'
      AND lower(u.email)=normalized#>>'{target,email}' AND u.disabled_at IS NULL AND a.deleted_at IS NULL
      AND (a.banned_until IS NULL OR a.banned_until<=clock_timestamp());
  IF NOT FOUND OR (SELECT count(*) FROM (SELECT 1 FROM public.users u JOIN public.instance_members m ON m.user_id=u.id
    WHERE lower(u.email)=normalized#>>'{target,email}' LIMIT 2) matches)<>1 THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  IF member.user_version<>(normalized#>>'{target,userVersion}')::bigint
    OR member.membership_version<>(normalized#>>'{target,membershipVersion}')::bigint THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
  -- A capability digest cannot be reused for a different issuance or a renewed lifetime.
  IF EXISTS(SELECT 1 FROM eb_private.instance_member_resets WHERE token_digest=normalized->>'tokenDigest') THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
  written_at:=date_trunc('milliseconds',clock_timestamp());
  UPDATE eb_private.instance_member_resets SET state='superseded',retired_at=greatest(issued_at,written_at)
    WHERE target_user_id=(normalized#>>'{target,userId}')::uuid AND state='active';
  revision:=eb_private.fn_invitation_preferences_changed(actor,(normalized->>'requestId')::uuid);
  INSERT INTO eb_private.instance_member_resets(actor_id,request_id,instance_id,target_user_id,intent,token_digest,
    actor_user_version,actor_membership_version,actor_credential_generation,target_credential_generation,
    issued_at,expires_at,scope_revision)
    VALUES(actor,(normalized->>'requestId')::uuid,instance,(normalized#>>'{target,userId}')::uuid,normalized,
      normalized->>'tokenDigest',issuer.user_version,issuer.membership_version,issuer.generation,member.generation,
      written_at,written_at+interval '30 minutes',revision) RETURNING id INTO reset_id;
  result:=eb_private.fn_instance_member_reset_issue_receipt(reset_id);
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,(normalized->>'requestId')::uuid,'personal',actor,normalized->>'command',fingerprint,result,revision,written_at);
  RETURN result;
END $function$;

CREATE FUNCTION public.fn_instance_member_reset_issue_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid;normalized jsonb;prior public.mutation_receipts%ROWTYPE;instance uuid;
BEGIN
  actor:=eb_private.fn_current_actor();
  IF actor IS NULL THEN RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE='42501';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor AND role='administrator') THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  normalized:=eb_private.fn_instance_member_reset_issue_intent(request);
  SELECT * INTO prior FROM public.mutation_receipts WHERE actor_id=actor AND request_id=(normalized->>'requestId')::uuid;
  IF NOT FOUND THEN RETURN 'null'::jsonb;END IF;
  IF prior.command<>normalized->>'command'
    OR prior.input_sha256<>encode(sha256(convert_to(normalized::text,'UTF8')),'hex') THEN
    RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
  SELECT instance_id INTO STRICT instance FROM eb_private.identity_state WHERE singleton;
  IF prior.result->>'instanceId' IS DISTINCT FROM instance::text THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  RETURN prior.result;
END $function$;

-- Retire original authority permanently on identity or membership changes, including
-- revoke/restore sequences whose final values happen to match the original selection.
CREATE FUNCTION eb_private.fn_retire_instance_member_reset_identity() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE target uuid;changed boolean;
BEGIN
  IF TG_TABLE_NAME='instance_members' THEN
    target:=OLD.user_id;
    changed:=TG_OP='DELETE' OR (NEW.role,NEW.version) IS DISTINCT FROM (OLD.role,OLD.version);
  ELSIF TG_TABLE_SCHEMA='auth' THEN
    target:=OLD.id;
    changed:=TG_OP='DELETE' OR (NEW.banned_until,NEW.deleted_at) IS DISTINCT FROM (OLD.banned_until,OLD.deleted_at);
  ELSE
    target:=OLD.id;
    changed:=TG_OP='DELETE' OR (NEW.email,NEW.disabled_at,NEW.version) IS DISTINCT FROM (OLD.email,OLD.disabled_at,OLD.version);
  END IF;
  IF changed THEN
    PERFORM eb_private.fn_lock_identity();
    UPDATE eb_private.instance_member_resets SET state='revoked',retired_at=greatest(issued_at,date_trunc('milliseconds',clock_timestamp()))
      WHERE state='active' AND (actor_id=target OR target_user_id=target);
  END IF;
  RETURN NULL;
END $function$;
CREATE TRIGGER tr_users_02_version_lock BEFORE UPDATE OF version ON public.users
  FOR EACH STATEMENT EXECUTE FUNCTION eb_private.fn_lock_identity_statement();
CREATE TRIGGER tr_reset_grants_user_lifecycle AFTER UPDATE OF email,disabled_at,version OR DELETE ON public.users
  FOR EACH ROW EXECUTE FUNCTION eb_private.fn_retire_instance_member_reset_identity();
CREATE TRIGGER tr_reset_grants_membership AFTER UPDATE OF role,version OR DELETE ON public.instance_members
  FOR EACH ROW EXECUTE FUNCTION eb_private.fn_retire_instance_member_reset_identity();
CREATE TRIGGER tr_reset_grants_auth_lifecycle AFTER UPDATE OF banned_until,deleted_at OR DELETE ON auth.users
  FOR EACH ROW EXECUTE FUNCTION eb_private.fn_retire_instance_member_reset_identity();

-- Credential retirement runs at commit, against the final counter. A later Auth-fence
-- migration must compose the matching reset's atomic consumption before retiring others.
CREATE FUNCTION eb_private.fn_retire_instance_member_reset_credential() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE current_generation bigint;
BEGIN
  PERFORM eb_private.fn_lock_identity();
  SELECT generation INTO STRICT current_generation FROM eb_private.instance_credential_generations WHERE user_id=NEW.user_id;
  UPDATE eb_private.instance_member_resets SET state='revoked',retired_at=greatest(issued_at,date_trunc('milliseconds',clock_timestamp()))
    WHERE state='active' AND ((actor_id=NEW.user_id AND actor_credential_generation<>current_generation)
      OR (target_user_id=NEW.user_id AND target_credential_generation<>current_generation));
  RETURN NULL;
END $function$;
CREATE CONSTRAINT TRIGGER tr_reset_grants_credential AFTER UPDATE ON eb_private.instance_credential_generations
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION eb_private.fn_retire_instance_member_reset_credential();

REVOKE ALL ON eb_private.instance_member_resets FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION eb_private.fn_instance_member_reset_issue_intent(jsonb),
  eb_private.fn_instance_member_reset_issue_receipt(uuid),public.fn_instance_member_reset_issue(jsonb),
  public.fn_instance_member_reset_issue_read(jsonb),eb_private.fn_retire_instance_member_reset_identity(),
  eb_private.fn_retire_instance_member_reset_credential() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_instance_member_reset_issue(jsonb),public.fn_instance_member_reset_issue_read(jsonb) TO authenticated;

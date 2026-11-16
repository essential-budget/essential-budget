-- Private transaction protocol. No credential-dispatch or public execution endpoint.
-- Supported Auth runtime validation remains required before enabling reset execution.
LOCK TABLE auth.users,auth.sessions IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE eb_private.instance_credential_statements (
  transaction_id bigint NOT NULL,
  user_id uuid NOT NULL,
  prior_generation public.positive_integer NOT NULL,
  changes integer NOT NULL DEFAULT 1,
  logout_seen boolean NOT NULL DEFAULT false,
  CONSTRAINT idx_instance_credential_statements_original PRIMARY KEY(transaction_id,user_id),
  CONSTRAINT ck_instance_credential_statements_count CHECK(changes>0)
);

CREATE FUNCTION eb_private.fn_observe_instance_credential_statement() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE generation_value bigint;
BEGIN
  SELECT generation INTO STRICT generation_value FROM eb_private.instance_credential_generations WHERE user_id=OLD.id;
  INSERT INTO eb_private.instance_credential_statements(transaction_id,user_id,prior_generation)
    VALUES(txid_current(),OLD.id,generation_value)
    ON CONFLICT(transaction_id,user_id) DO UPDATE SET changes=eb_private.instance_credential_statements.changes+1;
  RETURN NEW;
END $function$;
CREATE TRIGGER tr_auth_credential_statement BEFORE UPDATE OF encrypted_password ON auth.users
  FOR EACH ROW WHEN (OLD.encrypted_password IS DISTINCT FROM NEW.encrypted_password)
  EXECUTE FUNCTION eb_private.fn_observe_instance_credential_statement();

-- Statement observation includes zero-row logout. It does not depend on optional audit logs.
CREATE FUNCTION eb_private.fn_observe_instance_credential_logout() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
BEGIN
  UPDATE eb_private.instance_credential_statements SET logout_seen=true WHERE transaction_id=txid_current();
  RETURN NULL;
END $function$;
CREATE TRIGGER tr_auth_credential_logout AFTER DELETE ON auth.sessions
  FOR EACH STATEMENT EXECUTE FUNCTION eb_private.fn_observe_instance_credential_logout();

-- Caller supplies only an internally observed generation and wall-clock instant.
CREATE FUNCTION eb_private.fn_instance_member_reset_authorized(target_reset uuid,target_generation bigint,checked_at timestamptz)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
  SELECT EXISTS(SELECT 1 FROM eb_private.instance_member_resets r
    JOIN eb_private.identity_state i ON i.singleton AND i.instance_id=r.instance_id
    JOIN public.users issuer ON issuer.id=r.actor_id
    JOIN public.instance_members issuer_member ON issuer_member.user_id=issuer.id
    JOIN auth.users issuer_auth ON issuer_auth.id=issuer.id
    JOIN eb_private.instance_credential_generations issuer_generation ON issuer_generation.user_id=issuer.id
    JOIN public.users target ON target.id=r.target_user_id
    JOIN public.instance_members target_member ON target_member.user_id=target.id
    JOIN auth.users target_auth ON target_auth.id=target.id
    JOIN eb_private.instance_credential_generations current_generation ON current_generation.user_id=target.id
    WHERE r.id=target_reset AND r.state='active' AND checked_at>=r.issued_at AND checked_at<r.expires_at
      AND issuer.version=r.actor_user_version AND issuer.disabled_at IS NULL
      AND issuer_member.role='administrator' AND issuer_member.version=r.actor_membership_version
      AND issuer_generation.generation=r.actor_credential_generation AND issuer_auth.deleted_at IS NULL
      AND (issuer_auth.banned_until IS NULL OR issuer_auth.banned_until<=checked_at)
      AND target.version=(r.intent#>>'{target,userVersion}')::bigint AND target.disabled_at IS NULL
      AND target_member.role='member' AND target_member.version=(r.intent#>>'{target,membershipVersion}')::bigint
      AND lower(target.email)=r.intent#>>'{target,email}' AND current_generation.generation=target_generation
      AND target_auth.deleted_at IS NULL AND (target_auth.banned_until IS NULL OR target_auth.banned_until<=checked_at)
      AND (SELECT count(*) FROM (SELECT 1 FROM public.users u JOIN public.instance_members m ON m.user_id=u.id
        WHERE lower(u.email)=r.intent#>>'{target,email}' LIMIT 2) matches)=1);
$function$;

CREATE OR REPLACE FUNCTION eb_private.fn_instance_member_reset_attempt_reserve(request jsonb) RETURNS jsonb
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
  IF NOT eb_private.fn_instance_member_reset_authorized(grant_value.id,grant_value.target_credential_generation,written_at) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  INSERT INTO eb_private.instance_member_reset_attempts(reset_id,request_id,attempted_at)
    VALUES(grant_value.id,original_request,written_at) RETURNING * INTO attempt;
  RETURN jsonb_build_object('dispatch',true,'attemptToken',attempt.attempt_token,
    'outcome',eb_private.fn_instance_member_reset_attempt_outcome(grant_value.id,original_request));
END $function$;

CREATE FUNCTION eb_private.fn_finalize_instance_credential(target_user uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE pending eb_private.instance_credential_statements%ROWTYPE;marker jsonb;has_pending boolean;
  grant_value eb_private.instance_member_resets%ROWTYPE;attempt eb_private.instance_member_reset_attempts%ROWTYPE;
  session_deadline timestamptz;written_at timestamptz;
BEGIN
  PERFORM eb_private.fn_lock_identity();
  SELECT * INTO pending FROM eb_private.instance_credential_statements
    WHERE transaction_id=txid_current() AND user_id=target_user FOR UPDATE;
  has_pending:=FOUND;
  SELECT raw_app_meta_data->'eb_instance_member_reset' INTO marker FROM auth.users WHERE id=target_user;
  IF NOT has_pending THEN
    IF marker IS NOT NULL THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
    RETURN;
  END IF;
  -- Multiple maintenance writes still retire older generations. Protected reset and
  -- self-update transactions must each contain exactly one credential change.
  IF pending.changes<>1 AND (marker IS NOT NULL OR pending.logout_seen) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  IF marker IS NULL THEN
    IF pending.logout_seen THEN
      BEGIN
        SELECT s.not_after INTO STRICT session_deadline FROM auth.sessions s
          JOIN auth.users a ON a.id=s.user_id JOIN public.users u ON u.id=a.id
          WHERE s.user_id=target_user AND a.deleted_at IS NULL AND u.disabled_at IS NULL
            AND (a.banned_until IS NULL OR a.banned_until<=clock_timestamp()) FOR SHARE OF s;
      EXCEPTION WHEN no_data_found OR too_many_rows THEN
        RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';
      END;
      IF session_deadline IS NOT NULL AND session_deadline<=clock_timestamp() THEN
        RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
    END IF;
  ELSE
    IF eb_private.fn_json_object_shape(marker,ARRAY['resetId','requestId','attemptToken']) IS NOT TRUE
      OR eb_private.fn_json_uuid_valid(marker->'resetId') IS NOT TRUE
      OR eb_private.fn_json_uuid_valid(marker->'requestId') IS NOT TRUE
      OR eb_private.fn_json_uuid_valid(marker->'attemptToken') IS NOT TRUE THEN
      RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
    SELECT * INTO grant_value FROM eb_private.instance_member_resets
      WHERE id=(marker->>'resetId')::uuid AND target_user_id=target_user FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
    SELECT * INTO attempt FROM eb_private.instance_member_reset_attempts WHERE reset_id=grant_value.id
      AND request_id=(marker->>'requestId')::uuid AND attempt_token=(marker->>'attemptToken')::uuid FOR UPDATE;
    IF NOT FOUND OR attempt.state<>'attempting' OR pending.prior_generation<>grant_value.target_credential_generation
      OR NOT pending.logout_seen OR EXISTS(SELECT 1 FROM auth.sessions WHERE user_id=target_user) THEN
      RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
    written_at:=date_trunc('milliseconds',clock_timestamp());
    IF NOT eb_private.fn_instance_member_reset_authorized(grant_value.id,pending.prior_generation+1,written_at)
      OR written_at<attempt.attempted_at THEN
      RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
    UPDATE eb_private.instance_member_reset_attempts SET state='committed',completed_at=written_at
      WHERE reset_id=grant_value.id;
    UPDATE eb_private.instance_member_resets SET state='consumed',retired_at=written_at WHERE id=grant_value.id;
    -- Immediate constraint evaluation may re-enter through metadata cleanup.
    DELETE FROM eb_private.instance_credential_statements WHERE transaction_id=txid_current() AND user_id=target_user;
    UPDATE auth.users SET raw_app_meta_data=raw_app_meta_data-'eb_instance_member_reset' WHERE id=target_user;
  END IF;
  DELETE FROM eb_private.instance_credential_statements WHERE transaction_id=txid_current() AND user_id=target_user;
END $function$;

-- Generation events are queued before the final Auth metadata update. Inspect the final
-- transaction state and consume the matching reset before retiring every other stale grant.
CREATE OR REPLACE FUNCTION eb_private.fn_retire_instance_member_reset_credential() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE current_generation bigint;
BEGIN
  PERFORM eb_private.fn_finalize_instance_credential(NEW.user_id);
  SELECT generation INTO STRICT current_generation FROM eb_private.instance_credential_generations WHERE user_id=NEW.user_id;
  UPDATE eb_private.instance_member_resets SET state='revoked',retired_at=greatest(issued_at,date_trunc('milliseconds',clock_timestamp()))
    WHERE state='active' AND ((actor_id=NEW.user_id AND actor_credential_generation<>current_generation)
      OR (target_user_id=NEW.user_id AND target_credential_generation<>current_generation));
  RETURN NULL;
END $function$;

CREATE FUNCTION eb_private.fn_check_instance_reset_metadata() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
BEGIN
  PERFORM eb_private.fn_finalize_instance_credential(NEW.id);
  RETURN NULL;
END $function$;
CREATE CONSTRAINT TRIGGER tr_auth_reset_metadata_insert AFTER INSERT ON auth.users
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.raw_app_meta_data ? 'eb_instance_member_reset')
  EXECUTE FUNCTION eb_private.fn_check_instance_reset_metadata();
CREATE CONSTRAINT TRIGGER tr_auth_reset_metadata_update AFTER UPDATE OF raw_app_meta_data ON auth.users
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  EXECUTE FUNCTION eb_private.fn_check_instance_reset_metadata();

CREATE FUNCTION eb_private.fn_instance_member_reset_attempt_refuse(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE original_reset uuid;original_request uuid;attempt eb_private.instance_member_reset_attempts%ROWTYPE;
BEGIN
  PERFORM eb_private.fn_lock_identity();
  original_reset:=eb_private.fn_require_instance_member_reset_original(request);
  original_request:=(request->>'requestId')::uuid;
  SELECT * INTO attempt FROM eb_private.instance_member_reset_attempts
    WHERE reset_id=original_reset AND request_id=original_request FOR UPDATE;
  IF FOUND AND attempt.state='attempting' THEN
    UPDATE eb_private.instance_member_reset_attempts SET state='refused',
      completed_at=greatest(attempted_at,date_trunc('milliseconds',clock_timestamp())) WHERE reset_id=original_reset;
  END IF;
  RETURN eb_private.fn_instance_member_reset_attempt_outcome(original_reset,original_request);
END $function$;

REVOKE ALL ON eb_private.instance_credential_statements FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION eb_private.fn_observe_instance_credential_statement(),
  eb_private.fn_observe_instance_credential_logout(),eb_private.fn_instance_member_reset_authorized(uuid,bigint,timestamptz),
  eb_private.fn_finalize_instance_credential(uuid),eb_private.fn_retire_instance_member_reset_credential(),
  eb_private.fn_check_instance_reset_metadata(),eb_private.fn_instance_member_reset_attempt_refuse(jsonb)
  FROM PUBLIC,anon,authenticated,service_role;

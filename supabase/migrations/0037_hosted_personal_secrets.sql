-- Hosted-only personal provider credentials. No credential is a migration input.
DO $vault_required$
BEGIN
  IF to_regprocedure('vault.create_secret(text,text,text,uuid)') IS NULL
    OR to_regprocedure('vault.update_secret(uuid,text,text,text,uuid)') IS NULL
    OR to_regclass('vault.decrypted_secrets') IS NULL
    OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticator') THEN
    RAISE EXCEPTION 'EB_VAULT_UNAVAILABLE' USING ERRCODE='55000';
  END IF;
END $vault_required$;

-- Managed Vault grants are owned by the hosted administrator. The service role
-- is a trusted backend principal with direct Vault access; it is not a client
-- security boundary. Require the intended roles and reviewed helper surface.
-- Application services use the actor-bound wrappers below, never raw lookup.
DO $vault_grants$
BEGIN
  IF EXISTS (SELECT 1 FROM unnest(ARRAY['anon','authenticated']) AS role_name
    WHERE has_schema_privilege(role_name,'vault','USAGE,CREATE'))
    OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      CROSS JOIN unnest(ARRAY['anon','authenticated']) AS role_name
      WHERE n.nspname='vault' AND c.relkind IN ('r','p','v','m','f') AND
        (has_table_privilege(role_name,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        OR has_any_column_privilege(role_name,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')))
    OR EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      CROSS JOIN unnest(ARRAY['anon','authenticated']) AS role_name
      WHERE n.nspname='vault' AND has_function_privilege(role_name,p.oid,'EXECUTE'))
    OR NOT has_schema_privilege('service_role','vault','USAGE')
    OR has_schema_privilege('service_role','vault','CREATE')
    OR EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='vault' AND has_function_privilege('service_role',p.oid,'EXECUTE')
        AND p.oid::regprocedure::text NOT IN ('vault.create_secret(text,text,text,uuid)',
          'vault.update_secret(uuid,text,text,text,uuid)',
          'vault._crypto_aead_det_decrypt(bytea,bytea,bigint,bytea,bytea)')) THEN
    RAISE EXCEPTION 'EB_VAULT_GRANTS_UNAVAILABLE' USING ERRCODE='55000';
  END IF;
END $vault_grants$;
ALTER ROLE service_role SET log_parameter_max_length_on_error=0;
-- PostgREST does not apply this privileged request-role setting itself. The
-- login role config takes effect on NEW connections. Automated setup must
-- refresh the REST pool before enabling credentials, then prove readiness.
-- Migration SQL never terminates existing connections.
ALTER ROLE service_role SET auto_explain.log_min_duration=-1;
ALTER ROLE authenticator SET auto_explain.log_min_duration=-1;
NOTIFY pgrst, 'reload config';

CREATE TABLE eb_private.personal_secret_bindings (
  owner_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('openai','anthropic','gemini')),
  vault_id uuid NOT NULL UNIQUE REFERENCES vault.secrets(id),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds',clock_timestamp()),
  PRIMARY KEY(owner_user_id,provider)
);
CREATE TABLE eb_private.personal_secret_authorizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES auth.sessions(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('openai','anthropic','gemini')),
  operation text NOT NULL CHECK (operation IN ('store','remove','use')),
  expires_at timestamptz NOT NULL
);
CREATE INDEX idx_personal_secret_authorizations_expiry ON eb_private.personal_secret_authorizations(expires_at,id);
CREATE INDEX idx_personal_secret_authorizations_actor ON eb_private.personal_secret_authorizations(actor_id,expires_at);
CREATE INDEX idx_personal_secret_authorizations_session ON eb_private.personal_secret_authorizations(session_id);

CREATE FUNCTION eb_private.fn_secret_provider(input jsonb) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog
AS $function$
BEGIN
  IF jsonb_typeof(input) IS DISTINCT FROM 'string' OR (input #>> '{}') NOT IN ('openai','anthropic','gemini') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';
  END IF;
  RETURN input #>> '{}';
END $function$;

-- A preflight must run before a service sends credential parameters. Check the
-- same request settings again inside each wrapper. No privileged SET is assumed.
CREATE FUNCTION eb_private.fn_secret_logging_safe() RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog
AS $function$
  SELECT current_setting('log_parameter_max_length_on_error')='0'
    AND current_setting('log_statement') IN ('none','ddl')
    AND current_setting('log_min_duration_statement')='-1'
    AND current_setting('log_min_duration_sample')='-1'
    AND current_setting('log_transaction_sample_rate')='0'
    AND COALESCE(current_setting('pgaudit.log',true),'none')='none'
    AND COALESCE(current_setting('pgaudit.log_parameter',true),'off')='off'
    AND COALESCE(current_setting('auto_explain.log_min_duration',true),'-1')='-1';
$function$;
CREATE FUNCTION public.fn_secret_service_ready() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
  SELECT eb_private.fn_secret_logging_safe();
$function$;

CREATE FUNCTION eb_private.fn_personal_secret_status(actor uuid, selected_provider text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog
AS $function$
  SELECT jsonb_build_object('provider',selected_provider,'configured',binding.vault_id IS NOT NULL,
    'updatedAt',to_char(binding.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
  FROM (SELECT 1) AS singleton LEFT JOIN eb_private.personal_secret_bindings binding
    ON binding.owner_user_id=actor AND binding.provider=selected_provider;
$function$;
CREATE FUNCTION public.fn_personal_secret_status(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE actor uuid; selected_provider text;
BEGIN
  actor := eb_private.fn_require_mutation_actor();
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['provider']) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  selected_provider := eb_private.fn_secret_provider(request->'provider');
  RETURN eb_private.fn_personal_secret_status(actor,selected_provider);
END $function$;
CREATE FUNCTION public.fn_personal_secret_authorize(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE actor uuid; session uuid; selected_provider text; action text; secret_authorization uuid; expires timestamptz;
BEGIN
  actor := eb_private.fn_require_mutation_actor();
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['provider','operation']) OR jsonb_typeof(request->'operation') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  selected_provider := eb_private.fn_secret_provider(request->'provider');
  action := request->>'operation';
  IF action NOT IN ('store','remove','use') THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  -- fn_current_actor already validated this actual hosted session and subject.
  session := (current_setting('request.jwt.claims')::jsonb->>'session_id')::uuid;
  DELETE FROM eb_private.personal_secret_authorizations WHERE id IN (
    SELECT id FROM eb_private.personal_secret_authorizations WHERE actor_id=actor AND expires_at<=clock_timestamp()
      ORDER BY expires_at,id LIMIT 100);
  expires := date_trunc('milliseconds',clock_timestamp())+interval '1 minute';
  INSERT INTO eb_private.personal_secret_authorizations(actor_id,session_id,provider,operation,expires_at)
    VALUES(actor,session,selected_provider,action,expires) RETURNING id INTO secret_authorization;
  RETURN jsonb_build_object('authorizationId',secret_authorization,'provider',selected_provider,'operation',action,
    'expiresAt',to_char(expires AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
END $function$;
CREATE FUNCTION eb_private.fn_take_secret_authorization(input jsonb, action text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE secret_authorization eb_private.personal_secret_authorizations%ROWTYPE;
BEGIN
  IF NOT eb_private.fn_secret_logging_safe() THEN RAISE EXCEPTION 'EB_SECRET_LOGGING_UNSAFE' USING ERRCODE='55000'; END IF;
  PERFORM eb_private.fn_lock_identity();
  IF NOT eb_private.fn_json_uuid_valid(input) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  SELECT * INTO secret_authorization FROM eb_private.personal_secret_authorizations WHERE id=(input #>> '{}')::uuid FOR UPDATE;
  IF NOT FOUND OR secret_authorization.operation IS DISTINCT FROM action OR secret_authorization.expires_at<=clock_timestamp()
    OR NOT eb_private.fn_identity_active(secret_authorization.actor_id)
    OR NOT EXISTS (SELECT 1 FROM public.instance_members WHERE user_id=secret_authorization.actor_id)
    OR NOT EXISTS (SELECT 1 FROM auth.sessions WHERE id=secret_authorization.session_id AND user_id=secret_authorization.actor_id
      AND (not_after IS NULL OR not_after>clock_timestamp())) THEN
    RAISE EXCEPTION 'EB_SECRET_AUTHORIZATION' USING ERRCODE='42501';
  END IF;
  DELETE FROM eb_private.personal_secret_authorizations WHERE id=secret_authorization.id;
  RETURN jsonb_build_object('actorId',secret_authorization.actor_id,'provider',secret_authorization.provider);
END $function$;

CREATE FUNCTION public.fn_personal_secret_store(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE secret_authorization jsonb; actor uuid; selected_provider text; target uuid; value text;
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['authorizationId','value']) OR jsonb_typeof(request->'value') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  value := request->>'value';
  IF octet_length(value) NOT BETWEEN 1 AND 8192 OR value ~ '[^!-~]' THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  secret_authorization := eb_private.fn_take_secret_authorization(request->'authorizationId','store');
  actor := (secret_authorization->>'actorId')::uuid; selected_provider := secret_authorization->>'provider';
  SELECT vault_id INTO target FROM eb_private.personal_secret_bindings WHERE owner_user_id=actor AND provider=selected_provider FOR UPDATE;
  IF target IS NULL THEN
    -- The installed creation helper first INSERTs its input, so that input must
    -- never be a credential. The reviewed update helper encrypts before writing.
    target := vault.create_secret('pending-secret',NULL,'');
  END IF;
  BEGIN
    PERFORM vault.update_secret(target,value);
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'EB_SECRET_UNAVAILABLE' USING ERRCODE='55000';
  END;
  INSERT INTO eb_private.personal_secret_bindings(owner_user_id,provider,vault_id,updated_at)
    VALUES(actor,selected_provider,target,date_trunc('milliseconds',clock_timestamp()))
    ON CONFLICT(owner_user_id,provider) DO UPDATE SET updated_at=EXCLUDED.updated_at;
  RETURN eb_private.fn_personal_secret_status(actor,selected_provider);
END $function$;
CREATE FUNCTION public.fn_personal_secret_use(request jsonb) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE secret_authorization jsonb; target uuid; value text;
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['authorizationId']) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  secret_authorization := eb_private.fn_take_secret_authorization(request->'authorizationId','use');
  SELECT vault_id INTO target FROM eb_private.personal_secret_bindings
    WHERE owner_user_id=(secret_authorization->>'actorId')::uuid AND provider=secret_authorization->>'provider';
  IF target IS NULL THEN RAISE EXCEPTION 'EB_SECRET_REQUIRED' USING ERRCODE='P0001'; END IF;
  BEGIN
    SELECT decrypted_secret INTO value FROM vault.decrypted_secrets WHERE id=target;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'EB_SECRET_UNAVAILABLE' USING ERRCODE='55000';
  END;
  IF value IS NULL THEN RAISE EXCEPTION 'EB_SECRET_UNAVAILABLE' USING ERRCODE='55000'; END IF;
  RETURN value;
END $function$;

CREATE FUNCTION eb_private.fn_remove_bound_secret() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
BEGIN
  -- AFTER DELETE satisfies the binding's foreign key and also handles user
  -- cascades. No other Vault namespace or caller-selected reference is touched.
  DELETE FROM vault.secrets WHERE id=OLD.vault_id;
  RETURN OLD;
END $function$;
CREATE TRIGGER tr_remove_bound_secret AFTER DELETE ON eb_private.personal_secret_bindings
  FOR EACH ROW EXECUTE FUNCTION eb_private.fn_remove_bound_secret();
CREATE FUNCTION public.fn_personal_secret_remove(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE secret_authorization jsonb; actor uuid; selected_provider text;
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['authorizationId']) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  secret_authorization := eb_private.fn_take_secret_authorization(request->'authorizationId','remove');
  actor := (secret_authorization->>'actorId')::uuid; selected_provider := secret_authorization->>'provider';
  DELETE FROM eb_private.personal_secret_bindings WHERE owner_user_id=actor AND provider=selected_provider;
  RETURN eb_private.fn_personal_secret_status(actor,selected_provider);
END $function$;
CREATE FUNCTION public.fn_personal_secret_prune() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE removed integer;
BEGIN
  PERFORM eb_private.fn_lock_identity();
  DELETE FROM eb_private.personal_secret_authorizations WHERE id IN (
    SELECT id FROM eb_private.personal_secret_authorizations WHERE expires_at<=clock_timestamp()
      ORDER BY expires_at,id LIMIT 1000);
  GET DIAGNOSTICS removed=ROW_COUNT;
  RETURN removed;
END $function$;

REVOKE ALL ON eb_private.personal_secret_bindings,eb_private.personal_secret_authorizations FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION eb_private.fn_secret_provider(jsonb),eb_private.fn_secret_logging_safe(),eb_private.fn_personal_secret_status(uuid,text),
  eb_private.fn_take_secret_authorization(jsonb,text),eb_private.fn_remove_bound_secret(),
  public.fn_secret_service_ready(),public.fn_personal_secret_status(jsonb),public.fn_personal_secret_authorize(jsonb),
  public.fn_personal_secret_store(jsonb),public.fn_personal_secret_use(jsonb),public.fn_personal_secret_remove(jsonb),public.fn_personal_secret_prune()
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_personal_secret_status(jsonb),public.fn_personal_secret_authorize(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_secret_service_ready(),public.fn_personal_secret_store(jsonb),public.fn_personal_secret_use(jsonb),
  public.fn_personal_secret_remove(jsonb),public.fn_personal_secret_prune() TO service_role;

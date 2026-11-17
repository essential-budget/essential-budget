-- Instance mail settings have separate ownership from personal provider credentials.
-- Only public metadata and private request fingerprints belong outside Vault.
CREATE FUNCTION eb_private.fn_instance_email_text_valid(value jsonb,maximum integer,reject_format boolean) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $function$
  SELECT jsonb_typeof(value)='string'
    AND length(value #>> '{}')+regexp_count(value #>> '{}',U&'[\+010000-\+10ffff]') BETWEEN 1 AND maximum
    AND (value #>> '{}') !~ '[[:cntrl:]]'
    AND (NOT reject_format OR (value #>> '{}') !~ U&'[\00ad\0600-\0605\061c\06dd\070f\0890-\0891\08e2\180e\200b-\200f\202a-\202e\2060-\2064\2066-\206f\feff\fff9-\fffb\+0110bd\+0110cd\+013430-\+01343f\+01bca0-\+01bca3\+01d173-\+01d17a\+0e0001\+0e0020-\+0e007f]');
$function$;

CREATE FUNCTION eb_private.fn_instance_email_configuration_input(request jsonb, with_credentials boolean) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE configuration jsonb;provider jsonb;keys text[];normalized jsonb;origin text;port text;
BEGIN
  IF with_credentials IS NULL OR jsonb_typeof(request) IS DISTINCT FROM 'object'
    OR request->>'command' NOT IN ('instance-email.configure','instance-email.disable')
    OR request->>'command' IS NULL
    OR eb_private.fn_json_uuid_valid(request->'requestId') IS NOT TRUE
    OR eb_private.fn_json_integer_valid(request->'expectedVersion',0,9007199254740991) IS NOT TRUE THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  normalized:=jsonb_set(request,'{expectedVersion}',to_jsonb((request->>'expectedVersion')::numeric::bigint));
  IF request->>'command'='instance-email.disable' THEN
    IF eb_private.fn_json_object_shape(request,ARRAY['command','requestId','expectedVersion']) IS NOT TRUE THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    RETURN normalized;
  END IF;
  configuration:=request->'configuration';provider:=configuration->'provider';
  IF eb_private.fn_json_object_shape(request,ARRAY['command','requestId','expectedVersion','configuration']) IS NOT TRUE
    OR eb_private.fn_json_object_shape(configuration,ARRAY['connectionId','groupName','appOrigin','provider']) IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(configuration->'connectionId') IS NOT TRUE
    OR jsonb_typeof(configuration->'groupName') IS DISTINCT FROM 'string'
    OR eb_private.fn_instance_email_text_valid(to_jsonb(btrim(configuration->>'groupName')),120,true) IS NOT TRUE
    OR jsonb_typeof(configuration->'appOrigin') IS DISTINCT FROM 'string'
    OR length(configuration->>'appOrigin')>2048 THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  origin:=configuration->>'appOrigin';
  -- The protected handler also runs the shared canonical URL parser. This boundary
  -- permits only a lower-case HTTPS authority, never credentials, a path or fragment.
  IF (origin ~ '^https://([a-z0-9_][a-z0-9_.-]*|\[[0-9a-f:]+\])(:(0|[1-9][0-9]{0,4}))?$') IS NOT TRUE THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  port:=substring(origin from ':([0-9]+)$');
  IF port IS NOT NULL AND (port::integer>65535 OR port::integer=443) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  IF jsonb_typeof(provider) IS DISTINCT FROM 'object' OR provider->>'provider' NOT IN ('smtp','resend')
    OR provider->>'provider' IS NULL THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  keys:=ARRAY['provider','sender','timeoutMs'];
  IF provider->>'provider'='smtp' THEN keys:=keys||ARRAY['host','port','security'];END IF;
  IF with_credentials THEN
    keys:=keys||CASE WHEN provider->>'provider'='smtp' THEN ARRAY['username','password'] ELSE ARRAY['apiKey'] END;
  END IF;
  IF NOT provider ? 'timeoutMs' THEN provider:=provider||'{"timeoutMs":10000}'::jsonb;END IF;
  IF eb_private.fn_json_object_shape(provider,keys) IS NOT TRUE
    OR jsonb_typeof(provider->'sender') IS DISTINCT FROM 'string'
    OR length(provider->>'sender')>254 OR provider->>'sender'<>lower(provider->>'sender')
    OR (provider->>'sender' ~ $email$^([a-z0-9_'+-]+\.)*[a-z0-9_'+-]*[a-z0-9_+-]@([a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$$email$) IS NOT TRUE
    OR eb_private.fn_json_integer_valid(provider->'timeoutMs',1,10000) IS NOT TRUE THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  provider:=jsonb_set(provider,'{timeoutMs}',to_jsonb((provider->>'timeoutMs')::numeric::bigint));
  IF provider->>'provider'='smtp' THEN
    IF jsonb_typeof(provider->'host') IS DISTINCT FROM 'string' OR length(provider->>'host')>253
      OR (provider->>'host' ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$') IS NOT TRUE
      OR eb_private.fn_json_integer_valid(provider->'port',1,65535) IS NOT TRUE
      OR provider->>'security' NOT IN ('tls','starttls') OR provider->>'security' IS NULL THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    provider:=jsonb_set(provider,'{port}',to_jsonb((provider->>'port')::numeric::bigint));
    IF (provider->>'port')::bigint IN (25,587) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    IF with_credentials AND (jsonb_typeof(provider->'username') IS DISTINCT FROM 'string'
      OR jsonb_typeof(provider->'password') IS DISTINCT FROM 'string'
      OR eb_private.fn_instance_email_text_valid(provider->'username',1024,false) IS NOT TRUE
      OR eb_private.fn_instance_email_text_valid(provider->'password',4096,false) IS NOT TRUE) THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  ELSIF with_credentials AND (jsonb_typeof(provider->'apiKey') IS DISTINCT FROM 'string'
    OR length(provider->>'apiKey') NOT BETWEEN 8 AND 256
    OR (provider->>'apiKey' ~ '^re_[A-Za-z0-9_-]+$') IS NOT TRUE) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';
  END IF;
  configuration:=jsonb_set(jsonb_set(configuration,'{groupName}',to_jsonb(btrim(configuration->>'groupName'))),'{provider}',provider);
  RETURN jsonb_set(normalized,'{configuration}',configuration);
END $function$;

CREATE TABLE eb_private.instance_email_settings (
  instance_id uuid CONSTRAINT idx_instance_email_settings PRIMARY KEY,
  version public.positive_integer NOT NULL,
  configuration jsonb,
  vault_id uuid CONSTRAINT idx_instance_email_settings_vault UNIQUE
    CONSTRAINT fk_instance_email_settings_vault REFERENCES vault.secrets(id) DEFERRABLE INITIALLY DEFERRED,
  updated_at timestamptz NOT NULL,
  CONSTRAINT ck_instance_email_settings_secret CHECK ((configuration IS NULL)=(vault_id IS NULL)),
  CONSTRAINT ck_instance_email_settings_time CHECK (isfinite(updated_at)),
  CONSTRAINT ck_instance_email_settings_public CHECK (configuration IS NULL OR
    configuration=eb_private.fn_instance_email_configuration_input(jsonb_build_object('command','instance-email.configure',
      'requestId',instance_id,'expectedVersion',0,'configuration',configuration),false)->'configuration')
);
CREATE TABLE eb_private.instance_email_configuration_receipts (
  actor_id uuid NOT NULL CONSTRAINT fk_instance_email_configuration_actor REFERENCES public.users(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  instance_id uuid NOT NULL,
  intent jsonb NOT NULL,
  input_sha256 text NOT NULL,
  version public.positive_integer NOT NULL,
  committed_at timestamptz NOT NULL,
  CONSTRAINT idx_instance_email_configuration_receipt PRIMARY KEY(actor_id,request_id),
  CONSTRAINT ck_instance_email_configuration_intent CHECK (intent=eb_private.fn_instance_email_configuration_input(intent,false)
    AND intent->>'requestId'=request_id::text AND version-(intent->>'expectedVersion')::bigint=1),
  CONSTRAINT ck_instance_email_configuration_digest CHECK (input_sha256 ~ '^[a-f0-9]{64}$'),
  CONSTRAINT ck_instance_email_configuration_time CHECK (isfinite(committed_at))
);
REVOKE ALL ON eb_private.instance_email_settings,eb_private.instance_email_configuration_receipts FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION eb_private.fn_instance_email_configuration_authority(request jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid;instance uuid;session_deadline timestamptz;
BEGIN
  PERFORM eb_private.fn_lock_identity();
  IF eb_private.fn_json_object_shape(request,ARRAY['actorId','instanceId','sessionId']) IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'actorId') IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'instanceId') IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'sessionId') IS NOT TRUE THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  actor:=(request->>'actorId')::uuid;
  SELECT instance_id INTO STRICT instance FROM eb_private.identity_state WHERE singleton;
  IF instance<>(request->>'instanceId')::uuid THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.users u JOIN auth.users a ON a.id=u.id WHERE u.id=actor
    AND u.disabled_at IS NULL AND a.deleted_at IS NULL AND (a.banned_until IS NULL OR a.banned_until<=clock_timestamp())) THEN
    RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE='42501';END IF;
  SELECT not_after INTO session_deadline FROM auth.sessions WHERE id=(request->>'sessionId')::uuid AND user_id=actor FOR SHARE;
  IF NOT FOUND OR (session_deadline IS NOT NULL AND session_deadline<=clock_timestamp()) THEN
    RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE='42501';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor AND role='administrator') THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  RETURN actor;
END $function$;

CREATE FUNCTION eb_private.fn_instance_email_configuration_receipt(target_actor uuid,target_request uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
  SELECT intent||jsonb_build_object('actorId',actor_id,'instanceId',instance_id,'version',version,
    'configuration',intent->'configuration','committedAt',to_char(committed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
  FROM eb_private.instance_email_configuration_receipts WHERE actor_id=target_actor AND request_id=target_request;
$function$;

CREATE FUNCTION public.fn_instance_email_configuration_set(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid;instance uuid;normalized jsonb;intent jsonb;fingerprint text;
  prior eb_private.instance_email_configuration_receipts%ROWTYPE;current_value eb_private.instance_email_settings%ROWTYPE;
  target uuid;next_version bigint;written_at timestamptz;
BEGIN
  -- The service must preflight this before transmitting credential parameters.
  IF NOT eb_private.fn_secret_logging_safe() THEN RAISE EXCEPTION 'EB_SECRET_LOGGING_UNSAFE' USING ERRCODE='55000';END IF;
  IF eb_private.fn_json_object_shape(request,ARRAY['authority','request']) IS NOT TRUE THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  actor:=eb_private.fn_instance_email_configuration_authority(request->'authority');
  instance:=(request->'authority'->>'instanceId')::uuid;
  normalized:=eb_private.fn_instance_email_configuration_input(request->'request',true);
  fingerprint:=encode(sha256(convert_to(normalized::text,'UTF8')),'hex');
  SELECT * INTO prior FROM eb_private.instance_email_configuration_receipts
    WHERE actor_id=actor AND request_id=(normalized->>'requestId')::uuid;
  IF FOUND THEN
    IF prior.instance_id<>instance THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
    IF prior.input_sha256<>fingerprint THEN RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
    RETURN eb_private.fn_instance_email_configuration_receipt(actor,prior.request_id);
  END IF;
  SELECT * INTO current_value FROM eb_private.instance_email_settings WHERE instance_id=instance FOR UPDATE;
  IF coalesce(current_value.version,0)<>(normalized->>'expectedVersion')::bigint THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
  IF coalesce(current_value.version,0)=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
  next_version:=coalesce(current_value.version,0)+1;
  target:=current_value.vault_id;intent:=normalized;
  BEGIN
    IF normalized->>'command'='instance-email.configure' THEN
      IF target IS NULL THEN target:=vault.create_secret('pending-secret',NULL,'');END IF;
      PERFORM vault.update_secret(target,(normalized->'configuration'->'provider')::text);
      intent:=jsonb_set(normalized,'{configuration,provider}',(normalized->'configuration'->'provider')-ARRAY['apiKey','username','password']);
    ELSE
      IF target IS NOT NULL THEN DELETE FROM vault.secrets WHERE id=target;END IF;
      target:=NULL;
    END IF;
  EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'EB_SECRET_UNAVAILABLE' USING ERRCODE='55000';END;
  written_at:=date_trunc('milliseconds',clock_timestamp());
  INSERT INTO eb_private.instance_email_settings(instance_id,version,configuration,vault_id,updated_at)
    VALUES(instance,next_version,intent->'configuration',target,written_at)
    ON CONFLICT(instance_id) DO UPDATE SET version=EXCLUDED.version,configuration=EXCLUDED.configuration,
      vault_id=EXCLUDED.vault_id,updated_at=EXCLUDED.updated_at;
  INSERT INTO eb_private.instance_email_configuration_receipts(actor_id,request_id,instance_id,intent,input_sha256,version,committed_at)
    VALUES(actor,(intent->>'requestId')::uuid,instance,intent,fingerprint,next_version,written_at);
  RETURN eb_private.fn_instance_email_configuration_receipt(actor,(intent->>'requestId')::uuid);
END $function$;

CREATE FUNCTION public.fn_instance_email_configuration_status(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid;instance uuid;current_value eb_private.instance_email_settings%ROWTYPE;
BEGIN
  actor:=eb_private.fn_require_mutation_actor();
  IF eb_private.fn_json_object_shape(request,ARRAY[]::text[]) IS NOT TRUE THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor AND role='administrator') THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  SELECT instance_id INTO STRICT instance FROM eb_private.identity_state WHERE singleton;
  SELECT * INTO current_value FROM eb_private.instance_email_settings WHERE instance_id=instance;
  RETURN jsonb_build_object('actorId',actor,'instanceId',instance,'version',coalesce(current_value.version,0),
    'source',CASE WHEN current_value.version IS NULL THEN 'none' ELSE 'instance' END,'configuration',current_value.configuration,
    'updatedAt',to_char(current_value.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
END $function$;

CREATE FUNCTION public.fn_instance_email_configuration_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid;instance uuid;normalized_intent jsonb;prior eb_private.instance_email_configuration_receipts%ROWTYPE;
BEGIN
  actor:=eb_private.fn_require_mutation_actor();
  IF NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor AND role='administrator') THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  normalized_intent:=eb_private.fn_instance_email_configuration_input(request,false);
  SELECT * INTO prior FROM eb_private.instance_email_configuration_receipts WHERE actor_id=actor AND request_id=(normalized_intent->>'requestId')::uuid;
  IF NOT FOUND THEN RETURN 'null'::jsonb;END IF;
  SELECT instance_id INTO STRICT instance FROM eb_private.identity_state WHERE singleton;
  IF prior.instance_id<>instance THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  IF prior.intent<>normalized_intent THEN RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
  RETURN eb_private.fn_instance_email_configuration_receipt(actor,prior.request_id);
END $function$;

-- This reader grants no send permission. The caller must already own the current
-- one-dispatch reservation, and retains the existing transport/finish protocol.
CREATE FUNCTION public.fn_instance_email_configuration_use(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid;instance uuid;current_value eb_private.instance_email_settings%ROWTYPE;
  provider_value text;configuration jsonb;normalized jsonb;
BEGIN
  IF NOT eb_private.fn_secret_logging_safe() THEN RAISE EXCEPTION 'EB_SECRET_LOGGING_UNSAFE' USING ERRCODE='55000';END IF;
  IF eb_private.fn_json_object_shape(request,ARRAY['authority','requestId','attemptToken']) IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'requestId') IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'attemptToken') IS NOT TRUE THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  actor:=eb_private.fn_instance_email_configuration_authority(request->'authority');
  instance:=(request->'authority'->>'instanceId')::uuid;
  IF NOT EXISTS(SELECT 1 FROM eb_private.instance_invitation_emails WHERE actor_id=actor
    AND request_id=(request->>'requestId')::uuid AND instance_id=instance
    AND attempt_token=(request->>'attemptToken')::uuid AND state='attempting'
    AND attempted_at+interval '30 seconds'>clock_timestamp()) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  SELECT * INTO current_value FROM eb_private.instance_email_settings WHERE instance_id=instance;
  configuration:=current_value.configuration;
  IF current_value.vault_id IS NOT NULL THEN
    BEGIN
      SELECT decrypted_secret INTO provider_value FROM vault.decrypted_secrets WHERE id=current_value.vault_id;
      IF provider_value IS NULL THEN RAISE EXCEPTION 'Missing protected value';END IF;
      configuration:=jsonb_set(configuration,'{provider}',provider_value::jsonb);
      normalized:=eb_private.fn_instance_email_configuration_input(jsonb_build_object('command','instance-email.configure',
        'requestId',request->'requestId','expectedVersion',current_value.version,'configuration',configuration),true);
      configuration:=normalized->'configuration';
      IF jsonb_set(configuration,'{provider}',(configuration->'provider')-ARRAY['apiKey','username','password'])<>current_value.configuration THEN
        RAISE EXCEPTION 'Protected metadata mismatch';END IF;
    EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'EB_SECRET_UNAVAILABLE' USING ERRCODE='55000';END;
  END IF;
  RETURN jsonb_build_object('version',coalesce(current_value.version,0),'configuration',configuration);
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_instance_email_text_valid(jsonb,integer,boolean),eb_private.fn_instance_email_configuration_input(jsonb,boolean),
  eb_private.fn_instance_email_configuration_authority(jsonb),eb_private.fn_instance_email_configuration_receipt(uuid,uuid),
  public.fn_instance_email_configuration_set(jsonb),public.fn_instance_email_configuration_use(jsonb),public.fn_instance_email_configuration_status(jsonb),
  public.fn_instance_email_configuration_read(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_instance_email_configuration_set(jsonb),public.fn_instance_email_configuration_use(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_instance_email_configuration_status(jsonb),public.fn_instance_email_configuration_read(jsonb) TO authenticated;

-- Preserve immutable prior migrations. The managed gateway rejects modern
-- API keys as bearer credentials; Basic preserves the standard-header boundary.
CREATE OR REPLACE FUNCTION eb_private.fn_hosted_dispatch_tick() RETURNS text
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog
AS $function$
DECLARE configuration eb_private.hosted_dispatch%ROWTYPE; response record;
  credential text; request_id bigint; outcome text; status integer; failure_count integer;
BEGIN
  -- This mutex is independent of identity and financial locks. pg_net sends only
  -- after commit; the transaction never waits for the outbound HTTP response.
  IF NOT pg_try_advisory_xact_lock(hashtextextended('essential-budget:hosted-dispatch',0)) THEN RETURN 'busy'; END IF;
  SELECT * INTO configuration FROM eb_private.hosted_dispatch WHERE singleton FOR UPDATE;
  IF NOT FOUND OR NOT configuration.enabled THEN RETURN 'disabled'; END IF;
  PERFORM eb_private.fn_hosted_dispatch_runtime();
  PERFORM eb_private.fn_hosted_dispatch_owned(configuration.cron_job_id);
  DELETE FROM cron.job_run_details WHERE runid IN (SELECT runid FROM cron.job_run_details
    WHERE jobid=configuration.cron_job_id AND end_time<clock_timestamp()-interval '7 days'
    ORDER BY end_time,runid LIMIT 100);
  IF configuration.pending_request_id IS NOT NULL THEN
    SELECT status_code,timed_out,error_msg IS NOT NULL AS errored INTO response
      FROM net._http_response WHERE id=configuration.pending_request_id;
    IF FOUND THEN
      status := CASE WHEN response.status_code BETWEEN 100 AND 599 THEN response.status_code END;
      outcome := CASE WHEN COALESCE(response.timed_out,false) OR response.errored THEN 'transport-error'
        WHEN status=200 THEN 'accepted' ELSE 'http-error' END;
    ELSIF configuration.pending_since>clock_timestamp()-interval '75 seconds' THEN RETURN 'pending';
    ELSE outcome := 'expired';
    END IF;
    -- Remove only this owned request if it never left the asynchronous queue.
    DELETE FROM net.http_request_queue WHERE id=configuration.pending_request_id;
    failure_count := CASE WHEN outcome='accepted' THEN 0 ELSE least(configuration.failures+1,6) END;
    UPDATE eb_private.hosted_dispatch SET pending_request_id=NULL,pending_since=NULL,
      last_outcome=outcome,last_status=status,failures=failure_count,
      next_run_at=clock_timestamp()+make_interval(secs=>CASE WHEN failure_count=0 THEN 0 ELSE least(300,5*(1<<failure_count)) END)
      WHERE singleton;
    -- HTTP acceptance never settles a job or acknowledges a change delivery.
    RETURN outcome;
  END IF;
  IF configuration.next_run_at>clock_timestamp() THEN RETURN 'backoff'; END IF;
  IF NOT eb_private.fn_secret_logging_safe() THEN
    UPDATE eb_private.hosted_dispatch SET last_outcome='logging-unsafe',last_status=NULL,
      next_run_at=clock_timestamp()+interval '5 minutes' WHERE singleton;
    RETURN 'logging-unsafe';
  END IF;
  BEGIN
    SELECT decrypted_secret INTO credential FROM vault.decrypted_secrets WHERE id=configuration.vault_id;
    IF credential IS NULL OR octet_length(credential)>512 OR credential !~ '^sb_secret_[A-Za-z0-9_-]{20,}$' THEN
      RAISE EXCEPTION 'EB_SECRET_UNAVAILABLE' USING ERRCODE='55000'; END IF;
    -- pg_net follows redirects. The public API key may cross origins; the secret
    -- uses standard Authorization, which libcurl strips across origins. Basic
    -- avoids the gateway treating a modern service key as a bearer JWT.
    -- Automated setup must prove that behavior in the installed managed runtime.
    request_id := net.http_post(
      url=>'https://'||configuration.project_reference||'.supabase.co/functions/v1/eb-job-dispatch',
      body=>'{}'::jsonb,params=>'{}'::jsonb,
      headers=>jsonb_build_object('apikey',configuration.publishable_key,'Authorization','Basic '||replace(encode(convert_to('eb-job-dispatch:'||credential,'UTF8'),'base64'),chr(10),''),
        'Content-Type','application/json'),timeout_milliseconds=>65000);
    IF request_id IS NULL THEN RAISE EXCEPTION 'EB_DISPATCH_UNAVAILABLE' USING ERRCODE='55000'; END IF;
  EXCEPTION WHEN OTHERS THEN
    failure_count := least(configuration.failures+1,6);
    UPDATE eb_private.hosted_dispatch SET failures=failure_count,last_outcome='transport-error',last_status=NULL,
      next_run_at=clock_timestamp()+make_interval(secs=>least(300,5*(1<<failure_count))) WHERE singleton;
    RETURN 'transport-error';
  END;
  UPDATE eb_private.hosted_dispatch SET pending_request_id=request_id,pending_since=clock_timestamp(),
    last_outcome='queued',last_status=NULL WHERE singleton;
  RETURN 'queued';
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_hosted_dispatch_tick() FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION eb_private.fn_hosted_dispatch_runtime() RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog
AS $function$
BEGIN
  IF to_regprocedure('cron.schedule(text,text)') IS NULL
    OR to_regprocedure('cron.alter_job(bigint,text,text,text,text,boolean)') IS NULL
    OR to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') IS NULL
    OR to_regclass('cron.job') IS NULL OR to_regclass('cron.job_run_details') IS NULL
    OR to_regclass('net.http_request_queue') IS NULL OR to_regclass('net._http_response') IS NULL THEN
    RAISE EXCEPTION 'EB_DISPATCH_RUNTIME_UNAVAILABLE' USING ERRCODE='55000';
  END IF;
  -- Managed pg_net grants PUBLIC queue access, and project administrators
  -- cannot revoke its owner's grants. Browser access is restricted at the
  -- Data API boundary; direct database/management administrators are trusted.
  IF (SELECT count(*) FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role')
      AND NOT rolcanlogin AND NOT rolsuper AND NOT rolcreaterole)<>3
    OR NOT EXISTS(SELECT 1 FROM pg_db_role_setting s JOIN pg_roles r ON r.oid=s.setrole
      WHERE r.rolname='authenticator' AND s.setdatabase=0
        AND s.setconfig @> ARRAY['pgrst.db_schemas=public',
          'pgrst.db_extra_search_path=public,extensions','pgrst.db_pre_config='])
    OR EXISTS(SELECT 1 FROM pg_db_role_setting s JOIN pg_roles r ON r.oid=s.setrole
      CROSS JOIN LATERAL unnest(s.setconfig) AS setting
      WHERE r.rolname='authenticator' AND
        ((s.setdatabase=(SELECT oid FROM pg_database WHERE datname=current_database())
          AND split_part(setting,'=',1) IN ('pgrst.db_schemas','pgrst.db_schema',
            'pgrst.db_extra_search_path','pgrst.db_pre_config'))
          OR (s.setdatabase=0 AND split_part(setting,'=',1)='pgrst.db_schema'))) THEN
    RAISE EXCEPTION 'EB_DISPATCH_GRANTS_UNAVAILABLE' USING ERRCODE='55000';
  END IF;
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_hosted_dispatch_runtime() FROM PUBLIC,anon,authenticated,service_role;

-- Resolve the installation role before managed utility hooks can change the
-- execution identity. Assert persistence; success status alone is insufficient.
DO $logging$
DECLARE installer name := current_user;
BEGIN
  EXECUTE format('ALTER ROLE %I SET auto_explain.log_min_duration=-1',installer);
  EXECUTE format('ALTER ROLE %I SET log_parameter_max_length_on_error=0',installer);
  IF NOT EXISTS(SELECT 1 FROM pg_db_role_setting
    WHERE setrole=installer::regrole AND setdatabase=0
      AND setconfig @> ARRAY['auto_explain.log_min_duration=-1','log_parameter_max_length_on_error=0']) THEN
    RAISE EXCEPTION 'EB_SECRET_LOGGING_UNSAFE' USING ERRCODE='55000'; END IF;
END $logging$;

-- Managed cron permits catalog reads and its scheduling functions, not table
-- write locks. Serialize application callers with the existing advisory mutex;
-- use fresh unnamed creation and validate metadata after each supported update.
CREATE OR REPLACE FUNCTION eb_private.fn_hosted_dispatch_owned(target bigint) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog
AS $function$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobid=target
    AND jobname IS NULL AND database=current_database() AND username=current_user
    AND schedule='10 seconds' AND command='SELECT eb_private.fn_hosted_dispatch_tick();') THEN
    RAISE EXCEPTION 'EB_DISPATCH_JOB_CONFLICT' USING ERRCODE='55000';
  END IF;
END $function$;

CREATE OR REPLACE FUNCTION eb_private.fn_hosted_dispatch_configure(reference text, publishable text, credential text) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog
AS $function$
DECLARE target uuid; owned_job bigint;
BEGIN
  -- The caller must also preflight before sending any credential parameters.
  IF NOT eb_private.fn_secret_logging_safe() THEN
    RAISE EXCEPTION 'EB_SECRET_LOGGING_UNSAFE' USING ERRCODE='55000'; END IF;
  IF reference IS NULL OR reference !~ '^[a-z]{20}$'
    OR publishable IS NULL OR octet_length(publishable)>512 OR publishable !~ '^sb_publishable_[A-Za-z0-9_-]{20,}$'
    OR credential IS NULL OR octet_length(credential)>512 OR credential !~ '^sb_secret_[A-Za-z0-9_-]{20,}$' THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('essential-budget:hosted-dispatch',0));
  SELECT vault_id,cron_job_id INTO target,owned_job FROM eb_private.hosted_dispatch WHERE singleton FOR UPDATE;
  IF owned_job IS NOT NULL THEN
    PERFORM eb_private.fn_hosted_dispatch_runtime();
    PERFORM eb_private.fn_hosted_dispatch_owned(owned_job);
    PERFORM cron.alter_job(owned_job,active=>false);
    -- The supported update holds its row lock through this postcondition.
    PERFORM eb_private.fn_hosted_dispatch_owned(owned_job);
  END IF;
  IF target IS NULL THEN target := vault.create_secret('pending-dispatch-secret',NULL,''); END IF;
  BEGIN
    PERFORM vault.update_secret(target,credential);
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'EB_SECRET_UNAVAILABLE' USING ERRCODE='55000';
  END;
  INSERT INTO eb_private.hosted_dispatch(singleton,project_reference,publishable_key,vault_id)
    VALUES(true,reference,publishable,target)
    ON CONFLICT(singleton) DO UPDATE SET project_reference=EXCLUDED.project_reference,
      publishable_key=EXCLUDED.publishable_key,enabled=false,last_outcome='configured',last_status=NULL,failures=0,
      next_run_at=clock_timestamp();
  -- An in-flight old request stays tracked through rotation. Its SQL claim is
  -- still fenced, and activation cannot immediately create an overlapping call.
END $function$;

CREATE OR REPLACE FUNCTION eb_private.fn_hosted_dispatch_schedule(activate boolean) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog
AS $function$
DECLARE configuration eb_private.hosted_dispatch%ROWTYPE; target bigint;
BEGIN
  IF activate IS NULL THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('essential-budget:hosted-dispatch',0));
  SELECT * INTO configuration FROM eb_private.hosted_dispatch WHERE singleton FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_DISPATCH_NOT_CONFIGURED' USING ERRCODE='55000'; END IF;
  IF activate THEN PERFORM eb_private.fn_hosted_dispatch_runtime(); END IF;
  IF activate AND NOT eb_private.fn_secret_logging_safe() THEN
    RAISE EXCEPTION 'EB_SECRET_LOGGING_UNSAFE' USING ERRCODE='55000'; END IF;
  target := configuration.cron_job_id;
  -- Stopping must work while networking is broken. A dormant configuration
  -- needs neither an extension nor a newly created cron entry to stay disabled.
  IF NOT activate AND target IS NULL THEN
    UPDATE eb_private.hosted_dispatch SET enabled=false,last_outcome='disabled' WHERE singleton;
    RETURN;
  END IF;
  IF target IS NULL THEN
    -- The unnamed overload inserts a fresh row and never upserts another job.
    target := cron.schedule('10 seconds','SELECT eb_private.fn_hosted_dispatch_tick();');
  ELSE
    PERFORM eb_private.fn_hosted_dispatch_owned(target);
  END IF;
  PERFORM cron.alter_job(target,active=>activate);
  -- Recheck after the atomic update, while its row lock is still held.
  PERFORM eb_private.fn_hosted_dispatch_owned(target);
  UPDATE eb_private.hosted_dispatch SET cron_job_id=target,enabled=activate,
    last_outcome=CASE WHEN activate THEN last_outcome ELSE 'disabled' END WHERE singleton;
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_hosted_dispatch_owned(bigint),
  eb_private.fn_hosted_dispatch_configure(text,text,text),
  eb_private.fn_hosted_dispatch_schedule(boolean) FROM PUBLIC,anon,authenticated,service_role;

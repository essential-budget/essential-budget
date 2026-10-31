-- Hosted scheduler configuration is owner-only and initially absent. Extension
-- installation and transport validation precede automated activation. Neither
-- migration nor cron commands contain credentials or project-specific values.
CREATE TABLE eb_private.hosted_dispatch (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  project_reference text NOT NULL CHECK (project_reference ~ '^[a-z]{20}$'),
  publishable_key text NOT NULL CHECK (octet_length(publishable_key)<=512 AND publishable_key ~ '^sb_publishable_[A-Za-z0-9_-]{20,}$'),
  vault_id uuid NOT NULL UNIQUE REFERENCES vault.secrets(id),
  cron_job_id bigint UNIQUE,
  enabled boolean NOT NULL DEFAULT false,
  pending_request_id bigint,
  pending_since timestamptz,
  next_run_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  failures integer NOT NULL DEFAULT 0 CHECK (failures BETWEEN 0 AND 6),
  last_outcome text NOT NULL DEFAULT 'configured' CHECK (last_outcome IN
    ('configured','disabled','queued','accepted','http-error','transport-error','expired','logging-unsafe')),
  last_status integer CHECK (last_status BETWEEN 100 AND 599),
  CHECK ((pending_request_id IS NULL)=(pending_since IS NULL)),
  CHECK (NOT enabled OR cron_job_id IS NOT NULL)
);

CREATE FUNCTION eb_private.fn_hosted_dispatch_runtime() RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog
AS $function$
BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NULL
    OR to_regprocedure('cron.alter_job(bigint,text,text,text,text,boolean)') IS NULL
    OR to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') IS NULL
    OR to_regclass('cron.job') IS NULL OR to_regclass('cron.job_run_details') IS NULL
    OR to_regclass('net.http_request_queue') IS NULL OR to_regclass('net._http_response') IS NULL THEN
    RAISE EXCEPTION 'EB_DISPATCH_RUNTIME_UNAVAILABLE' USING ERRCODE='55000';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(ARRAY['anon','authenticated']) AS principal
    CROSS JOIN unnest(ARRAY['net.http_request_queue','net._http_response']) AS resource
    WHERE has_table_privilege(principal,resource,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      OR has_any_column_privilege(principal,resource,'SELECT,INSERT,UPDATE,REFERENCES')) THEN
    RAISE EXCEPTION 'EB_DISPATCH_GRANTS_UNAVAILABLE' USING ERRCODE='55000';
  END IF;
END $function$;

CREATE FUNCTION eb_private.fn_hosted_dispatch_owned(target bigint) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog
AS $function$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobid=target
    AND jobname='eb-job-dispatch' AND database=current_database() AND username=current_user
    AND schedule='10 seconds' AND command='SELECT eb_private.fn_hosted_dispatch_tick();') THEN
    RAISE EXCEPTION 'EB_DISPATCH_JOB_CONFLICT' USING ERRCODE='55000';
  END IF;
END $function$;

CREATE FUNCTION eb_private.fn_hosted_dispatch_configure(reference text, publishable text, credential text) RETURNS void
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
    LOCK TABLE cron.job IN SHARE ROW EXCLUSIVE MODE;
    PERFORM eb_private.fn_hosted_dispatch_owned(owned_job);
    PERFORM cron.alter_job(owned_job,active=>false);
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

CREATE FUNCTION eb_private.fn_hosted_dispatch_schedule(activate boolean) RETURNS void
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
  LOCK TABLE cron.job IN SHARE ROW EXCLUSIVE MODE;
  IF target IS NULL THEN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname='eb-job-dispatch') THEN
      RAISE EXCEPTION 'EB_DISPATCH_JOB_CONFLICT' USING ERRCODE='55000'; END IF;
    target := cron.schedule('eb-job-dispatch','10 seconds','SELECT eb_private.fn_hosted_dispatch_tick();');
  ELSE
    PERFORM eb_private.fn_hosted_dispatch_owned(target);
  END IF;
  PERFORM cron.alter_job(target,active=>activate);
  UPDATE eb_private.hosted_dispatch SET cron_job_id=target,enabled=activate,
    last_outcome=CASE WHEN activate THEN last_outcome ELSE 'disabled' END WHERE singleton;
END $function$;

CREATE FUNCTION eb_private.fn_hosted_dispatch_tick() RETURNS text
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
    -- must use standard Authorization, which libcurl strips across origins.
    -- Automated setup must prove that behavior in the installed managed runtime.
    request_id := net.http_post(
      url=>'https://'||configuration.project_reference||'.supabase.co/functions/v1/eb-job-dispatch',
      body=>'{}'::jsonb,params=>'{}'::jsonb,
      headers=>jsonb_build_object('apikey',configuration.publishable_key,'Authorization','Bearer '||credential,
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

REVOKE ALL ON eb_private.hosted_dispatch FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION eb_private.fn_hosted_dispatch_runtime(),eb_private.fn_hosted_dispatch_owned(bigint),
  eb_private.fn_hosted_dispatch_configure(text,text,text),eb_private.fn_hosted_dispatch_schedule(boolean),
  eb_private.fn_hosted_dispatch_tick() FROM PUBLIC,anon,authenticated,service_role;

-- SQL scheduling/queue peers only. These do not run cron, encrypt credentials,
-- send HTTP, authenticate through the managed gateway or prove redirect safety.
CREATE SCHEMA cron;
CREATE TABLE cron.job (
  jobid bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  jobname text,
  schedule text NOT NULL,
  command text NOT NULL,
  database text NOT NULL DEFAULT current_database(),
  username text NOT NULL DEFAULT current_user,
  active boolean NOT NULL DEFAULT true,
  UNIQUE(jobname,username)
);
CREATE TABLE cron.job_run_details (
  runid bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  jobid bigint NOT NULL,
  end_time timestamptz
);
CREATE FUNCTION cron.schedule(job_name text, schedule text, command text) RETURNS bigint
LANGUAGE plpgsql SET search_path=pg_catalog AS $fixture$
DECLARE target bigint;
BEGIN
  INSERT INTO cron.job(jobname,schedule,command) VALUES(job_name,schedule,command)
    ON CONFLICT(jobname,username) DO UPDATE SET schedule=EXCLUDED.schedule,command=EXCLUDED.command
    RETURNING jobid INTO target;
  RETURN target;
END $fixture$;
-- Definer peers model the extension's internal catalog write privilege while
-- keeping the installation caller's identity explicit. These are test-only.
CREATE FUNCTION cron.synthetic_schedule(actor text,schedule text,command text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fixture$
DECLARE target bigint;
BEGIN
  INSERT INTO cron.job(schedule,command,username) VALUES(schedule,command,actor) RETURNING jobid INTO target;
  RETURN target;
END $fixture$;
CREATE FUNCTION cron.schedule(schedule text,command text) RETURNS bigint
LANGUAGE sql SET search_path=pg_catalog AS $fixture$
  SELECT cron.synthetic_schedule(current_user::text,$1,$2);
$fixture$;
CREATE FUNCTION cron.synthetic_alter(actor text,job_id bigint,schedule text,command text,
  database text,username text,active boolean) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $fixture$
  UPDATE cron.job j SET schedule=COALESCE($3,j.schedule),command=COALESCE($4,j.command),
    database=COALESCE($5,j.database),username=COALESCE($6,j.username),active=COALESCE($7,j.active)
    WHERE jobid=$2 AND j.username=$1;
$fixture$;
CREATE FUNCTION cron.alter_job(job_id bigint,schedule text DEFAULT NULL,command text DEFAULT NULL,
  database text DEFAULT NULL,username text DEFAULT NULL,active boolean DEFAULT NULL) RETURNS void
LANGUAGE sql SET search_path=pg_catalog AS $fixture$
  SELECT cron.synthetic_alter(current_user::text,$1,$2,$3,$4,$5,$6);
$fixture$;
CREATE SCHEMA net;
CREATE TABLE net.http_request_queue (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  method text NOT NULL,
  url text NOT NULL,
  headers jsonb NOT NULL,
  body bytea NOT NULL,
  timeout_milliseconds integer NOT NULL
);
CREATE TABLE net._http_response (
  id bigint PRIMARY KEY,
  status_code integer,
  timed_out boolean,
  error_msg text
);
CREATE FUNCTION net.http_post(url text,body jsonb DEFAULT '{}',params jsonb DEFAULT '{}',
  headers jsonb DEFAULT '{}',timeout_milliseconds integer DEFAULT 2000) RETURNS bigint
LANGUAGE plpgsql SET search_path=pg_catalog AS $fixture$
DECLARE target bigint;
BEGIN
  IF params<>'{}' THEN RAISE EXCEPTION 'Unexpected synthetic query parameters'; END IF;
  INSERT INTO net.http_request_queue(method,url,headers,body,timeout_milliseconds)
    VALUES('POST',url,headers,convert_to(body::text,'UTF8'),timeout_milliseconds) RETURNING id INTO target;
  RETURN target;
END $fixture$;
REVOKE ALL ON ALL TABLES IN SCHEMA cron,net FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA cron,net FROM PUBLIC,anon,authenticated,service_role;

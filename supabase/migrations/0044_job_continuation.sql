-- Successful bounded execution earns one continuation without forgiving failures.
ALTER TABLE public.job_attempts ADD COLUMN progress_at_start public.nonnegative_integer NOT NULL DEFAULT 0;
-- Do not award historical progress to a claim that started before this boundary.
UPDATE public.job_attempts a SET progress_at_start=j.progress_done FROM public.jobs j
  WHERE a.job_id=j.id AND a.attempt=j.attempts AND a.fence=j.fence
    AND a.outcome='started' AND j.state='running';

CREATE OR REPLACE FUNCTION public.fn_job_claim(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE job public.jobs%ROWTYPE; stamp timestamptz; failure_code text; next_state text; token uuid;
BEGIN
  IF request IS NULL OR request<>'{}'::jsonb THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  PERFORM eb_private.fn_lock_identity();
  stamp:=clock_timestamp();
  SELECT * INTO job FROM public.jobs
    WHERE kind='search.reindex' AND ((state IN ('queued','retry-wait') AND next_run_at<=stamp)
      OR (state='running' AND lease_expires_at<=stamp))
    ORDER BY priority DESC,next_run_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN jsonb_build_object('state','idle'); END IF;
  IF job.cancel_requested_at IS NOT NULL THEN next_state:='cancelled'; failure_code:='cancelled';
  ELSIF NOT eb_private.fn_search_scope_allowed(job.actor_id,job.scope_kind,job.scope_id,job.parameters->>'resource') THEN
    next_state:='failed'; failure_code:='denied';
  ELSIF NOT EXISTS(SELECT 1 FROM eb_private.search_reindex_targets t WHERE t.scope_kind=job.scope_kind
    AND t.scope_id=job.scope_id AND t.resource=job.parameters->>'resource' AND t.job_id=job.id
    AND t.generation=job.input_revision AND t.language=job.parameters->>'language') THEN
    next_state:='cancelled'; failure_code:='conflict';
  ELSIF job.attempts>=job.max_attempts THEN next_state:='failed'; failure_code:='retry_later'; END IF;
  IF job.state='running' THEN
    -- Only this registered SQL handler can replay safely after losing a reply.
    PERFORM eb_private.fn_job_settle(job.id,job.lease_token,job.fence,
      COALESCE(next_state,'retry-wait'),COALESCE(failure_code,'retry_later'),true);
    RETURN jsonb_build_object('state','settled','jobId',job.id);
  END IF;
  IF next_state IS NOT NULL THEN
    UPDATE public.jobs SET state=next_state,error_code=failure_code,finished_at=stamp,
      cancel_requested_at=CASE WHEN next_state='cancelled' THEN COALESCE(cancel_requested_at,stamp) ELSE cancel_requested_at END,
      version=version+1,updated_at=date_trunc('milliseconds',stamp) WHERE id=job.id;
    RETURN jsonb_build_object('state','settled','jobId',job.id);
  END IF;
  token:=gen_random_uuid(); stamp:=clock_timestamp();
  UPDATE public.jobs SET state='running',attempts=attempts+1,fence=fence+1,lease_token=token,
    heartbeat_at=stamp,lease_expires_at=stamp+interval '30 seconds',error_code=NULL,
    version=version+1,updated_at=date_trunc('milliseconds',stamp) WHERE id=job.id RETURNING * INTO job;
  INSERT INTO public.job_attempts(job_id,attempt,fence,started_at,progress_at_start)
    VALUES(job.id,job.attempts,job.fence,stamp,job.progress_done);
  RETURN jsonb_build_object('state','claimed','jobId',job.id,'kind',job.kind,'claimToken',token,
    'claimFence',job.fence,'leaseExpiresAt',to_char(job.lease_expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
END $function$;

CREATE FUNCTION public.fn_job_yield(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE target uuid; token uuid; fence_value bigint; job public.jobs%ROWTYPE;
  progress_start bigint; next_state text; failure_code text; stamp timestamptz;
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['jobId','claimToken','claimFence'])
    OR NOT eb_private.fn_json_uuid_valid(request->'jobId') OR NOT eb_private.fn_json_uuid_valid(request->'claimToken')
    OR NOT eb_private.fn_json_integer_valid(request->'claimFence',1,9007199254740991) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  target:=(request->>'jobId')::uuid; token:=(request->>'claimToken')::uuid;
  fence_value:=(request->>'claimFence')::numeric::bigint;
  PERFORM eb_private.fn_lock_identity();
  SELECT * INTO job FROM public.jobs WHERE id=target FOR UPDATE;
  IF NOT FOUND OR job.state<>'running' OR job.lease_token IS DISTINCT FROM token
    OR job.fence<>fence_value OR job.lease_expires_at<=clock_timestamp() THEN
    RETURN jsonb_build_object('state','lease-lost'); END IF;
  IF job.kind<>'search.reindex' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  SELECT progress_at_start INTO progress_start FROM public.job_attempts
    WHERE job_id=job.id AND attempt=job.attempts AND fence=job.fence AND outcome='started';
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_JOB_ATTEMPT_MISSING' USING ERRCODE='55000'; END IF;
  IF job.cancel_requested_at IS NOT NULL THEN next_state:='cancelled'; failure_code:='cancelled';
  ELSIF NOT eb_private.fn_search_scope_allowed(job.actor_id,job.scope_kind,job.scope_id,job.parameters->>'resource') THEN
    next_state:='failed'; failure_code:='denied';
  ELSIF NOT EXISTS(SELECT 1 FROM eb_private.search_reindex_targets t WHERE t.scope_kind=job.scope_kind
    AND t.scope_id=job.scope_id AND t.resource=job.parameters->>'resource' AND t.job_id=job.id
    AND t.generation=job.input_revision AND t.language=job.parameters->>'language') THEN
    next_state:='cancelled'; failure_code:='conflict'; END IF;
  IF next_state IS NOT NULL THEN
    IF NOT eb_private.fn_job_settle(target,token,fence_value,next_state,failure_code,false) THEN
      RETURN jsonb_build_object('state','lease-lost'); END IF;
    RETURN jsonb_build_object('state',next_state);
  END IF;
  IF job.progress_done<=progress_start THEN RETURN jsonb_build_object('state','no-progress'); END IF;
  IF job.max_attempts>=9007199254740991 OR job.fence>=9007199254740991 OR job.version>=9007199254740991 THEN
    RAISE EXCEPTION 'EB_JOB_CONTINUATION_EXHAUSTED' USING ERRCODE='22003'; END IF;
  stamp:=clock_timestamp();
  IF job.lease_expires_at<=stamp THEN RETURN jsonb_build_object('state','lease-lost'); END IF;
  UPDATE public.job_attempts SET outcome='succeeded',finished_at=stamp
    WHERE job_id=job.id AND attempt=job.attempts AND fence=job.fence AND outcome='started';
  UPDATE public.jobs SET state='queued',max_attempts=max_attempts+1,next_run_at=stamp,
    lease_token=NULL,lease_expires_at=NULL,heartbeat_at=NULL,error_code=NULL,
    version=version+1,updated_at=date_trunc('milliseconds',stamp) WHERE id=job.id;
  RETURN jsonb_build_object('state','yielded');
END $function$;

REVOKE ALL ON FUNCTION public.fn_job_yield(jsonb) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.fn_job_yield(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM eb_private.installation WHERE mode='hosted') THEN
    GRANT EXECUTE ON FUNCTION public.fn_job_yield(jsonb) TO service_role;
  END IF;
END $privileges$;

-- The first executable kind has a real, replay-safe transactional handler.
-- Other persisted kinds are descriptive data and never executable selectors.
-- Every worker takes the established identity lock before a job/resource lock.
CREATE FUNCTION eb_private.fn_job_settle(target_job_id uuid, claim_token uuid,
  claim_fence bigint, next_state text, failure_code text, expired boolean)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE job public.jobs%ROWTYPE; stamp timestamptz:=clock_timestamp(); outcome_value text;
BEGIN
  IF next_state IS NULL OR next_state NOT IN ('succeeded','failed','cancelled','retry-wait','uncertain')
    OR (failure_code IS NOT NULL AND failure_code NOT IN ('denied','cancelled','conflict','retry_later','unexpected'))
    OR expired IS NULL THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  PERFORM eb_private.fn_lock_identity();
  SELECT * INTO job FROM public.jobs WHERE id=target_job_id FOR UPDATE;
  stamp:=clock_timestamp();
  IF NOT FOUND OR job.state<>'running' OR job.lease_token IS DISTINCT FROM claim_token
    OR job.fence IS DISTINCT FROM claim_fence
    OR (expired AND job.lease_expires_at>stamp) OR (NOT expired AND job.lease_expires_at<=stamp) THEN RETURN false; END IF;
  IF next_state='retry-wait' AND job.attempts>=job.max_attempts THEN next_state:='failed'; END IF;
  outcome_value:=CASE next_state WHEN 'succeeded' THEN 'succeeded' WHEN 'cancelled' THEN 'cancelled'
    WHEN 'retry-wait' THEN 'retryable-error' WHEN 'uncertain' THEN 'uncertain' ELSE 'permanent-error' END;
  UPDATE public.job_attempts SET outcome=outcome_value,error_code=failure_code,finished_at=stamp
    WHERE job_id=job.id AND attempt=job.attempts AND fence=job.fence AND outcome='started';
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_JOB_ATTEMPT_MISSING' USING ERRCODE='55000'; END IF;
  UPDATE public.jobs SET state=next_state,error_code=failure_code,
    lease_token=NULL,lease_expires_at=NULL,heartbeat_at=NULL,
    next_run_at=CASE WHEN next_state='retry-wait' THEN stamp+make_interval(secs=>
      LEAST(300,2^LEAST(job.attempts,8)::integer)*(0.75+random()*0.5)) ELSE next_run_at END,
    cancel_requested_at=CASE WHEN next_state='cancelled' THEN COALESCE(cancel_requested_at,stamp) ELSE cancel_requested_at END,
    finished_at=CASE WHEN next_state IN ('succeeded','failed','cancelled') THEN stamp ELSE NULL END,
    version=version+1,updated_at=date_trunc('milliseconds',stamp)
    WHERE id=job.id AND state='running' AND lease_token=claim_token AND fence=claim_fence;
  RETURN true;
END $function$;

CREATE FUNCTION public.fn_job_claim(request jsonb) RETURNS jsonb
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
  INSERT INTO public.job_attempts(job_id,attempt,fence,started_at) VALUES(job.id,job.attempts,job.fence,stamp);
  RETURN jsonb_build_object('state','claimed','jobId',job.id,'kind',job.kind,'claimToken',token,
    'claimFence',job.fence,'leaseExpiresAt',to_char(job.lease_expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
END $function$;

CREATE FUNCTION public.fn_job_run(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE target uuid; token uuid; fence_value bigint; batch_size integer;
  job public.jobs%ROWTYPE; result jsonb; disposition text; next_state text; failure_code text; stamp timestamptz;
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['jobId','claimToken','claimFence','batchSize'])
    OR NOT eb_private.fn_json_uuid_valid(request->'jobId') OR NOT eb_private.fn_json_uuid_valid(request->'claimToken')
    OR NOT eb_private.fn_json_integer_valid(request->'claimFence',1,9007199254740991)
    OR NOT eb_private.fn_json_integer_valid(request->'batchSize',1,200) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  target:=(request->>'jobId')::uuid; token:=(request->>'claimToken')::uuid;
  fence_value:=(request->>'claimFence')::numeric::bigint; batch_size:=(request->>'batchSize')::numeric::integer;
  PERFORM eb_private.fn_lock_identity();
  SELECT * INTO job FROM public.jobs WHERE id=target FOR UPDATE;
  IF NOT FOUND OR job.state<>'running' OR job.lease_token IS DISTINCT FROM token
    OR job.fence<>fence_value OR job.lease_expires_at<=clock_timestamp() THEN
    RETURN jsonb_build_object('state','lease-lost'); END IF;
  -- This is the complete dispatch allowlist. Never resolve a persisted SQL name.
  IF job.kind<>'search.reindex' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  stamp:=clock_timestamp();
  UPDATE public.jobs SET heartbeat_at=stamp,lease_expires_at=stamp+interval '30 seconds'
    WHERE id=job.id AND lease_token=token AND fence=fence_value;
  BEGIN
    result:=eb_private.fn_search_reindex_batch(target,token,fence_value,batch_size);
    disposition:=result->>'state';
  EXCEPTION
    WHEN serialization_failure OR deadlock_detected OR lock_not_available OR query_canceled THEN
      disposition:='retry-wait'; failure_code:='retry_later';
    WHEN OTHERS THEN disposition:='failed'; failure_code:='unexpected';
  END;
  IF disposition='lease-lost' THEN RETURN jsonb_build_object('state','lease-lost'); END IF;
  IF disposition='progress' THEN RETURN result; END IF;
  CASE disposition
    WHEN 'complete' THEN next_state:='succeeded';
    WHEN 'cancelled' THEN next_state:='cancelled'; failure_code:='cancelled';
    WHEN 'superseded' THEN next_state:='cancelled'; failure_code:='conflict';
    WHEN 'denied' THEN next_state:='failed'; failure_code:='denied';
    WHEN 'retry-wait' THEN next_state:='retry-wait';
    WHEN 'failed' THEN next_state:='failed';
    ELSE RAISE EXCEPTION 'EB_JOB_DISPOSITION' USING ERRCODE='55000';
  END CASE;
  IF NOT eb_private.fn_job_settle(target,token,fence_value,next_state,failure_code,false) THEN
    RETURN jsonb_build_object('state','lease-lost'); END IF;
  IF disposition='complete' THEN RETURN result; END IF;
  SELECT state INTO next_state FROM public.jobs WHERE id=target;
  RETURN jsonb_build_object('state',next_state);
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_job_settle(uuid,uuid,bigint,text,text,boolean),
  public.fn_job_claim(jsonb),public.fn_job_run(jsonb) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_job_settle(uuid,uuid,bigint,text,text,boolean),public.fn_job_claim(jsonb),public.fn_job_run(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM eb_private.installation WHERE mode='hosted') THEN
    GRANT EXECUTE ON FUNCTION public.fn_job_claim(jsonb),public.fn_job_run(jsonb) TO service_role;
  END IF;
END $privileges$;

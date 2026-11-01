-- Register bounded backup execution while public creation remains closed.
-- Existing search continuation remains unchanged; backup expiry may recover committed progress.
CREATE FUNCTION eb_private.fn_job_continue(target uuid,token uuid,fence_value bigint,expired boolean) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE job public.jobs%ROWTYPE; completed bigint; progress_start bigint; stamp timestamptz;
BEGIN
  IF expired IS NULL THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  PERFORM eb_private.fn_lock_identity();
  SELECT * INTO job FROM public.jobs WHERE id=target FOR UPDATE;
  stamp:=clock_timestamp();
  IF NOT FOUND OR job.state<>'running' OR job.lease_token IS DISTINCT FROM token OR job.fence<>fence_value
    OR (expired AND job.lease_expires_at>stamp) OR (NOT expired AND job.lease_expires_at<=stamp) THEN
    RETURN jsonb_build_object('state','lease-lost');END IF;
  IF job.kind NOT IN ('search.reindex','backup.generate') OR (expired AND job.kind<>'backup.generate') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  IF eb_private.fn_registered_job_preflight(target)<>'ready' THEN
    RAISE EXCEPTION 'EB_JOB_DISPOSITION' USING ERRCODE='55000';END IF;
  SELECT progress_at_start INTO progress_start FROM public.job_attempts
    WHERE job_id=target AND attempt=job.attempts AND fence=job.fence AND outcome='started';
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_JOB_ATTEMPT_MISSING' USING ERRCODE='55000';END IF;
  completed:=CASE job.kind WHEN 'backup.generate' THEN eb_private.fn_backup_job_progress(target) ELSE job.progress_done END;
  IF completed<job.progress_done THEN RAISE EXCEPTION 'EB_BACKUP_CURSOR_CONFLICT' USING ERRCODE='55000';END IF;
  IF completed<=progress_start THEN RETURN jsonb_build_object('state','no-progress');END IF;
  IF job.max_attempts>=9007199254740991 OR job.fence>=9007199254740991 OR job.version>=9007199254740991 THEN
    RAISE EXCEPTION 'EB_JOB_CONTINUATION_EXHAUSTED' USING ERRCODE='22003';END IF;
  BEGIN
    stamp:=clock_timestamp();
    IF NOT expired AND job.lease_expires_at<=stamp THEN RETURN jsonb_build_object('state','lease-lost');END IF;
    UPDATE public.job_attempts SET outcome='succeeded',finished_at=stamp WHERE job_id=target AND attempt=job.attempts AND fence=job.fence AND outcome='started';
    UPDATE public.jobs SET state='queued',max_attempts=max_attempts+1,next_run_at=stamp,progress_done=completed,
      lease_token=NULL,lease_expires_at=NULL,heartbeat_at=NULL,error_code=NULL,version=version+1,updated_at=date_trunc('milliseconds',stamp) WHERE id=target;
    IF NOT expired AND job.lease_expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'EB_JOB_CONTINUATION_LATE' USING ERRCODE='P0001';END IF;
    RETURN jsonb_build_object('state','yielded');
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM='EB_JOB_CONTINUATION_LATE' THEN RETURN jsonb_build_object('state','lease-lost');END IF;RAISE;
  END;
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_job_continue(uuid,uuid,bigint,boolean) FROM PUBLIC,anon,authenticated,service_role;

-- Caller already owns the exact running claim under the identity/job locks.
-- Keep completion reconciliation in one shared helper for claim, yield and user cancellation.
CREATE FUNCTION eb_private.fn_backup_job_reconcile(target uuid,token uuid,fence_value bigint,expired boolean) RETURNS boolean
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE job public.jobs%ROWTYPE; completed bigint;
BEGIN
  IF expired IS NULL THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  PERFORM eb_private.fn_lock_identity();
  SELECT * INTO job FROM public.jobs WHERE id=target FOR UPDATE;
  IF NOT FOUND OR job.kind<>'backup.generate' OR job.state<>'running' OR job.lease_token IS DISTINCT FROM token OR job.fence<>fence_value
    OR (expired AND job.lease_expires_at>clock_timestamp()) OR (NOT expired AND job.lease_expires_at<=clock_timestamp()) THEN RETURN false;END IF;
  IF eb_private.fn_registered_job_preflight(target)<>'complete' THEN RETURN false;END IF;
  completed:=eb_private.fn_backup_job_progress(target);
  IF completed<job.progress_done THEN RAISE EXCEPTION 'EB_BACKUP_CURSOR_CONFLICT' USING ERRCODE='55000';END IF;
  BEGIN
    UPDATE public.jobs SET progress_done=completed,progress_total=completed WHERE id=target;
    IF NOT eb_private.fn_job_settle(target,token,fence_value,'succeeded',NULL,expired) THEN
      RAISE EXCEPTION 'EB_BACKUP_RECONCILE_LATE' USING ERRCODE='P0001';END IF;
    IF NOT expired AND job.lease_expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'EB_BACKUP_RECONCILE_LATE' USING ERRCODE='P0001';END IF;
    RETURN true;
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM='EB_BACKUP_RECONCILE_LATE' THEN RETURN false;END IF;RAISE;
  END;
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_backup_job_reconcile(uuid,uuid,bigint,boolean) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.fn_job_claim(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE job public.jobs%ROWTYPE; stamp timestamptz; disposition text; failure_code text; next_state text; token uuid; continued jsonb; completed bigint;
BEGIN
  IF request IS NULL OR request<>'{}'::jsonb THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  PERFORM eb_private.fn_lock_identity();stamp:=clock_timestamp();
  SELECT * INTO job FROM public.jobs
    WHERE kind IN ('search.reindex','backup.generate') AND ((state IN ('queued','retry-wait') AND next_run_at<=stamp)
      OR (state='running' AND lease_expires_at<=stamp))
    ORDER BY priority DESC,next_run_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN jsonb_build_object('state','idle');END IF;
  disposition:=eb_private.fn_registered_job_preflight(job.id);
  IF disposition='complete' THEN
    IF job.state='running' THEN
      IF NOT eb_private.fn_backup_job_reconcile(job.id,job.lease_token,job.fence,true) THEN RAISE EXCEPTION 'EB_JOB_DISPOSITION' USING ERRCODE='55000';END IF;
    ELSE
      completed:=eb_private.fn_backup_job_progress(job.id);
      IF completed<job.progress_done THEN RAISE EXCEPTION 'EB_BACKUP_CURSOR_CONFLICT' USING ERRCODE='55000';END IF;
      UPDATE public.jobs SET state='succeeded',error_code=NULL,progress_done=completed,progress_total=completed,
        finished_at=clock_timestamp(),version=version+1,updated_at=date_trunc('milliseconds',clock_timestamp()) WHERE id=job.id;
    END IF;
    RETURN jsonb_build_object('state','settled','jobId',job.id);
  END IF;
  CASE disposition
    WHEN 'cancelled' THEN next_state:='cancelled';failure_code:='cancelled';
    WHEN 'denied' THEN next_state:='failed';failure_code:='denied';
    WHEN 'superseded' THEN next_state:='cancelled';failure_code:='conflict';
    WHEN 'invalid' THEN next_state:='failed';failure_code:='unexpected';
    WHEN 'ready' THEN NULL;
    ELSE RAISE EXCEPTION 'EB_JOB_DISPOSITION' USING ERRCODE='55000';
  END CASE;
  IF job.state='running' AND next_state IS NULL AND job.kind='backup.generate' THEN
    continued:=eb_private.fn_job_continue(job.id,job.lease_token,job.fence,true);
    IF continued->>'state'='yielded' THEN RETURN jsonb_build_object('state','settled','jobId',job.id);END IF;
    IF continued->>'state'<>'no-progress' THEN RAISE EXCEPTION 'EB_JOB_DISPOSITION' USING ERRCODE='55000';END IF;
  END IF;
  IF next_state IS NULL AND job.attempts>=job.max_attempts THEN next_state:='failed';failure_code:='retry_later';END IF;
  IF job.state='running' THEN
    PERFORM eb_private.fn_job_settle(job.id,job.lease_token,job.fence,COALESCE(next_state,'retry-wait'),COALESCE(failure_code,'retry_later'),true);
    RETURN jsonb_build_object('state','settled','jobId',job.id);
  END IF;
  IF next_state IS NOT NULL THEN
    UPDATE public.jobs SET state=next_state,error_code=failure_code,finished_at=stamp,
      cancel_requested_at=CASE WHEN next_state='cancelled' THEN COALESCE(cancel_requested_at,stamp) ELSE cancel_requested_at END,
      version=version+1,updated_at=date_trunc('milliseconds',stamp) WHERE id=job.id;
    RETURN jsonb_build_object('state','settled','jobId',job.id);
  END IF;
  token:=gen_random_uuid();stamp:=clock_timestamp();
  UPDATE public.jobs SET state='running',attempts=attempts+1,fence=fence+1,lease_token=token,
    heartbeat_at=stamp,lease_expires_at=stamp+interval '30 seconds',error_code=NULL,
    version=version+1,updated_at=date_trunc('milliseconds',stamp) WHERE id=job.id RETURNING * INTO job;
  INSERT INTO public.job_attempts(job_id,attempt,fence,started_at,progress_at_start) VALUES(job.id,job.attempts,job.fence,stamp,job.progress_done);
  RETURN jsonb_build_object('state','claimed','jobId',job.id,'kind',job.kind,'claimToken',token,
    'claimFence',job.fence,'leaseExpiresAt',to_char(job.lease_expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
END $function$;

CREATE OR REPLACE FUNCTION public.fn_job_yield(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE target uuid; token uuid; fence_value bigint; job public.jobs%ROWTYPE; disposition text; next_state text; failure_code text;
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['jobId','claimToken','claimFence'])
    OR NOT eb_private.fn_json_uuid_valid(request->'jobId') OR NOT eb_private.fn_json_uuid_valid(request->'claimToken')
    OR NOT eb_private.fn_json_integer_valid(request->'claimFence',1,9007199254740991) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  target:=(request->>'jobId')::uuid;token:=(request->>'claimToken')::uuid;fence_value:=(request->>'claimFence')::numeric::bigint;
  PERFORM eb_private.fn_lock_identity();SELECT * INTO job FROM public.jobs WHERE id=target FOR UPDATE;
  IF NOT FOUND OR job.state<>'running' OR job.lease_token IS DISTINCT FROM token OR job.fence<>fence_value OR job.lease_expires_at<=clock_timestamp() THEN
    RETURN jsonb_build_object('state','lease-lost');END IF;
  IF job.kind NOT IN ('search.reindex','backup.generate') THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.job_attempts WHERE job_id=target AND attempt=job.attempts AND fence=job.fence AND outcome='started') THEN
    RAISE EXCEPTION 'EB_JOB_ATTEMPT_MISSING' USING ERRCODE='55000';END IF;
  disposition:=eb_private.fn_registered_job_preflight(target);
  IF disposition='complete' THEN
    RETURN jsonb_build_object('state',CASE WHEN eb_private.fn_backup_job_reconcile(target,token,fence_value,false) THEN 'complete' ELSE 'lease-lost' END);
  END IF;
  IF disposition='ready' THEN RETURN eb_private.fn_job_continue(target,token,fence_value,false);END IF;
  CASE disposition
    WHEN 'cancelled' THEN next_state:='cancelled';failure_code:='cancelled';
    WHEN 'denied' THEN next_state:='failed';failure_code:='denied';
    WHEN 'superseded' THEN next_state:='cancelled';failure_code:='conflict';
    WHEN 'invalid' THEN next_state:='failed';failure_code:='unexpected';
    ELSE RAISE EXCEPTION 'EB_JOB_DISPOSITION' USING ERRCODE='55000';
  END CASE;
  IF NOT eb_private.fn_job_settle(target,token,fence_value,next_state,failure_code,false) THEN RETURN jsonb_build_object('state','lease-lost');END IF;
  RETURN jsonb_build_object('state',next_state);
END $function$;

CREATE OR REPLACE FUNCTION eb_private.fn_job_visible(target_job_id uuid, actor uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $function$
  SELECT COALESCE(EXISTS(SELECT 1 FROM public.jobs j WHERE j.id=target_job_id
    AND j.actor_id=actor AND eb_private.fn_identity_active(actor)
    AND EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor)
    AND CASE j.scope_kind
      WHEN 'personal' THEN j.scope_id=actor
      WHEN 'budget' THEN EXISTS(SELECT 1 FROM public.budget_access a JOIN public.budgets b ON b.id=a.budget_id
        WHERE a.user_id=actor AND a.budget_id=j.scope_id AND (j.kind<>'backup.generate' OR a.role='owner'))
      WHEN 'instance' THEN EXISTS(SELECT 1 FROM public.instance_members m CROSS JOIN eb_private.identity_state s
        WHERE m.user_id=actor AND m.role='administrator' AND s.instance_id=j.scope_id)
      ELSE false END),false);
$function$;

CREATE OR REPLACE FUNCTION public.fn_job_cancel(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid; target uuid; request_id_value uuid; expected bigint; job public.jobs%ROWTYPE;
  prior public.mutation_receipts%ROWTYPE; fingerprint text; result jsonb; revision_value bigint; stamp timestamptz;
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['jobId','requestId','expectedVersion'])
    OR NOT eb_private.fn_json_uuid_valid(request->'jobId') OR NOT eb_private.fn_json_uuid_valid(request->'requestId')
    OR NOT eb_private.fn_json_integer_valid(request->'expectedVersion',1,9007199254740991) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  PERFORM eb_private.fn_lock_identity(); actor:=eb_private.fn_current_actor();
  IF actor IS NULL THEN RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor) THEN RAISE EXCEPTION 'EB_MEMBERSHIP_REQUIRED' USING ERRCODE='42501'; END IF;
  target:=(request->>'jobId')::uuid; request_id_value:=(request->>'requestId')::uuid;
  expected:=(request->>'expectedVersion')::numeric::bigint;
  IF NOT eb_private.fn_job_visible(target,actor) THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  fingerprint:=encode(sha256(convert_to(jsonb_build_object('jobId',target,'requestId',request_id_value,'expectedVersion',expected)::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.mutation_receipts WHERE actor_id=actor AND request_id=request_id_value;
  IF FOUND THEN
    IF prior.command<>'job.cancel' OR prior.input_sha256<>fingerprint THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023'; END IF;
    RETURN prior.result;
  END IF;
  SELECT * INTO job FROM public.jobs WHERE id=target FOR UPDATE;
  IF job.version<>expected THEN RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001'; END IF;
  IF job.kind NOT IN ('search.reindex','backup.generate') THEN RAISE EXCEPTION 'EB_JOB_KIND_UNAVAILABLE' USING ERRCODE='55000'; END IF;
  stamp:=clock_timestamp();
  IF job.state IN ('queued','retry-wait','running') AND job.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003'; END IF;
  IF job.kind='backup.generate' AND job.state IN ('running','queued','retry-wait') AND eb_private.fn_registered_job_preflight(target)='complete' THEN
    IF job.state='running' THEN
      IF NOT eb_private.fn_backup_job_reconcile(target,job.lease_token,job.fence,job.lease_expires_at<=clock_timestamp()) THEN
        RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
    ELSE
      revision_value:=eb_private.fn_backup_job_progress(target);
      IF revision_value<job.progress_done THEN RAISE EXCEPTION 'EB_BACKUP_CURSOR_CONFLICT' USING ERRCODE='55000';END IF;
      UPDATE public.jobs SET state='succeeded',error_code=NULL,progress_done=revision_value,progress_total=revision_value,
        finished_at=stamp,version=version+1,updated_at=date_trunc('milliseconds',stamp) WHERE id=target;
    END IF;
  ELSIF job.state='running' THEN
    IF NOT eb_private.fn_job_settle(target,job.lease_token,job.fence,'cancelled','cancelled',job.lease_expires_at<=clock_timestamp()) THEN
      RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001'; END IF;
  ELSIF job.state IN ('queued','retry-wait') THEN
    UPDATE public.jobs SET state='cancelled',cancel_requested_at=stamp,finished_at=stamp,error_code='cancelled',
      version=version+1,updated_at=date_trunc('milliseconds',stamp) WHERE id=target;
  ELSIF job.state='uncertain' THEN
    RAISE EXCEPTION 'EB_JOB_KIND_UNAVAILABLE' USING ERRCODE='55000';
  END IF;
  result:=jsonb_build_object('requestId',request_id_value,'job',eb_private.fn_job_json(target));
  SELECT revision INTO revision_value FROM public.scope_revisions WHERE kind='personal' AND id=actor;
  IF COALESCE(revision_value,0)=0 THEN revision_value:=eb_private.fn_publish_job_change(target); END IF;
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision)
    VALUES(actor,request_id_value,'personal',actor,'job.cancel',fingerprint,result,revision_value);
  RETURN result;
END $function$;


-- Durable backup phase selection and publication settlement. Public creation remains closed.
CREATE FUNCTION eb_private.fn_backup_job_allowed(actor uuid,target_budget uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $function$
  SELECT eb_private.fn_identity_active(actor)
    AND EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor)
    AND EXISTS(SELECT 1 FROM public.budget_access a JOIN public.budgets b ON b.id=a.budget_id
      WHERE a.user_id=actor AND a.budget_id=target_budget AND a.role='owner');
$function$;

-- Progress uses verified bytes so a large zero-row fragment still earns continuation.
-- Catalog/image/publication milestones are durable additions, never attempted effects.
CREATE FUNCTION eb_private.fn_backup_job_progress(target_job uuid) RETURNS bigint
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $function$
DECLARE completed numeric;
BEGIN
  SELECT 1::numeric+COALESCE(u.completed_bytes,0)
    +CASE WHEN c.generation_id IS NULL THEN 0 WHEN c.next_position IS NULL THEN c.page_count::numeric+1
      ELSE c.page_count::numeric-c.next_position END
    +COALESCE(i.verified_count,0)+CASE WHEN p.generation_id IS NULL THEN 0 ELSE 1 END
  INTO completed FROM eb_private.backup_snapshots s
    LEFT JOIN eb_private.backup_upload_progress u ON u.generation_id=s.generation_id
    LEFT JOIN eb_private.backup_catalog_progress c ON c.generation_id=s.generation_id
    LEFT JOIN eb_private.backup_image_progress i ON i.generation_id=s.generation_id
    LEFT JOIN eb_private.backup_publications p ON p.generation_id=s.generation_id
    WHERE s.job_id=target_job;
  IF NOT FOUND THEN RETURN 0;END IF;
  IF completed<0 OR completed>9007199254740991 THEN RAISE EXCEPTION 'EB_JOB_PROGRESS_OVERFLOW' USING ERRCODE='22003';END IF;
  RETURN completed::bigint;
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_backup_job_allowed(uuid,uuid),eb_private.fn_backup_job_progress(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION eb_private.fn_job_settle(target_job_id uuid, claim_token uuid,
  claim_fence bigint, next_state text, failure_code text, expired boolean)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE job public.jobs%ROWTYPE; stamp timestamptz:=clock_timestamp(); outcome_value text;
BEGIN
  IF next_state IS NULL OR next_state NOT IN ('succeeded','failed','cancelled','retry-wait','uncertain')
    OR (failure_code IS NOT NULL AND failure_code NOT IN ('denied','cancelled','conflict','retry_later','unexpected','invalid_image','file_unavailable','recovery_required','dependency_conflict','invalid_input'))
    OR expired IS NULL THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  PERFORM eb_private.fn_lock_identity();
  SELECT * INTO job FROM public.jobs WHERE id=target_job_id FOR UPDATE;
  stamp:=clock_timestamp();
  IF NOT FOUND OR job.state<>'running' OR job.lease_token IS DISTINCT FROM claim_token
    OR job.fence IS DISTINCT FROM claim_fence
    OR (expired AND job.lease_expires_at>stamp) OR (NOT expired AND job.lease_expires_at<=stamp) THEN RETURN false; END IF;
  IF failure_code IN ('invalid_image','file_unavailable','recovery_required','dependency_conflict','invalid_input') AND job.kind<>'backup.generate' THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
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

CREATE OR REPLACE FUNCTION eb_private.fn_job_json(target_job_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $function$
  SELECT jsonb_build_object('id',j.id,'scope',jsonb_build_object('kind',j.scope_kind,'id',j.scope_id),
    'kind',j.kind,'state',j.state,'attempts',j.attempts,'maxAttempts',j.max_attempts,
    'nextRunAt',to_char(j.next_run_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'progressDone',j.progress_done,'progressTotal',j.progress_total,
    'cancelRequestedAt',to_char(j.cancel_requested_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'finishedAt',to_char(j.finished_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'createdAt',to_char(j.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updatedAt',to_char(j.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'version',j.version,
    'error',CASE WHEN j.error_code IS NULL THEN NULL ELSE jsonb_build_object(
      'code',CASE WHEN j.error_code='conflict' THEN 'version_conflict' WHEN j.error_code IN ('denied','cancelled','retry_later') THEN j.error_code WHEN j.kind='backup.generate' AND j.error_code IN ('invalid_image','file_unavailable','recovery_required','dependency_conflict','invalid_input') THEN j.error_code ELSE 'capability_unavailable' END,
      'parameters','{}'::jsonb,'retryable',j.error_code='retry_later') END)
  FROM public.jobs j WHERE j.id=target_job_id;
$function$;

CREATE FUNCTION eb_private.fn_registered_job_preflight(target_job uuid) RETURNS text
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $function$
DECLARE job public.jobs%ROWTYPE;
BEGIN
  SELECT * INTO STRICT job FROM public.jobs WHERE id=target_job;
  IF job.kind NOT IN ('search.reindex','backup.generate') THEN RETURN 'invalid';END IF;
  IF job.kind='backup.generate' THEN
    IF job.scope_kind<>'budget' OR job.parameters<>'{}'::jsonb THEN RETURN 'invalid';END IF;
    -- A committed publication wins over a later cancellation or permission change.
    IF EXISTS(SELECT 1 FROM eb_private.backup_snapshots s
      JOIN eb_private.backup_publications p ON p.generation_id=s.generation_id
      JOIN public.backup_generations g ON g.id=s.generation_id AND g.budget_id=s.budget_id
      WHERE s.job_id=job.id AND s.actor_id=job.actor_id AND s.budget_id=job.scope_id
        AND g.state='published' AND g.verified_at IS NOT NULL AND g.published_at IS NOT NULL) THEN RETURN 'complete';END IF;
  END IF;
  IF job.cancel_requested_at IS NOT NULL THEN RETURN 'cancelled';END IF;
  IF job.kind='search.reindex' THEN
    IF NOT eb_private.fn_search_scope_allowed(job.actor_id,job.scope_kind,job.scope_id,job.parameters->>'resource') THEN RETURN 'denied';END IF;
    IF NOT EXISTS(SELECT 1 FROM eb_private.search_reindex_targets t WHERE t.scope_kind=job.scope_kind
      AND t.scope_id=job.scope_id AND t.resource=job.parameters->>'resource' AND t.job_id=job.id
      AND t.generation=job.input_revision AND t.language=job.parameters->>'language') THEN RETURN 'superseded';END IF;
  ELSIF NOT eb_private.fn_backup_job_allowed(job.actor_id,job.scope_id) THEN RETURN 'denied';END IF;
  RETURN 'ready';
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_registered_job_preflight(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.fn_backup_job(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE target uuid; token uuid; fence_value bigint; operation text; failure_code text; disposition text;
  job public.jobs%ROWTYPE; snapshot eb_private.backup_snapshots%ROWTYPE; deadline timestamptz;
  stamp timestamptz; completed bigint; phase text; result jsonb; settled boolean;
BEGIN
  operation:=request->>'operation';
  IF operation NOT IN ('next','fail') OR operation IS NULL
    OR NOT eb_private.fn_json_object_shape(request,CASE operation WHEN 'next' THEN ARRAY['operation','jobId','claimToken','claimFence']
      ELSE ARRAY['operation','jobId','claimToken','claimFence','errorCode'] END)
    OR NOT eb_private.fn_json_uuid_valid(request->'jobId') OR NOT eb_private.fn_json_uuid_valid(request->'claimToken')
    OR NOT eb_private.fn_json_integer_valid(request->'claimFence',1,9007199254740991) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  IF operation='fail' AND (jsonb_typeof(request->'errorCode') IS DISTINCT FROM 'string'
    OR request->>'errorCode' NOT IN ('invalid_image','file_unavailable','recovery_required','dependency_conflict','invalid_input')) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  target:=(request->>'jobId')::uuid;token:=(request->>'claimToken')::uuid;fence_value:=(request->>'claimFence')::numeric::bigint;
  PERFORM eb_private.fn_lock_identity();
  SELECT * INTO job FROM public.jobs WHERE id=target FOR UPDATE;
  IF NOT FOUND OR job.state<>'running' OR job.lease_token IS DISTINCT FROM token OR job.fence<>fence_value OR job.lease_expires_at<=clock_timestamp() THEN
    RETURN jsonb_build_object('state','lease-lost','jobId',target);END IF;
  IF job.kind<>'backup.generate' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.job_attempts WHERE job_id=job.id AND attempt=job.attempts AND fence=job.fence AND outcome='started') THEN
    RAISE EXCEPTION 'EB_JOB_ATTEMPT_MISSING' USING ERRCODE='55000';END IF;
  deadline:=job.lease_expires_at;
  BEGIN
    disposition:=eb_private.fn_registered_job_preflight(target);
    stamp:=clock_timestamp();
    UPDATE public.jobs SET heartbeat_at=stamp,lease_expires_at=stamp+interval '30 seconds' WHERE id=target;
    IF disposition='ready' AND operation='fail' THEN disposition:='failed';failure_code:=request->>'errorCode';END IF;
    IF disposition='ready' THEN
      SELECT * INTO snapshot FROM eb_private.backup_snapshots WHERE job_id=target;
      IF NOT FOUND THEN
        result:=eb_private.fn_backup_snapshot_capture(target,token,fence_value);
        CASE result->>'state'
          WHEN 'snapshot-ready' THEN NULL;
          WHEN 'recovery-required' THEN disposition:='failed';failure_code:='recovery_required';
          WHEN 'dependency-required' THEN disposition:='failed';failure_code:='dependency_conflict';
          WHEN 'cancelled' THEN disposition:='cancelled';
          WHEN 'denied' THEN disposition:='denied';
          WHEN 'lease-lost' THEN disposition:='lease-lost';
          ELSE disposition:='failed';failure_code:='unexpected';
        END CASE;
        IF disposition='ready' THEN SELECT * INTO STRICT snapshot FROM eb_private.backup_snapshots WHERE job_id=target;END IF;
      END IF;
      IF disposition='ready' THEN
        IF NOT EXISTS(SELECT 1 FROM public.backup_generations WHERE id=snapshot.generation_id AND state='pending') THEN
          disposition:='failed';failure_code:='unexpected';
        ELSIF NOT EXISTS(SELECT 1 FROM eb_private.backup_upload_progress WHERE generation_id=snapshot.generation_id AND cursor_row IS NULL AND completed_rows=snapshot.row_count AND completed_bytes=snapshot.byte_count) THEN phase:='data';
        ELSIF NOT EXISTS(SELECT 1 FROM eb_private.backup_catalog_progress WHERE generation_id=snapshot.generation_id AND next_position IS NULL) THEN phase:='catalog';
        ELSIF NOT EXISTS(SELECT 1 FROM eb_private.backup_image_progress WHERE generation_id=snapshot.generation_id AND verified_count=snapshot.image_count) THEN phase:='image';
        ELSE
          result:=eb_private.fn_backup_publish(target,token,fence_value);
          CASE result->>'state'
            WHEN 'generation-published' THEN disposition:='complete';
            WHEN 'generation-superseded' THEN disposition:='superseded';
            WHEN 'cancelled' THEN disposition:='cancelled';
            WHEN 'denied' THEN disposition:='denied';
            WHEN 'lease-lost' THEN disposition:='lease-lost';
            ELSE disposition:='failed';failure_code:='unexpected';
          END CASE;
        END IF;
      END IF;
    END IF;
    completed:=eb_private.fn_backup_job_progress(target);
    IF completed<job.progress_done THEN RAISE EXCEPTION 'EB_BACKUP_CURSOR_CONFLICT' USING ERRCODE='55000';END IF;
    IF completed>job.progress_done THEN
      UPDATE public.jobs SET progress_done=completed,version=version+1,updated_at=date_trunc('milliseconds',clock_timestamp()) WHERE id=target;
    END IF;
    IF disposition='ready' THEN
      result:=jsonb_build_object('state','backup-work','jobId',target,'generationId',snapshot.generation_id,'phase',phase,'progressDone',completed);
    ELSIF disposition='lease-lost' THEN result:=jsonb_build_object('state','lease-lost','jobId',target);
    ELSE
      IF disposition='complete' THEN
        UPDATE public.jobs SET progress_total=completed WHERE id=target;
        settled:=eb_private.fn_job_settle(target,token,fence_value,'succeeded',NULL,false);
      ELSIF disposition IN ('cancelled','superseded') THEN
        settled:=eb_private.fn_job_settle(target,token,fence_value,'cancelled',CASE disposition WHEN 'cancelled' THEN 'cancelled' ELSE 'conflict' END,false);
      ELSE
        failure_code:=CASE disposition WHEN 'denied' THEN 'denied' WHEN 'invalid' THEN 'unexpected' ELSE COALESCE(failure_code,'unexpected') END;
        settled:=eb_private.fn_job_settle(target,token,fence_value,'failed',failure_code,false);
      END IF;
      IF settled AND disposition='complete' THEN
        SELECT * INTO STRICT snapshot FROM eb_private.backup_snapshots WHERE job_id=target;
        result:=jsonb_build_object('state','complete','jobId',target,'generationId',snapshot.generation_id,'progressDone',completed);
      ELSE
      result:=jsonb_build_object('state',CASE WHEN NOT settled THEN 'lease-lost' WHEN disposition='superseded' THEN 'cancelled' WHEN disposition='invalid' THEN 'failed' ELSE disposition END,'jobId',target);
      END IF;
    END IF;
    -- Even heartbeat refresh and final settlement cannot revive the original expired lease.
    IF deadline<=clock_timestamp() THEN RAISE EXCEPTION 'EB_BACKUP_JOB_LATE' USING ERRCODE='P0001';END IF;
    RETURN result;
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM='EB_BACKUP_JOB_LATE' THEN RETURN jsonb_build_object('state','lease-lost','jobId',target);END IF;RAISE;
  END;
END $function$;
REVOKE ALL ON FUNCTION public.fn_backup_job(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_backup_job(jsonb) TO service_role;

-- Published backup output wins over a later disposal cancellation, as in fn_job_cancel.
CREATE OR REPLACE FUNCTION eb_private.fn_dispose_budget_job(target_job uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE job public.jobs%ROWTYPE; completed bigint; stamp timestamptz;
BEGIN
  PERFORM eb_private.fn_lock_identity();
  SELECT * INTO STRICT job FROM public.jobs WHERE id=target_job FOR UPDATE;
  IF job.scope_kind<>'budget' OR job.kind NOT IN ('search.reindex','backup.generate') OR job.state='uncertain' THEN
    RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE='23503';END IF;
  IF job.state NOT IN ('queued','retry-wait','running') THEN RETURN;END IF;
  IF job.version>=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
  IF job.kind='backup.generate' AND eb_private.fn_registered_job_preflight(job.id)='complete' THEN
    IF job.state='running' THEN
      IF NOT eb_private.fn_backup_job_reconcile(job.id,job.lease_token,job.fence,job.lease_expires_at<=clock_timestamp()) THEN
        RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
    ELSE
      completed:=eb_private.fn_backup_job_progress(job.id);
      IF completed<job.progress_done THEN RAISE EXCEPTION 'EB_BACKUP_CURSOR_CONFLICT' USING ERRCODE='55000';END IF;
      stamp:=date_trunc('milliseconds',clock_timestamp());
      UPDATE public.jobs SET state='succeeded',error_code=NULL,progress_done=completed,progress_total=completed,
        finished_at=stamp,version=version+1,updated_at=stamp WHERE id=job.id;
    END IF;
  ELSE
    PERFORM eb_private.fn_cancel_disposal_job(job.id);
  END IF;
END $function$;

CREATE FUNCTION eb_private.fn_job_visible(target_job_id uuid, actor uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $function$
  SELECT COALESCE(EXISTS(SELECT 1 FROM public.jobs j WHERE j.id=target_job_id
    AND j.actor_id=actor AND eb_private.fn_identity_active(actor)
    AND EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor)
    AND CASE j.scope_kind
      WHEN 'personal' THEN j.scope_id=actor
      WHEN 'budget' THEN EXISTS(SELECT 1 FROM public.budget_access a JOIN public.budgets b ON b.id=a.budget_id
        WHERE a.user_id=actor AND a.budget_id=j.scope_id)
      WHEN 'instance' THEN EXISTS(SELECT 1 FROM public.instance_members m CROSS JOIN eb_private.identity_state s
        WHERE m.user_id=actor AND m.role='administrator' AND s.instance_id=j.scope_id)
      ELSE false END),false);
$function$;

CREATE FUNCTION eb_private.fn_job_json(target_job_id uuid) RETURNS jsonb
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
      'code',CASE WHEN j.error_code='conflict' THEN 'version_conflict' WHEN j.error_code IN ('denied','cancelled','retry_later') THEN j.error_code ELSE 'capability_unavailable' END,
      'parameters','{}'::jsonb,'retryable',j.error_code='retry_later') END)
  FROM public.jobs j WHERE j.id=target_job_id;
$function$;

CREATE FUNCTION public.fn_job_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid; target uuid;
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['jobId']) OR NOT eb_private.fn_json_uuid_valid(request->'jobId') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  actor:=eb_private.fn_current_actor();
  IF actor IS NULL THEN RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor) THEN RAISE EXCEPTION 'EB_MEMBERSHIP_REQUIRED' USING ERRCODE='42501'; END IF;
  target:=(request->>'jobId')::uuid;
  IF NOT eb_private.fn_job_visible(target,actor) THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  RETURN eb_private.fn_job_json(target);
END $function$;

-- Personal identifier events never expose worker claims or job parameters.
CREATE FUNCTION eb_private.fn_publish_job_change(target_job_id uuid) RETURNS bigint
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE job public.jobs%ROWTYPE; revision_value bigint;
BEGIN
  SELECT * INTO STRICT job FROM public.jobs WHERE id=target_job_id;
  INSERT INTO public.scope_revisions(kind,id,revision) VALUES('personal',job.actor_id,0) ON CONFLICT DO NOTHING;
  UPDATE public.scope_revisions SET revision=revision+1,updated_at=date_trunc('milliseconds',clock_timestamp())
    WHERE kind='personal' AND id=job.actor_id AND revision<9007199254740991 RETURNING revision INTO revision_value;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_REVISION_OVERFLOW' USING ERRCODE='22003'; END IF;
  INSERT INTO public.scope_changes(scope_kind,scope_id,revision,ordinal,entity_kind,entity_id,entity_version,operation)
    VALUES('personal',job.actor_id,revision_value,1,'job',job.id,job.version,'upsert');
  INSERT INTO public.change_delivery(scope_kind,scope_id,revision) VALUES('personal',job.actor_id,revision_value);
  RETURN revision_value;
END $function$;

CREATE FUNCTION eb_private.fn_record_job_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
BEGIN
  IF TG_OP='UPDATE' AND NEW.version=OLD.version THEN RETURN NULL; END IF;
  PERFORM eb_private.fn_publish_job_change(NEW.id);
  RETURN NULL;
END $function$;
CREATE TRIGGER tr_job_change AFTER INSERT OR UPDATE OF version ON public.jobs
  FOR EACH ROW EXECUTE FUNCTION eb_private.fn_record_job_change();

CREATE FUNCTION public.fn_job_cancel(request jsonb) RETURNS jsonb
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
  IF job.kind<>'search.reindex' THEN RAISE EXCEPTION 'EB_JOB_KIND_UNAVAILABLE' USING ERRCODE='55000'; END IF;
  stamp:=clock_timestamp();
  IF job.state IN ('queued','retry-wait','running') AND job.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003'; END IF;
  IF job.state='running' THEN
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

CREATE FUNCTION public.fn_search_reindex(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid; result jsonb; job public.jobs%ROWTYPE; prior public.mutation_receipts%ROWTYPE;
  request_id_value uuid; fingerprint text; revision_value bigint;
BEGIN
  actor:=eb_private.fn_require_mutation_actor();
  -- The existing command owns canonicalization, permissions, generation and replay.
  result:=eb_private.fn_search_reindex_request(request);
  request_id_value:=(result->>'requestId')::uuid;
  SELECT * INTO STRICT job FROM public.jobs WHERE id=(result->>'jobId')::uuid;
  fingerprint:=encode(sha256(convert_to(jsonb_build_object('requestId',request_id_value,
    'scopeKind',job.scope_kind,'scopeId',job.scope_id,'parameters',job.parameters)::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.mutation_receipts WHERE actor_id=actor AND request_id=request_id_value;
  IF FOUND THEN
    IF prior.command<>'search.reindex' OR prior.input_sha256<>fingerprint THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023'; END IF;
    RETURN prior.result;
  END IF;
  SELECT revision INTO revision_value FROM public.scope_revisions WHERE kind='personal' AND id=actor;
  IF COALESCE(revision_value,0)=0 THEN revision_value:=eb_private.fn_publish_job_change(job.id); END IF;
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision)
    VALUES(actor,request_id_value,'personal',actor,'search.reindex',fingerprint,result,revision_value);
  RETURN result;
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_job_visible(uuid,uuid),eb_private.fn_job_json(uuid),
  eb_private.fn_publish_job_change(uuid),eb_private.fn_record_job_change(),
  public.fn_job_read(jsonb),public.fn_job_cancel(jsonb),public.fn_search_reindex(jsonb) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_job_visible(uuid,uuid),eb_private.fn_job_json(uuid),eb_private.fn_publish_job_change(uuid),eb_private.fn_record_job_change(),public.fn_job_read(jsonb),public.fn_job_cancel(jsonb),public.fn_search_reindex(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM eb_private.installation WHERE mode='local') THEN
    GRANT EXECUTE ON FUNCTION public.fn_job_read(jsonb),public.fn_job_cancel(jsonb),public.fn_search_reindex(jsonb) TO eb_local_app;
  ELSE
    GRANT EXECUTE ON FUNCTION public.fn_job_read(jsonb),public.fn_job_cancel(jsonb),public.fn_search_reindex(jsonb) TO authenticated;
  END IF;
END $privileges$;

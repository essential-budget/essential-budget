-- Hosted owners enqueue durable work; receipts never claim successful recovery.
CREATE FUNCTION eb_private.fn_backup_require_owner(target_budget uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid;
BEGIN
  actor:=eb_private.fn_current_actor();
  IF actor IS NULL THEN RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE='42501';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor) THEN RAISE EXCEPTION 'EB_MEMBERSHIP_REQUIRED' USING ERRCODE='42501';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.budget_access a JOIN public.budgets b ON b.id=a.budget_id WHERE a.budget_id=target_budget AND a.user_id=actor AND a.role='owner') THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  RETURN actor;
END $function$;

CREATE FUNCTION public.fn_backup_create(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid; target uuid; request_id_value uuid; scope_kind text; fingerprint text;
  prior public.mutation_receipts%ROWTYPE; result jsonb; job_id_value uuid; revision_value bigint; input_revision_value bigint;
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['requestId','scope','kind']) OR NOT eb_private.fn_json_uuid_valid(request->'requestId')
    OR jsonb_typeof(request->'kind') IS DISTINCT FROM 'string' OR request->>'kind' NOT IN ('full','incremental','logical') THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  scope_kind:=request->'scope'->>'kind';
  IF scope_kind='budget' AND eb_private.fn_json_object_shape(request->'scope',ARRAY['kind','budgetId']) AND eb_private.fn_json_uuid_valid(request->'scope'->'budgetId') THEN
    target:=(request->'scope'->>'budgetId')::uuid;
  ELSIF scope_kind IN ('local-instance','personal-assets') AND eb_private.fn_json_object_shape(request->'scope',ARRAY['kind']) THEN
    target:=NULL;
  ELSE RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  actor:=eb_private.fn_require_mutation_actor();
  IF scope_kind<>'budget' OR request->>'kind'<>'logical' THEN RAISE EXCEPTION 'EB_JOB_KIND_UNAVAILABLE' USING ERRCODE='55000';END IF;
  PERFORM eb_private.fn_backup_require_owner(target);
  request_id_value:=(request->>'requestId')::uuid;
  fingerprint:=encode(sha256(convert_to(jsonb_build_object('requestId',request_id_value,'scope',jsonb_build_object('kind','budget','budgetId',target),'kind','logical')::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.mutation_receipts WHERE actor_id=actor AND request_id=request_id_value;
  IF FOUND THEN
    IF prior.command<>'backup.create' OR prior.input_sha256<>fingerprint THEN RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
    RETURN prior.result;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM eb_private.budget_recovery_keys WHERE budget_id=target) THEN RAISE EXCEPTION 'EB_RECOVERY_REQUIRED' USING ERRCODE='55000';END IF;
  INSERT INTO public.scope_revisions(kind,id,revision) VALUES('budget',target,0) ON CONFLICT DO NOTHING;
  SELECT revision INTO STRICT input_revision_value FROM public.scope_revisions WHERE kind='budget' AND id=target;
  INSERT INTO public.jobs(actor_id,scope_kind,scope_id,kind,idempotency_key,input_revision)
    VALUES(actor,'budget',target,'backup.generate',request_id_value::text,input_revision_value) RETURNING id INTO job_id_value;
  -- The job insertion publishes its personal identifier event in this transaction.
  SELECT revision INTO STRICT revision_value FROM public.scope_revisions WHERE kind='personal' AND id=actor;
  result:=jsonb_build_object('requestId',request_id_value,'jobId',job_id_value);
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision)
    VALUES(actor,request_id_value,'personal',actor,'backup.create',fingerprint,result,revision_value);
  RETURN result;
END $function$;

CREATE FUNCTION eb_private.fn_backup_generation_json(target_generation uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
  SELECT jsonb_build_object('id',g.id,'scope',jsonb_build_object('kind','budget','budgetId',g.budget_id),
    'kind',g.kind,'parentId',g.parent_id,'state',g.state,'formatVersion',g.format_version,'schemaChecksum',g.schema_checksum,
    'keyFingerprint',g.key_fingerprint,'manifestSha256',g.manifest_sha256,
    'verifiedAt',to_char(g.verified_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'publishedAt',to_char(g.published_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'createdAt',to_char(g.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'version',g.version)
  FROM public.backup_generations g WHERE g.id=target_generation AND g.scope='budget' AND g.kind='logical';
$function$;

CREATE FUNCTION public.fn_backup_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE target uuid; owner_budget uuid; result jsonb;
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['generationId']) OR NOT eb_private.fn_json_uuid_valid(request->'generationId') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  target:=(request->>'generationId')::uuid;
  SELECT budget_id INTO owner_budget FROM public.backup_generations WHERE id=target AND scope='budget' AND kind='logical';
  PERFORM eb_private.fn_backup_require_owner(owner_budget);
  result:=eb_private.fn_backup_generation_json(target);
  IF result IS NULL THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  RETURN result;
END $function$;

CREATE FUNCTION eb_private.fn_backup_page_input(request jsonb) RETURNS void
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE cursor_value jsonb; stamp timestamptz;
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['budgetId','limit','cursor']) OR NOT eb_private.fn_json_uuid_valid(request->'budgetId')
    OR NOT eb_private.fn_json_integer_valid(request->'limit',1,50) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  cursor_value:=request->'cursor';
  IF cursor_value='null'::jsonb THEN RETURN;END IF;
  IF NOT eb_private.fn_json_object_shape(cursor_value,ARRAY['createdAt','id']) OR NOT eb_private.fn_json_uuid_valid(cursor_value->'id')
    OR jsonb_typeof(cursor_value->'createdAt') IS DISTINCT FROM 'string' OR cursor_value->>'createdAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$' THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  stamp:=(cursor_value->>'createdAt')::timestamptz;
  IF to_char(stamp AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')<>cursor_value->>'createdAt' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';
END $function$;

CREATE INDEX idx_backup_generations_discovery ON public.backup_generations(budget_id,created_at DESC,id DESC) WHERE scope='budget' AND kind='logical' AND state='published';
CREATE INDEX idx_backup_jobs_discovery ON public.jobs(actor_id,scope_id,created_at DESC,id DESC) WHERE scope_kind='budget' AND kind='backup.generate';

CREATE FUNCTION public.fn_backup_list(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE target uuid; limit_value integer; after_time timestamptz; after_id uuid; items jsonb; more boolean; last_item jsonb; current_id uuid;
BEGIN
  PERFORM eb_private.fn_backup_page_input(request);target:=(request->>'budgetId')::uuid;limit_value:=(request->>'limit')::numeric::integer;
  PERFORM eb_private.fn_backup_require_owner(target);
  IF request->'cursor'<>'null'::jsonb THEN after_time:=(request->'cursor'->>'createdAt')::timestamptz;after_id:=(request->'cursor'->>'id')::uuid;END IF;
  WITH candidates AS MATERIALIZED (
    SELECT g.id,g.created_at FROM public.backup_generations g WHERE g.budget_id=target AND g.scope='budget' AND g.kind='logical' AND g.state='published'
      AND NOT EXISTS(SELECT 1 FROM eb_private.backup_retirements r WHERE r.generation_id=g.id)
      AND (after_id IS NULL OR ROW(g.created_at,g.id)<ROW(after_time,after_id))
    ORDER BY g.created_at DESC,g.id DESC LIMIT limit_value+1
  ), numbered AS (SELECT *,row_number() OVER(ORDER BY created_at DESC,id DESC) AS n FROM candidates)
  SELECT COALESCE(jsonb_agg(eb_private.fn_backup_generation_json(id) ORDER BY created_at DESC,id DESC) FILTER(WHERE n<=limit_value),'[]'::jsonb),count(*)>limit_value INTO items,more FROM numbered;
  last_item:=items->(jsonb_array_length(items)-1);
  SELECT c.generation_id INTO current_id FROM public.backup_current c JOIN public.backup_generations g ON g.id=c.generation_id
    WHERE c.scope='budget' AND c.scope_id=target AND g.state='published' AND NOT EXISTS(SELECT 1 FROM eb_private.backup_retirements WHERE generation_id=g.id);
  RETURN jsonb_build_object('budgetId',target,'currentGenerationId',current_id,'generations',items,
    'nextCursor',CASE WHEN more THEN jsonb_build_object('createdAt',last_item->'createdAt','id',last_item->'id') ELSE 'null'::jsonb END);
END $function$;

CREATE FUNCTION public.fn_backup_jobs(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid; target uuid; limit_value integer; after_time timestamptz; after_id uuid; items jsonb; more boolean; last_item jsonb;
BEGIN
  PERFORM eb_private.fn_backup_page_input(request);target:=(request->>'budgetId')::uuid;limit_value:=(request->>'limit')::numeric::integer;
  actor:=eb_private.fn_backup_require_owner(target);
  IF request->'cursor'<>'null'::jsonb THEN after_time:=(request->'cursor'->>'createdAt')::timestamptz;after_id:=(request->'cursor'->>'id')::uuid;END IF;
  WITH candidates AS MATERIALIZED (
    SELECT j.id,j.created_at,s.generation_id FROM public.jobs j LEFT JOIN eb_private.backup_snapshots s ON s.job_id=j.id
    WHERE j.actor_id=actor AND j.scope_kind='budget' AND j.scope_id=target AND j.kind='backup.generate'
      AND (after_id IS NULL OR ROW(j.created_at,j.id)<ROW(after_time,after_id))
    ORDER BY j.created_at DESC,j.id DESC LIMIT limit_value+1
  ), numbered AS (SELECT *,row_number() OVER(ORDER BY created_at DESC,id DESC) AS n FROM candidates)
  SELECT COALESCE(jsonb_agg(jsonb_build_object('job',eb_private.fn_job_json(id),'generationId',generation_id) ORDER BY created_at DESC,id DESC) FILTER(WHERE n<=limit_value),'[]'::jsonb),count(*)>limit_value INTO items,more FROM numbered;
  last_item:=items->(jsonb_array_length(items)-1)->'job';
  RETURN jsonb_build_object('budgetId',target,'jobs',items,'nextCursor',CASE WHEN more THEN jsonb_build_object('createdAt',last_item->'createdAt','id',last_item->'id') ELSE 'null'::jsonb END);
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_backup_require_owner(uuid),eb_private.fn_backup_generation_json(uuid),eb_private.fn_backup_page_input(jsonb),
  public.fn_backup_create(jsonb),public.fn_backup_read(jsonb),public.fn_backup_list(jsonb),public.fn_backup_jobs(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_backup_create(jsonb),public.fn_backup_read(jsonb),public.fn_backup_list(jsonb),public.fn_backup_jobs(jsonb) TO authenticated;

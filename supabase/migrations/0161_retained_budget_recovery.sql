-- Recovery reads accept the deleting sole owner after disposal, with current identity.
-- Creation still calls the unchanged live-budget-only owner guard.
CREATE OR REPLACE FUNCTION public.fn_backup_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE target uuid; owner_budget uuid; result jsonb;
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['generationId']) OR NOT eb_private.fn_json_uuid_valid(request->'generationId') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  target:=(request->>'generationId')::uuid;
  SELECT budget_id INTO owner_budget FROM public.backup_generations WHERE id=target AND scope='budget' AND kind='logical';
  PERFORM eb_private.fn_require_budget_recovery_owner(owner_budget);
  result:=eb_private.fn_backup_generation_json(target);
  IF result IS NULL THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  RETURN result;
END $function$;

CREATE OR REPLACE FUNCTION public.fn_backup_list(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE target uuid; limit_value integer; after_time timestamptz; after_id uuid; items jsonb; more boolean; last_item jsonb; current_id uuid;
BEGIN
  PERFORM eb_private.fn_backup_page_input(request);target:=(request->>'budgetId')::uuid;limit_value:=(request->>'limit')::numeric::integer;
  PERFORM eb_private.fn_require_budget_recovery_owner(target);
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

CREATE OR REPLACE FUNCTION public.fn_backup_jobs(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid; target uuid; limit_value integer; after_time timestamptz; after_id uuid; items jsonb; more boolean; last_item jsonb;
BEGIN
  PERFORM eb_private.fn_backup_page_input(request);target:=(request->>'budgetId')::uuid;limit_value:=(request->>'limit')::numeric::integer;
  actor:=eb_private.fn_require_budget_recovery_owner(target);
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

CREATE OR REPLACE FUNCTION public.fn_backup_download(request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE operation text; actor uuid; target_budget uuid; target_generation uuid; target_request uuid;
  work eb_private.backup_downloads%ROWTYPE; generation public.backup_generations%ROWTYPE;
  result jsonb; deadline timestamptz; stamp timestamptz; was_new boolean:=false;
BEGIN
  operation:=request->>'operation';
  IF operation='begin' THEN
    IF NOT eb_private.fn_json_object_shape(request,ARRAY['operation','requestId','budgetId','generationId'])
      OR NOT eb_private.fn_json_uuid_valid(request->'requestId') OR NOT eb_private.fn_json_uuid_valid(request->'budgetId')
      OR NOT eb_private.fn_json_uuid_valid(request->'generationId') THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  ELSIF operation IN ('inspect','renew','release') THEN
    IF NOT eb_private.fn_json_object_shape(request,ARRAY['operation','downloadId']) OR NOT eb_private.fn_json_uuid_valid(request->'downloadId') THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  ELSE RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  actor:=eb_private.fn_require_mutation_actor();
  IF operation='begin' THEN
    target_budget:=(request->>'budgetId')::uuid;target_generation:=(request->>'generationId')::uuid;target_request:=(request->>'requestId')::uuid;
    IF NOT eb_private.fn_budget_recovery_allowed(target_budget,actor) THEN
      RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
    SELECT * INTO work FROM eb_private.backup_downloads WHERE actor_id=actor AND request_id=target_request FOR UPDATE;
    IF FOUND THEN
      IF work.budget_id<>target_budget OR work.generation_id<>target_generation THEN RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023';END IF;
    ELSE was_new:=true;END IF;
  ELSE
    SELECT * INTO work FROM eb_private.backup_downloads WHERE id=(request->>'downloadId')::uuid AND actor_id=actor FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('state','download-unavailable');END IF;
    target_budget:=work.budget_id;target_generation:=work.generation_id;
    IF operation='release' THEN
      DELETE FROM public.object_pins WHERE kind='download' AND download_id=work.id;
      UPDATE eb_private.backup_downloads SET held_generation_id=NULL WHERE id=work.id AND held_generation_id IS NOT NULL;
      RETURN jsonb_build_object('state','download-ended','downloadId',work.id,'requestId',work.request_id);
    END IF;
    IF NOT eb_private.fn_budget_recovery_allowed(target_budget,actor) THEN
      RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  END IF;
  IF NOT was_new AND (work.held_generation_id IS NULL OR work.expires_at<=clock_timestamp()) THEN
    RETURN jsonb_build_object('state','download-ended','downloadId',work.id,'requestId',work.request_id);END IF;
  IF EXISTS(SELECT 1 FROM eb_private.backup_retirements WHERE generation_id=target_generation) THEN RETURN jsonb_build_object('state','download-unavailable');END IF;
  SELECT * INTO generation FROM public.backup_generations WHERE id=target_generation AND budget_id=target_budget FOR UPDATE;
  IF NOT FOUND OR generation.state NOT IN ('published','retired') OR generation.verified_at IS NULL OR generation.published_at IS NULL
    OR NOT EXISTS(SELECT 1 FROM eb_private.backup_publications WHERE generation_id=target_generation) THEN
    RETURN jsonb_build_object('state','download-unavailable');END IF;
  BEGIN
    IF was_new THEN
      stamp:=date_trunc('milliseconds',clock_timestamp());
      INSERT INTO eb_private.backup_downloads(actor_id,request_id,budget_id,generation_id,held_generation_id,created_at,expires_at)
        VALUES(actor,target_request,target_budget,target_generation,target_generation,stamp,stamp+interval '2 minutes') RETURNING * INTO work;
      INSERT INTO public.object_pins(object_id,kind,download_id,created_at,expires_at)
        VALUES(generation.manifest_object_id,'download',work.id,work.created_at,work.expires_at);
      deadline:=work.expires_at;
    ELSE
      deadline:=work.expires_at;
      IF eb_private.fn_backup_download_payload(work.id) IS NULL THEN RETURN jsonb_build_object('state','download-unavailable');END IF;
      IF operation='renew' THEN
        UPDATE eb_private.backup_downloads SET expires_at=date_trunc('milliseconds',clock_timestamp())+interval '2 minutes' WHERE id=work.id RETURNING * INTO work;
        UPDATE public.object_pins SET expires_at=work.expires_at WHERE kind='download' AND download_id=work.id AND object_id=generation.manifest_object_id;
      END IF;
    END IF;
    result:=eb_private.fn_backup_download_payload(work.id);
    IF result IS NULL THEN RAISE EXCEPTION 'EB_BACKUP_DOWNLOAD_UNAVAILABLE' USING ERRCODE='P0001';END IF;
    IF deadline<=clock_timestamp() THEN RAISE EXCEPTION 'EB_BACKUP_DOWNLOAD_EXPIRED' USING ERRCODE='P0001';END IF;
    RETURN result;
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM='EB_BACKUP_DOWNLOAD_UNAVAILABLE' THEN RETURN jsonb_build_object('state','download-unavailable');END IF;
    IF SQLERRM='EB_BACKUP_DOWNLOAD_EXPIRED' THEN RETURN jsonb_build_object('state','download-ended','downloadId',work.id,'requestId',work.request_id);END IF;RAISE;
  END;
END $function$;

CREATE OR REPLACE FUNCTION public.fn_backup_object_read_allowed(object_name text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid; generation_id_value uuid; object_id_value uuid;
BEGIN
  IF object_name IS NULL OR length(object_name)<>77
    OR object_name !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.age$'
    OR NOT eb_private.fn_json_uuid_valid(to_jsonb(split_part(object_name,'/',1)))
    OR NOT eb_private.fn_json_uuid_valid(to_jsonb(left(split_part(object_name,'/',2),36))) THEN RETURN false;END IF;
  actor:=eb_private.fn_current_actor();
  IF actor IS NULL OR NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor) THEN RETURN false;END IF;
  generation_id_value:=split_part(object_name,'/',1)::uuid;
  object_id_value:=left(split_part(object_name,'/',2),36)::uuid;
  RETURN EXISTS(
    SELECT 1 FROM eb_private.backup_downloads d
    JOIN public.backup_generations g ON g.id=d.held_generation_id AND g.id=d.generation_id AND g.budget_id=d.budget_id
    JOIN eb_private.backup_publications publication ON publication.generation_id=g.id
    WHERE d.actor_id=actor AND eb_private.fn_budget_recovery_allowed(d.budget_id,actor) AND g.id=generation_id_value AND d.expires_at>clock_timestamp()
      AND g.scope='budget' AND g.kind='logical' AND g.state IN ('published','retired')
      AND g.verified_at IS NOT NULL AND g.published_at IS NOT NULL
      AND EXISTS(SELECT 1 FROM public.object_pins pin WHERE pin.kind='download' AND pin.download_id=d.id
        AND pin.object_id=g.manifest_object_id AND pin.expires_at=d.expires_at)
      AND (
        EXISTS(SELECT 1 FROM eb_private.backup_upload_parts p WHERE p.generation_id=g.id AND p.id=object_id_value AND p.state='verified')
        OR EXISTS(SELECT 1 FROM eb_private.backup_catalog_objects c WHERE c.generation_id=g.id AND c.id=object_id_value AND c.state='verified')
      )
  );
END $function$;

-- Recovery remains discoverable when the normal live budget list no longer contains it.
CREATE FUNCTION public.fn_retained_budgets_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid; limit_value integer; cursor_value jsonb; after_time timestamptz; after_id uuid;
  items jsonb; more boolean; last_item jsonb;
BEGIN
  IF eb_private.fn_json_object_shape(request,ARRAY['limit','cursor']) IS NOT TRUE
    OR eb_private.fn_json_integer_valid(request->'limit',1,50) IS NOT TRUE THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  limit_value:=(request->>'limit')::numeric::integer;cursor_value:=request->'cursor';
  IF cursor_value<>'null'::jsonb THEN
    IF eb_private.fn_json_object_shape(cursor_value,ARRAY['deletedAt','budgetId']) IS NOT TRUE
      OR eb_private.fn_json_uuid_valid(cursor_value->'budgetId') IS NOT TRUE
      OR jsonb_typeof(cursor_value->'deletedAt') IS DISTINCT FROM 'string'
      OR cursor_value->>'deletedAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$' THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    after_time:=(cursor_value->>'deletedAt')::timestamptz;
    IF to_char(after_time AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')<>cursor_value->>'deletedAt' THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    after_id:=(cursor_value->>'budgetId')::uuid;
  END IF;
  actor:=eb_private.fn_current_actor();
  IF actor IS NULL THEN RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE='42501';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor) THEN RAISE EXCEPTION 'EB_MEMBERSHIP_REQUIRED' USING ERRCODE='42501';END IF;
  WITH candidates AS MATERIALIZED (
    SELECT d.*,g.generations FROM eb_private.budget_disposals d
    CROSS JOIN LATERAL (SELECT count(*) AS generations FROM public.backup_generations b
      WHERE b.budget_id=d.budget_id AND b.scope='budget' AND b.kind='logical' AND b.state='published'
        AND NOT EXISTS(SELECT 1 FROM eb_private.backup_retirements r WHERE r.generation_id=b.id)) g
    WHERE d.owner_user_id=actor AND g.generations>0 AND NOT EXISTS(SELECT 1 FROM public.budgets WHERE id=d.budget_id)
      AND (after_id IS NULL OR ROW(d.deleted_at,d.budget_id)<ROW(after_time,after_id))
    ORDER BY d.deleted_at DESC,d.budget_id DESC LIMIT limit_value+1
  ), numbered AS (SELECT *,row_number() OVER(ORDER BY deleted_at DESC,budget_id DESC) AS n FROM candidates)
  SELECT COALESCE(jsonb_agg(jsonb_build_object('budgetId',budget_id,'name',name,'currency',currency,
    'deletedAt',to_char(deleted_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'publishedBackups',generations) ORDER BY deleted_at DESC,budget_id DESC) FILTER(WHERE n<=limit_value),'[]'::jsonb),count(*)>limit_value
    INTO items,more FROM numbered;
  last_item:=items->(jsonb_array_length(items)-1);
  RETURN jsonb_build_object('budgets',items,'nextCursor',CASE WHEN more THEN
    jsonb_build_object('deletedAt',last_item->'deletedAt','budgetId',last_item->'budgetId') ELSE 'null'::jsonb END);
EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';
END $function$;
REVOKE ALL ON FUNCTION public.fn_retained_budgets_read(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fn_retained_budgets_read(jsonb) TO authenticated;

-- Replace base category references without rewriting payments, overrides or archives.
CREATE FUNCTION eb_private.fn_flow_category_replacement_input(request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $function$
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['command','requestId','budgetId','expectedScopeRevision','oldCategoryId','newCategoryId'])
    OR request->>'command' IS DISTINCT FROM 'flow.replaceCategory'
    OR NOT eb_private.fn_json_uuid_valid(request->'requestId')
    OR NOT eb_private.fn_json_uuid_valid(request->'budgetId')
    OR NOT eb_private.fn_json_uuid_valid(request->'oldCategoryId')
    OR NOT eb_private.fn_json_uuid_valid(request->'newCategoryId')
    OR NOT eb_private.fn_json_integer_valid(request->'expectedScopeRevision',0,9007199254740990) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  RETURN request || jsonb_build_object('expectedScopeRevision',(request->>'expectedScopeRevision')::numeric::bigint);
END $function$;

CREATE FUNCTION public.fn_flow_category_replace(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid; normalized jsonb; target_budget uuid; source_category uuid; destination_category uuid;
  mutation_request_id uuid; fingerprint text; prior public.mutation_receipts%ROWTYPE;
  source_type text; destination_type text; flow_ids uuid[]; revision bigint;
  entities jsonb; changes jsonb; result jsonb; written_at timestamptz;
BEGIN
  actor:=eb_private.fn_require_mutation_actor(); normalized:=eb_private.fn_flow_category_replacement_input(request);
  target_budget:=(normalized->>'budgetId')::uuid; source_category:=(normalized->>'oldCategoryId')::uuid;
  destination_category:=(normalized->>'newCategoryId')::uuid; mutation_request_id:=(normalized->>'requestId')::uuid;
  IF NOT EXISTS(SELECT 1 FROM public.budget_access WHERE budget_id=target_budget AND user_id=actor AND role IN ('edit','owner')) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  PERFORM eb_private.fn_lock_budget(target_budget);
  IF NOT EXISTS(SELECT 1 FROM public.budget_access WHERE budget_id=target_budget AND user_id=actor AND role IN ('edit','owner')) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  fingerprint:=encode(sha256(convert_to(normalized::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.mutation_receipts r WHERE r.actor_id=actor AND r.request_id=mutation_request_id;
  IF FOUND THEN
    IF prior.command<>'flow.replaceCategory' OR prior.input_sha256<>fingerprint THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023'; END IF;
    RETURN prior.result;
  END IF;
  IF COALESCE((SELECT s.revision FROM public.scope_revisions s WHERE s.kind='budget' AND s.id=target_budget),0)
    <>(normalized->>'expectedScopeRevision')::bigint THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001'; END IF;
  SELECT type INTO source_type FROM public.categories WHERE budget_id=target_budget AND id=source_category;
  SELECT type INTO destination_type FROM public.categories WHERE budget_id=target_budget AND id=destination_category;
  IF destination_type IS NULL OR (source_type IS NOT NULL AND source_type<>destination_type) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;

  PERFORM 1 FROM public.flows WHERE budget_id=target_budget AND category_id=source_category ORDER BY id FOR UPDATE;
  SELECT COALESCE(array_agg(id ORDER BY id),'{}'::uuid[]) INTO flow_ids
    FROM public.flows WHERE budget_id=target_budget AND category_id=source_category;
  IF EXISTS(SELECT 1 FROM public.flows WHERE budget_id=target_budget AND id=ANY(flow_ids) AND version=9007199254740991) THEN
    RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003'; END IF;
  written_at:=date_trunc('milliseconds',clock_timestamp());
  UPDATE public.flows SET category_id=destination_category,version=version+1,updated_at=written_at
    WHERE budget_id=target_budget AND id=ANY(flow_ids);
  SELECT COALESCE(jsonb_agg(jsonb_build_object('kind','flow','entity',eb_private.fn_flow_json(target_budget,f.id)) ORDER BY f.id),'[]'::jsonb),
    COALESCE(jsonb_agg(jsonb_build_object('kind','flow','id',f.id,'version',f.version,'operation','upsert') ORDER BY f.id),'[]'::jsonb)
    INTO entities,changes FROM public.flows f WHERE f.budget_id=target_budget AND f.id=ANY(flow_ids);
  -- Also admit a valid empty command to the existing positive-revision receipt ledger.
  changes:=changes||jsonb_build_array(jsonb_build_object('kind','budget','id',target_budget,
    'version',(SELECT version FROM public.budgets WHERE id=target_budget),'operation','invalidate'));
  revision:=eb_private.fn_record_budget_entity_changes(target_budget,changes,mutation_request_id);
  result:=jsonb_build_object('requestId',mutation_request_id,'scopeRevision',revision,
    'updatedCount',cardinality(flow_ids),'entities',entities,'deleted','[]'::jsonb);
  -- Preserve the existing RPC transport envelope; any oversized result rolls back all rows.
  IF octet_length(result::text)>8388608 THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,mutation_request_id,'budget',target_budget,'flow.replaceCategory',fingerprint,result,revision,written_at);
  RETURN result;
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_flow_category_replacement_input(jsonb),public.fn_flow_category_replace(jsonb) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_flow_category_replacement_input(jsonb),public.fn_flow_category_replace(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM eb_private.installation WHERE mode='local') THEN GRANT EXECUTE ON FUNCTION public.fn_flow_category_replace(jsonb) TO eb_local_app;
  ELSE GRANT EXECUTE ON FUNCTION public.fn_flow_category_replace(jsonb) TO authenticated;END IF;
END $privileges$;

-- Each family uses the same current authority and revision, with bounded transport pages.
CREATE FUNCTION eb_private.fn_budget_occurrence_ids(target uuid,family text) RETURNS SETOF uuid
LANGUAGE sql STABLE SET search_path=pg_catalog
AS $function$
  SELECT id FROM public.accounts WHERE family='accounts' AND budget_id=target
  UNION ALL SELECT id FROM public.categories WHERE family='categories' AND budget_id=target
  UNION ALL SELECT id FROM public.flows WHERE family='flows' AND budget_id=target
  UNION ALL SELECT id FROM public.occurrence_changes WHERE family='changes' AND budget_id=target
  UNION ALL SELECT t.id FROM public.transactions t WHERE family='openTransactions' AND t.budget_id=target
    AND t.live_schedule_id IS NOT NULL AND t.history_id IS NULL
    AND NOT EXISTS(SELECT 1 FROM public.schedule_positions p WHERE p.budget_id=target AND p.schedule_id=t.schedule_id AND p.position=t.position)
    AND NOT EXISTS(SELECT 1 FROM public.history h WHERE h.budget_id=target AND h.schedule_id=t.schedule_id AND h.position=t.position)
  UNION ALL SELECT id FROM public.history WHERE family='history' AND budget_id=target
$function$;

CREATE FUNCTION public.fn_budget_occurrences_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE context jsonb;target uuid;family text;after_id uuid;next_id uuid;row_id uuid;
  total_count bigint;items jsonb:='[]'::jsonb;item jsonb;item_bytes bigint;page_bytes bigint:=1024;
BEGIN
  IF eb_private.fn_json_object_shape(request,ARRAY['budgetId','family','afterId','expectedScopeRevision']) IS NOT TRUE
    OR jsonb_typeof(request->'family') IS DISTINCT FROM 'string'
    OR request->>'family' NOT IN ('accounts','categories','flows','changes','openTransactions','history')
    OR (request->'afterId'<>'null'::jsonb AND eb_private.fn_json_uuid_valid(request->'afterId') IS NOT TRUE)
    OR (request->'expectedScopeRevision'<>'null'::jsonb AND eb_private.fn_json_integer_valid(request->'expectedScopeRevision',0,9007199254740991) IS NOT TRUE)
    OR (request->'afterId'<>'null'::jsonb AND request->'expectedScopeRevision'='null'::jsonb) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  context:=eb_private.fn_budget_contents_context(jsonb_build_object('budgetId',request->'budgetId'));
  target:=(context->>'budgetId')::uuid;family:=request->>'family';after_id:=(request->>'afterId')::uuid;
  IF request->'expectedScopeRevision'<>'null'::jsonb AND request->'expectedScopeRevision'<>context->'scopeRevision' THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
  SELECT count(*) INTO total_count FROM eb_private.fn_budget_occurrence_ids(target,family);
  IF total_count>9007199254740991 THEN RAISE EXCEPTION 'EB_REVISION_OVERFLOW' USING ERRCODE='22003';END IF;
  IF after_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM eb_private.fn_budget_occurrence_ids(target,family) value WHERE value=after_id) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  FOR row_id IN SELECT value FROM eb_private.fn_budget_occurrence_ids(target,family) value
    WHERE after_id IS NULL OR value>after_id ORDER BY value LIMIT 100 LOOP
    item:=CASE family
      WHEN 'accounts' THEN eb_private.fn_account_json(target,row_id)
      WHEN 'categories' THEN eb_private.fn_category_json(target,row_id)
      WHEN 'flows' THEN eb_private.fn_flow_json(target,row_id)
      WHEN 'changes' THEN eb_private.fn_occurrence_change_json(target,row_id)
      WHEN 'openTransactions' THEN eb_private.fn_transaction_json(target,row_id)
      WHEN 'history' THEN eb_private.fn_history_json(target,row_id) END;
    item_bytes:=octet_length(item::text)+2;
    -- A single record must also fit the existing 8 MiB transport envelope.
    IF item_bytes>8387584 THEN RAISE EXCEPTION 'EB_OCCURRENCE_READ_CAPACITY' USING ERRCODE='54000';END IF;
    IF jsonb_array_length(items)>0 AND page_bytes+item_bytes>1048576 THEN EXIT;END IF;
    items:=items||jsonb_build_array(item);page_bytes:=page_bytes+item_bytes;next_id:=row_id;
  END LOOP;
  IF next_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM eb_private.fn_budget_occurrence_ids(target,family) value WHERE value>next_id) THEN
    next_id:=NULL;END IF;
  RETURN context||jsonb_build_object('family',family,'afterId',after_id,'nextAfterId',next_id,'totalCount',total_count,'items',items);
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_budget_occurrence_ids(uuid,text),public.fn_budget_occurrences_read(jsonb) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_budget_occurrence_ids(uuid,text),public.fn_budget_occurrences_read(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.fn_budget_occurrences_read(jsonb) TO authenticated;
  END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='eb_local_app') THEN
    GRANT EXECUTE ON FUNCTION public.fn_budget_occurrences_read(jsonb) TO eb_local_app;
  END IF;
END $privileges$;

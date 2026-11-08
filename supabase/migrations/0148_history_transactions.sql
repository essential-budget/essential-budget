-- Read only the archived payments for one history record pinned by the caller's complete read.
CREATE FUNCTION public.fn_history_transactions_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE context jsonb;target uuid;selected_history public.history%ROWTYPE;after_id uuid;next_id uuid;row_id uuid;
  total_count bigint;items jsonb:='[]'::jsonb;item jsonb;item_bytes bigint;page_bytes bigint:=1024;
BEGIN
  IF eb_private.fn_json_object_shape(request,ARRAY['budgetId','historyId','expectedVersion','expectedScopeRevision','afterId']) IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'historyId') IS NOT TRUE
    OR eb_private.fn_json_integer_valid(request->'expectedVersion',1,9007199254740991) IS NOT TRUE
    OR eb_private.fn_json_integer_valid(request->'expectedScopeRevision',0,9007199254740991) IS NOT TRUE
    OR (request->'afterId'<>'null'::jsonb AND eb_private.fn_json_uuid_valid(request->'afterId') IS NOT TRUE) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  context:=eb_private.fn_budget_contents_context(jsonb_build_object('budgetId',request->'budgetId'));
  target:=(context->>'budgetId')::uuid;after_id:=(request->>'afterId')::uuid;
  SELECT * INTO selected_history FROM public.history WHERE budget_id=target AND id=(request->>'historyId')::uuid;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_HISTORY_NOT_FOUND' USING ERRCODE='23503';END IF;
  IF request->'expectedVersion'<>to_jsonb(selected_history.version) OR request->'expectedScopeRevision'<>context->'scopeRevision' THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
  SELECT count(*) INTO total_count FROM public.transactions WHERE budget_id=target AND history_id=selected_history.id;
  IF total_count>9007199254740991 THEN RAISE EXCEPTION 'EB_REVISION_OVERFLOW' USING ERRCODE='22003';END IF;
  IF after_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.transactions WHERE budget_id=target AND history_id=selected_history.id AND id=after_id) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  FOR row_id IN SELECT id FROM public.transactions WHERE budget_id=target AND history_id=selected_history.id
    AND (after_id IS NULL OR id>after_id) ORDER BY id LIMIT 100 LOOP
    item:=eb_private.fn_transaction_json(target,row_id);
    item_bytes:=octet_length(item::text)+2;
    IF item_bytes>8387584 THEN RAISE EXCEPTION 'EB_OCCURRENCE_READ_CAPACITY' USING ERRCODE='54000';END IF;
    IF jsonb_array_length(items)>0 AND page_bytes+item_bytes>1048576 THEN EXIT;END IF;
    items:=items||jsonb_build_array(item);page_bytes:=page_bytes+item_bytes;next_id:=row_id;
  END LOOP;
  IF next_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.transactions WHERE budget_id=target AND history_id=selected_history.id AND id>next_id) THEN
    next_id:=NULL;END IF;
  RETURN context||jsonb_build_object(
    'history',jsonb_build_object('id',selected_history.id,'version',selected_history.version,'flowId',selected_history.flow_id,'scheduleId',selected_history.schedule_id,'position',selected_history.position),
    'afterId',after_id,'nextAfterId',next_id,'totalCount',total_count,'items',items);
END $function$;

REVOKE ALL ON FUNCTION public.fn_history_transactions_read(jsonb) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.fn_history_transactions_read(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.fn_history_transactions_read(jsonb) TO authenticated;
  END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='eb_local_app') THEN
    GRANT EXECUTE ON FUNCTION public.fn_history_transactions_read(jsonb) TO eb_local_app;
  END IF;
END $privileges$;

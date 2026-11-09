-- Strict, scoped search retains original query identity and both financial/reindex revisions.
CREATE FUNCTION eb_private.fn_history_search_input(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog
AS $function$
DECLARE query_value jsonb;query_kind text;query_text text;token jsonb;cursor_value jsonb;stamp timestamptz;statuses jsonb;
BEGIN
  IF eb_private.fn_json_object_shape(request,ARRAY['budgetId','query','statuses','expectedScopeRevision','expectedSearchRevision','after']) IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'budgetId') IS NOT TRUE
    OR (request->'expectedScopeRevision'<>'null'::jsonb AND eb_private.fn_json_integer_valid(request->'expectedScopeRevision',0,9007199254740991) IS NOT TRUE)
    OR jsonb_typeof(request->'statuses') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  IF jsonb_array_length(request->'statuses')>2 OR EXISTS(SELECT 1 FROM jsonb_array_elements(request->'statuses') s WHERE s NOT IN ('"resolved"'::jsonb,'"deleted"'::jsonb))
    OR (SELECT count(DISTINCT s) FROM jsonb_array_elements(request->'statuses') s)<>jsonb_array_length(request->'statuses') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  SELECT COALESCE(jsonb_agg(value ORDER BY ordinal),'[]'::jsonb) INTO statuses
    FROM (VALUES ('resolved'::text,1),('deleted'::text,2)) s(value,ordinal) WHERE request->'statuses' ? value;
  query_value:=request->'query';query_kind:=query_value->>'kind';
  IF query_kind IS NULL OR query_kind NOT IN ('text','money','date')
    OR eb_private.fn_json_object_shape(query_value,CASE query_kind WHEN 'text' THEN ARRAY['kind','text'] WHEN 'money' THEN ARRAY['kind','text','amount'] ELSE ARRAY['kind','text','date','timeZone'] END) IS NOT TRUE
    OR jsonb_typeof(query_value->'text') IS DISTINCT FROM 'string' OR char_length(query_value->>'text')>4096 THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  query_text:=btrim(query_value->>'text',E' \t\n\r\f'||chr(11)||U&'\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF');
  IF query_kind<>'text' AND query_text='' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  IF query_kind='money' AND eb_private.fn_json_integer_valid(query_value->'amount',-9007199254740991,9007199254740991) IS NOT TRUE THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  IF query_kind='date' AND (eb_private.fn_json_date_valid(query_value->'date') IS NOT TRUE
    OR jsonb_typeof(query_value->'timeZone') IS DISTINCT FROM 'string' OR char_length(query_value->>'timeZone') NOT BETWEEN 1 AND 128) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  token:=request->'expectedSearchRevision';
  IF token<>'null'::jsonb AND (eb_private.fn_json_object_shape(token,ARRAY['generation','afterId','completed']) IS NOT TRUE
    OR eb_private.fn_json_integer_valid(token->'generation',0,9007199254740991) IS NOT TRUE
    OR (token->'afterId'<>'null'::jsonb AND eb_private.fn_json_uuid_valid(token->'afterId') IS NOT TRUE)
    OR jsonb_typeof(token->'completed') IS DISTINCT FROM 'boolean'
    OR (token->'generation'='0'::jsonb AND (token->'afterId'<>'null'::jsonb OR token->'completed'<>'true'::jsonb))) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  cursor_value:=request->'after';
  IF cursor_value<>'null'::jsonb THEN
    IF request->'expectedScopeRevision'='null'::jsonb OR token='null'::jsonb
      OR eb_private.fn_json_object_shape(cursor_value,ARRAY['createdAt','id']) IS NOT TRUE
      OR eb_private.fn_json_uuid_valid(cursor_value->'id') IS NOT TRUE
      OR jsonb_typeof(cursor_value->'createdAt') IS DISTINCT FROM 'string'
      OR cursor_value->>'createdAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$' THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    stamp:=(cursor_value->>'createdAt')::timestamptz;
    IF to_char(stamp AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')<>cursor_value->>'createdAt' THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  END IF;
  RETURN request||jsonb_build_object('query',query_value||jsonb_build_object('text',query_text),'statuses',statuses);
EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
  RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';
END $function$;

CREATE INDEX idx_history_action_cursor ON public.history(budget_id,created_at DESC,id DESC);

CREATE FUNCTION public.fn_history_search_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE normalized jsonb;context jsonb;target uuid;query_value jsonb;query_kind text;query_text text;statuses text[];
  search_revision jsonb;after_stamp timestamptz;after_id uuid;last_stamp timestamptz;last_id uuid;next_cursor jsonb:='null'::jsonb;
  english_query tsquery;spanish_query tsquery;simple_query tsquery;partial_pattern text;money bigint;search_date date;
  zone text;offset_value text;offset_minutes integer;action_start timestamptz;action_end timestamptz;
  predicate text:='h.budget_id=$1 AND h.status=ANY($2)';date_predicate text;total_count bigint;found_cursor boolean;has_more boolean;
  row_value record;item jsonb;items jsonb:='[]'::jsonb;item_bytes bigint;envelope_bytes bigint;page_bytes bigint;
BEGIN
  normalized:=eb_private.fn_history_search_input(request);
  context:=eb_private.fn_budget_contents_context(jsonb_build_object('budgetId',normalized->'budgetId'));
  target:=(context->>'budgetId')::uuid;query_value:=normalized->'query';query_kind:=query_value->>'kind';query_text:=query_value->>'text';
  SELECT COALESCE(array_agg(value),'{}'::text[]) INTO statuses FROM jsonb_array_elements_text(normalized->'statuses') s(value);
  SELECT jsonb_build_object('generation',p.generation,'afterId',p.after_id,'completed',p.completed) INTO search_revision
    FROM eb_private.search_reindex_targets p WHERE p.scope_kind='budget' AND p.scope_id=target AND p.resource='history';
  search_revision:=COALESCE(search_revision,'{"generation":0,"afterId":null,"completed":true}'::jsonb);
  IF (normalized->'expectedScopeRevision'<>'null'::jsonb AND normalized->'expectedScopeRevision'<>context->'scopeRevision')
    OR (normalized->'expectedSearchRevision'<>'null'::jsonb AND normalized->'expectedSearchRevision'<>search_revision) THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
  after_stamp:=(normalized->'after'->>'createdAt')::timestamptz;after_id:=(normalized->'after'->>'id')::uuid;
  partial_pattern:=eb_private.fn_search_literal_pattern(query_text);
  IF query_kind='text' AND query_text<>'' THEN
    english_query:=websearch_to_tsquery('pg_catalog.english',query_text);
    spanish_query:=websearch_to_tsquery('pg_catalog.spanish',query_text);
    simple_query:=websearch_to_tsquery('pg_catalog.simple',query_text);
    predicate:=predicate||' AND ((h.search_language=''english'' AND h.search_vector @@ $3) OR (h.search_language=''spanish'' AND h.search_vector @@ $4) OR (h.search_language=''simple'' AND h.search_vector @@ $5) OR h.search_text ILIKE $6)';
  ELSIF query_kind='money' THEN
    money:=(query_value->>'amount')::bigint;
    predicate:=predicate||' AND (h.amount=$11 OR ($11>=0 AND h.amount=-$11) OR h.search_text ILIKE $6)';
  ELSIF query_kind='date' THEN
    search_date:=(query_value->>'date')::date;offset_value:=query_value->>'timeZone';
    IF offset_value ~ '^[+-]([01][0-9]|2[0-3])(:?[0-5][0-9])?$' THEN
      offset_value:=replace(offset_value,':','');
      offset_minutes:=substring(offset_value,2,2)::integer*60+CASE WHEN length(offset_value)=5 THEN substring(offset_value,4,2)::integer ELSE 0 END;
      IF left(offset_value,1)='-' THEN offset_minutes:=-offset_minutes;END IF;
      action_start:=(search_date::timestamp-make_interval(mins=>offset_minutes)) AT TIME ZONE 'UTC';
      action_end:=((search_date+1)::timestamp-make_interval(mins=>offset_minutes)) AT TIME ZONE 'UTC';
      date_predicate:='(h.created_at >= $8 AND h.created_at < $9)';
    ELSE
      SELECT name INTO zone FROM pg_timezone_names WHERE lower(name)=lower(offset_value);
      IF zone IS NULL THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
      -- Broad indexed bounds plus the actual local date include both sides of midnight folds.
      action_start:=(search_date-1)::timestamp AT TIME ZONE 'UTC';
      action_end:=(search_date+2)::timestamp AT TIME ZONE 'UTC';
      date_predicate:='(h.created_at >= $8 AND h.created_at < $9 AND (h.created_at AT TIME ZONE $10)::date=$7)';
    END IF;
    predicate:=predicate||' AND (h.due_date=$7 OR h.pay_on_date=$7 OR h.paid_date=$7 OR '||date_predicate||' OR h.search_text ILIKE $6)';
  END IF;
  IF after_id IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.history h WHERE '||predicate||' AND h.created_at=$12 AND h.id=$13)'
      INTO found_cursor USING target,statuses,english_query,spanish_query,simple_query,partial_pattern,search_date,action_start,action_end,zone,money,after_stamp,after_id;
    IF NOT found_cursor THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  END IF;
  EXECUTE 'SELECT count(*) FROM public.history h WHERE '||predicate INTO total_count
    USING target,statuses,english_query,spanish_query,simple_query,partial_pattern,search_date,action_start,action_end,zone,money;
  IF total_count>9007199254740991 THEN RAISE EXCEPTION 'EB_REVISION_OVERFLOW' USING ERRCODE='22003';END IF;
  -- Include the echoed query's actual UTF-8 bytes and reserve a complete next cursor.
  envelope_bytes:=octet_length((context||jsonb_build_object('query',query_value,'statuses',normalized->'statuses','searchRevision',search_revision,
    'after',normalized->'after','nextAfter',jsonb_build_object('id','00000000-0000-4000-8000-000000000000','createdAt','9999-12-31T23:59:59.999Z'),
    'totalCount',total_count,'items','[]'::jsonb))::text);
  page_bytes:=envelope_bytes;
  FOR row_value IN EXECUTE 'SELECT h.id,h.created_at FROM public.history h WHERE '||predicate||' AND ($12 IS NULL OR (h.created_at,h.id)<($12,$13)) ORDER BY h.created_at DESC,h.id DESC LIMIT 100'
    USING target,statuses,english_query,spanish_query,simple_query,partial_pattern,search_date,action_start,action_end,zone,money,after_stamp,after_id LOOP
    item:=eb_private.fn_history_json(target,row_value.id);item_bytes:=octet_length(item::text)+2;
    IF item_bytes>8388608-envelope_bytes THEN RAISE EXCEPTION 'EB_OCCURRENCE_READ_CAPACITY' USING ERRCODE='54000';END IF;
    IF jsonb_array_length(items)>0 AND page_bytes+item_bytes>1048576 THEN EXIT;END IF;
    items:=items||jsonb_build_array(item);page_bytes:=page_bytes+item_bytes;last_id:=row_value.id;last_stamp:=row_value.created_at;
  END LOOP;
  IF last_id IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.history h WHERE '||predicate||' AND (h.created_at,h.id)<($12,$13))' INTO has_more
      USING target,statuses,english_query,spanish_query,simple_query,partial_pattern,search_date,action_start,action_end,zone,money,last_stamp,last_id;
    IF has_more THEN next_cursor:=jsonb_build_object('id',last_id,'createdAt',to_char(last_stamp AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));END IF;
  END IF;
  RETURN context||jsonb_build_object('query',query_value,'statuses',normalized->'statuses','searchRevision',search_revision,
    'after',normalized->'after','nextAfter',next_cursor,'totalCount',total_count,'items',items);
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_history_search_input(jsonb),public.fn_history_search_read(jsonb) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_history_search_input(jsonb),public.fn_history_search_read(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.fn_history_search_read(jsonb) TO authenticated;
  END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='eb_local_app') THEN
    GRANT EXECUTE ON FUNCTION public.fn_history_search_read(jsonb) TO eb_local_app;
  END IF;
END $privileges$;

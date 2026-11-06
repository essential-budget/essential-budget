-- Reviewed category removal preserves definitions, historical snapshots and payment integrity.

CREATE OR REPLACE FUNCTION eb_private.fn_category_command_input(request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog
AS $function$
DECLARE command_name text; payload jsonb; normalized jsonb := request; key text; child jsonb; children jsonb := '[]'::jsonb; seen uuid[] := ARRAY[]::uuid[];
BEGIN
  IF jsonb_typeof(request) IS DISTINCT FROM 'object' OR NOT eb_private.fn_json_uuid_valid(request->'requestId')
    OR NOT eb_private.fn_json_uuid_valid(request->'budgetId') THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  command_name := request->>'command';
  CASE command_name
    WHEN 'category.delete' THEN
      IF NOT eb_private.fn_json_object_shape(request,ARRAY['command','requestId','budgetId','categoryId','expectedVersion','expectedScopeRevision','replacement'])
        OR NOT eb_private.fn_json_uuid_valid(request->'categoryId')
        OR NOT eb_private.fn_json_integer_valid(request->'expectedVersion',1,9007199254740991)
        OR NOT eb_private.fn_json_integer_valid(request->'expectedScopeRevision',0,9007199254740991) THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
      IF request->'replacement'<>'null'::jsonb THEN
        IF NOT eb_private.fn_json_object_shape(request->'replacement',ARRAY['categoryId','expectedVersion'])
          OR NOT eb_private.fn_json_uuid_valid(request#>'{replacement,categoryId}')
          OR NOT eb_private.fn_json_integer_valid(request#>'{replacement,expectedVersion}',1,9007199254740991)
          OR request#>>'{replacement,categoryId}'=request->>'categoryId' THEN
          RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
        normalized:=jsonb_set(normalized,'{replacement,expectedVersion}',to_jsonb((request#>>'{replacement,expectedVersion}')::numeric::bigint));
      END IF;
      RETURN jsonb_set(jsonb_set(normalized,'{expectedVersion}',to_jsonb((request->>'expectedVersion')::numeric::bigint)),
        '{expectedScopeRevision}',to_jsonb((request->>'expectedScopeRevision')::numeric::bigint));
    WHEN 'category.reorder' THEN
      IF NOT eb_private.fn_json_object_shape(request,ARRAY['command','requestId','budgetId','categoryId','type','order'])
        OR NOT eb_private.fn_json_uuid_valid(request->'categoryId')
        OR jsonb_typeof(request->'type') IS DISTINCT FROM 'string' OR request->>'type' NOT IN ('income','expense','transfer')
        OR jsonb_typeof(request->'order') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
      IF jsonb_array_length(request->'order')=0 THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
      FOR child IN SELECT jsonb_array_elements(request->'order') LOOP
        IF NOT eb_private.fn_json_object_shape(child,ARRAY['categoryId','expectedVersion','parentId'])
          OR NOT eb_private.fn_json_uuid_valid(child->'categoryId')
          OR NOT eb_private.fn_json_integer_valid(child->'expectedVersion',1,9007199254740991)
          OR (child->'parentId'<>'null'::jsonb AND NOT eb_private.fn_json_uuid_valid(child->'parentId')) THEN
          RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
        IF (child->>'categoryId')::uuid=ANY(seen) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
        seen:=array_append(seen,(child->>'categoryId')::uuid);
        children:=children||jsonb_build_array(jsonb_set(child,'{expectedVersion}',to_jsonb((child->>'expectedVersion')::numeric::bigint)));
      END LOOP;
      IF NOT ((request->>'categoryId')::uuid=ANY(seen)) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
      RETURN jsonb_set(normalized,'{order}',children);
    WHEN 'category.edit' THEN
      IF NOT eb_private.fn_json_object_shape(request,ARRAY['command','requestId','budgetId','categoryId','expectedVersion','input','children'])
        OR NOT eb_private.fn_json_uuid_valid(request->'categoryId')
        OR NOT eb_private.fn_json_integer_valid(request->'expectedVersion',1,9007199254740991)
        OR NOT eb_private.fn_json_object_shape(request->'input',ARRAY['name','description','iconName','type','parentId'])
        OR jsonb_typeof(request->'children') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
      payload:=request->'input';
      IF payload->>'parentId'=request->>'categoryId' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
      FOR child IN SELECT jsonb_array_elements(request->'children') LOOP
        IF NOT eb_private.fn_json_object_shape(child,ARRAY['categoryId','expectedVersion'])
          OR NOT eb_private.fn_json_uuid_valid(child->'categoryId')
          OR NOT eb_private.fn_json_integer_valid(child->'expectedVersion',1,9007199254740991) THEN
          RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
        IF (child->>'categoryId')::uuid=(request->>'categoryId')::uuid OR (child->>'categoryId')::uuid=ANY(seen) THEN
          RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
        seen:=array_append(seen,(child->>'categoryId')::uuid);
        children:=children||jsonb_build_array(jsonb_set(child,'{expectedVersion}',to_jsonb((child->>'expectedVersion')::numeric::bigint)));
      END LOOP;
      normalized:=jsonb_set(jsonb_set(normalized,'{children}',children),'{expectedVersion}',to_jsonb((request->>'expectedVersion')::numeric::bigint));
    WHEN 'category.create' THEN
      IF NOT eb_private.fn_json_object_shape(request, ARRAY['command','requestId','budgetId','input'])
        OR jsonb_typeof(request->'input') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
      payload := '{"description":null,"iconName":null,"parentId":null}'::jsonb || (request->'input');
      IF NOT eb_private.fn_json_object_shape(payload - 'sortOrder', ARRAY['name','description','iconName','type','parentId']) THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
    WHEN 'category.update' THEN
      IF NOT eb_private.fn_json_object_shape(request, ARRAY['command','requestId','budgetId','categoryId','expectedVersion','patch'])
        OR jsonb_typeof(request->'patch') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
      payload := request->'patch';
      IF payload = '{}'::jsonb OR payload - ARRAY['name','description','iconName','type','parentId','sortOrder'] <> '{}'::jsonb THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
      IF NOT eb_private.fn_json_uuid_valid(request->'categoryId') OR NOT eb_private.fn_json_integer_valid(request->'expectedVersion',1,9007199254740991) THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
      normalized := jsonb_set(normalized,'{expectedVersion}',to_jsonb((request->>'expectedVersion')::numeric::bigint));
    ELSE RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023';
  END CASE;
  IF payload ? 'name' THEN payload := jsonb_set(payload,'{name}',to_jsonb(eb_private.fn_json_budget_name(payload->'name'))); END IF;
  FOREACH key IN ARRAY ARRAY['description','iconName'] LOOP
    IF payload ? key AND jsonb_typeof(payload->key) NOT IN ('string','null') THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  END LOOP;
  IF length(payload->>'description') > 1000 THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  IF payload ? 'type' AND (jsonb_typeof(payload->'type') IS DISTINCT FROM 'string' OR payload->>'type' NOT IN ('income','expense','transfer')) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  IF payload ? 'parentId' AND payload->'parentId' <> 'null'::jsonb AND NOT eb_private.fn_json_uuid_valid(payload->'parentId') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  IF payload ? 'sortOrder' THEN PERFORM eb_private.fn_json_sort_rank(payload->'sortOrder'); END IF;
  RETURN jsonb_set(normalized,CASE WHEN command_name IN ('category.create','category.edit') THEN ARRAY['input'] ELSE ARRAY['patch'] END,payload);
END $function$;

CREATE FUNCTION eb_private.fn_category_delete(request jsonb,actor uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog
AS $function$
DECLARE target_budget uuid:=(request->>'budgetId')::uuid; target_category uuid:=(request->>'categoryId')::uuid;
  replacement uuid:=(request#>>'{replacement,categoryId}')::uuid; request_id uuid:=(request->>'requestId')::uuid;
  current_category public.categories%ROWTYPE; replacement_category public.categories%ROWTYPE;
  affected_flows uuid[]; change_ids uuid[]; history_ids uuid[]; target_set record; exhausted boolean;
  occurrence record; context jsonb; next_direction text; magnitude numeric;
  deltas jsonb:='[]'::jsonb; accounts jsonb; changes jsonb:='[]'::jsonb; result jsonb; revision bigint;
  written_at timestamptz:=date_trunc('milliseconds',clock_timestamp());
BEGIN
  SELECT * INTO current_category FROM public.categories WHERE budget_id=target_budget AND id=target_category FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  IF current_category.version<>(request->>'expectedVersion')::bigint
    OR COALESCE((SELECT s.revision FROM public.scope_revisions s WHERE s.kind='budget' AND s.id=target_budget),0)<>(request->>'expectedScopeRevision')::bigint THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001'; END IF;
  IF current_category.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003'; END IF;
  IF EXISTS(SELECT 1 FROM public.categories WHERE budget_id=target_budget AND parent_id=target_category) THEN
    RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE='23503'; END IF;
  IF replacement IS NOT NULL THEN
    SELECT * INTO replacement_category FROM public.categories WHERE budget_id=target_budget AND id=replacement FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_CATEGORY_NOT_FOUND' USING ERRCODE='23503'; END IF;
    IF replacement_category.version<>(request#>>'{replacement,expectedVersion}')::bigint THEN
      RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001'; END IF;
    IF replacement_category.type<>current_category.type THEN RAISE EXCEPTION 'EB_CATEGORY_TYPE_MISMATCH' USING ERRCODE='23514'; END IF;
  ELSIF EXISTS(SELECT 1 FROM public.flows WHERE budget_id=target_budget AND category_id=target_category) THEN
    RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE='23503';
  END IF;
  SELECT ARRAY(SELECT id FROM public.occurrence_changes WHERE budget_id=target_budget AND patch->>'categoryId'=target_category::text) INTO change_ids;
  SELECT ARRAY(SELECT id FROM public.flows WHERE budget_id=target_budget AND (category_id=target_category OR id IN
    (SELECT flow_id FROM public.occurrence_changes WHERE budget_id=target_budget AND id=ANY(change_ids)))) INTO affected_flows;
  SELECT ARRAY(SELECT id FROM public.history WHERE budget_id=target_budget AND category_id=target_category) INTO history_ids;
  FOR target_set IN SELECT * FROM (VALUES ('flows',affected_flows),('occurrence_changes',change_ids),('history',history_ids)) sets(table_name,ids) LOOP
    EXECUTE format('SELECT id FROM public.%I WHERE budget_id=$1 AND id=ANY($2) ORDER BY id FOR UPDATE',target_set.table_name) USING target_budget,target_set.ids;
    EXECUTE format('SELECT EXISTS(SELECT 1 FROM public.%I WHERE budget_id=$1 AND id=ANY($2) AND version=9007199254740991)',target_set.table_name)
      INTO exhausted USING target_budget,target_set.ids;
    IF exhausted THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003'; END IF;
  END LOOP;
  -- Base replacements retain the direction. Clearing an open override can instead
  -- change it; move only the applied payment contribution using the existing
  -- financial rules. Archived snapshots and detached payments remain immutable.
  FOR occurrence IN SELECT c.* FROM public.occurrence_changes c WHERE c.budget_id=target_budget AND c.id=ANY(change_ids)
    AND NOT EXISTS(SELECT 1 FROM public.history h WHERE h.budget_id=target_budget AND h.schedule_id=c.schedule_id AND h.position=c.position)
    AND NOT EXISTS(SELECT 1 FROM public.schedule_positions p WHERE p.budget_id=target_budget AND p.schedule_id=c.schedule_id AND p.position=c.position)
    ORDER BY c.id LOOP
    context:=eb_private.fn_open_occurrence_context(target_budget,occurrence.flow_id,occurrence.schedule_id,occurrence.position);
    SELECT c.type INTO next_direction FROM public.flows f JOIN public.categories c ON c.budget_id=f.budget_id
      AND c.id=CASE WHEN f.category_id=target_category THEN replacement ELSE f.category_id END
      WHERE f.budget_id=target_budget AND f.id=occurrence.flow_id;
    IF (next_direction='transfer')<>(context->>'transferToAccountId' IS NOT NULL) THEN
      RAISE EXCEPTION 'EB_TRANSFER_CATEGORY' USING ERRCODE='23514'; END IF;
    IF next_direction<>context->>'direction' THEN
      -- Direction changes cannot reinterpret imported or receipt-linked financial
      -- evidence. This is the same protected boundary as an occurrence edit.
      IF EXISTS(SELECT 1 FROM public.transactions t WHERE t.budget_id=target_budget AND t.schedule_id=occurrence.schedule_id AND t.position=occurrence.position
        AND (t.source<>'manual' OR t.balance_state<>'applied' OR t.source_identity IS NOT NULL OR t.receipt_id IS NOT NULL OR t.history_id IS NOT NULL
          OR t.flow_id IS DISTINCT FROM occurrence.flow_id OR t.live_schedule_id IS DISTINCT FROM occurrence.schedule_id
          OR EXISTS(SELECT 1 FROM public.receipt_postings p WHERE p.budget_id=target_budget AND p.transaction_id=t.id)
          OR EXISTS(SELECT 1 FROM public.source_identities s WHERE s.budget_id=target_budget AND s.transaction_id=t.id)))
        OR EXISTS(SELECT 1 FROM public.receipts WHERE budget_id=target_budget AND schedule_id=occurrence.schedule_id AND position=occurrence.position)
        OR EXISTS(SELECT 1 FROM public.receipt_postings WHERE budget_id=target_budget AND schedule_id=occurrence.schedule_id AND position=occurrence.position) THEN
        RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE='23503'; END IF;
      SELECT COALESCE(sum(amount::numeric),0) INTO magnitude FROM public.transactions
        WHERE budget_id=target_budget AND schedule_id=occurrence.schedule_id AND position=occurrence.position AND balance_state='applied';
      IF magnitude>9007199254740991 THEN RAISE EXCEPTION 'EB_AMOUNT_OVERFLOW' USING ERRCODE='22003'; END IF;
      deltas:=deltas||jsonb_build_array(jsonb_build_object('accountId',context->'accountId','delta',
        CASE WHEN next_direction='income' THEN 2*magnitude ELSE -2*magnitude END));
    END IF;
  END LOOP;
  UPDATE public.flows SET category_id=CASE WHEN category_id=target_category THEN replacement ELSE category_id END,
    version=version+1,updated_at=written_at WHERE budget_id=target_budget AND id=ANY(affected_flows);
  UPDATE public.occurrence_changes SET patch=patch-'categoryId',version=version+1,updated_at=written_at
    WHERE budget_id=target_budget AND id=ANY(change_ids);
  UPDATE public.history SET category_id=NULL,version=version+1,updated_at=written_at WHERE budget_id=target_budget AND id=ANY(history_ids);
  DELETE FROM public.categories WHERE budget_id=target_budget AND id=target_category;
  accounts:=eb_private.fn_apply_account_deltas(target_budget,deltas,actor,written_at);
  SELECT COALESCE(jsonb_agg(jsonb_build_object('kind',kind,'id',id,'version',version,'operation','upsert') ORDER BY kind,id),'[]'::jsonb) INTO changes FROM (
    SELECT 'flow' AS kind,id,version FROM public.flows WHERE budget_id=target_budget AND id=ANY(affected_flows)
    UNION ALL SELECT 'occurrence-change',id,version FROM public.occurrence_changes WHERE budget_id=target_budget AND id=ANY(change_ids)
    UNION ALL SELECT 'history',id,version FROM public.history WHERE budget_id=target_budget AND id=ANY(history_ids)
  ) affected;
  changes:=changes||COALESCE((SELECT jsonb_agg(jsonb_build_object('kind','account','id',entry#>'{entity,id}','version',entry#>'{entity,version}','operation','upsert'))
    FROM jsonb_array_elements(accounts) entry),'[]'::jsonb)||jsonb_build_array(
    jsonb_build_object('kind','category','id',target_category,'version',current_category.version+1,'operation','delete'),
    jsonb_build_object('kind','budget','id',target_budget,'version',(SELECT version FROM public.budgets WHERE id=target_budget),'operation','invalidate'));
  revision:=eb_private.fn_record_budget_entity_changes(target_budget,changes,request_id);
  -- The category collection receives its tombstone; the grouped changes and budget
  -- invalidation refresh all financial collections from this same committed state.
  result:=jsonb_build_object('requestId',request_id,'scopeRevision',revision,'entities','[]'::jsonb,'deleted',jsonb_build_array(
    jsonb_build_object('kind','category','id',target_category,'budgetId',target_budget,'version',current_category.version+1)));
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,request_id,'budget',target_budget,'category.delete',encode(sha256(convert_to(request::text,'UTF8')),'hex'),result,revision,written_at);
  RETURN result;
END $function$;

CREATE OR REPLACE FUNCTION public.fn_category_mutate(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid; normalized jsonb; command_name text; mutation_request_id uuid; target_budget uuid; target_category uuid;
  payload jsonb; fingerprint text; prior public.mutation_receipts%ROWTYPE; current_category public.categories%ROWTYPE;
  parent uuid; parent_type text; category_type text; next_rank numeric; next_version bigint; revision bigint;
  result jsonb; written_at timestamptz; violated_constraint text;
BEGIN
  actor := eb_private.fn_require_mutation_actor(); normalized := eb_private.fn_category_command_input(request);
  command_name := normalized->>'command'; mutation_request_id := (normalized->>'requestId')::uuid; target_budget := (normalized->>'budgetId')::uuid;
  IF NOT EXISTS (SELECT 1 FROM public.budget_access WHERE budget_id=target_budget AND user_id=actor AND role IN ('edit','owner')) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE = '42501'; END IF;
  PERFORM eb_private.fn_lock_budget(target_budget);
  fingerprint := encode(sha256(convert_to(normalized::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.mutation_receipts r WHERE r.actor_id=actor AND r.request_id=mutation_request_id;
  IF FOUND THEN
    IF prior.command <> command_name OR prior.input_sha256 <> fingerprint THEN RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE = '22023'; END IF;
    RETURN prior.result;
  END IF;
  IF command_name='category.delete' THEN RETURN eb_private.fn_category_delete(normalized,actor); END IF;
  IF command_name='category.reorder' THEN RETURN eb_private.fn_category_reorder(normalized,actor); END IF;
  IF command_name='category.edit' THEN RETURN eb_private.fn_category_edit(normalized,actor); END IF;
  payload := CASE WHEN command_name='category.create' THEN normalized->'input' ELSE normalized->'patch' END;
  IF command_name='category.create' THEN
    parent := (payload->>'parentId')::uuid; category_type := payload->>'type'; next_version := 1;
  ELSE
    target_category := (normalized->>'categoryId')::uuid;
    SELECT * INTO current_category FROM public.categories WHERE budget_id=target_budget AND id=target_category FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE = '42501'; END IF;
    IF current_category.version <> (normalized->>'expectedVersion')::bigint THEN RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE = 'P0001'; END IF;
    IF current_category.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE = '22003'; END IF;
    next_version := current_category.version+1;
    parent := CASE WHEN payload ? 'parentId' THEN (payload->>'parentId')::uuid ELSE current_category.parent_id END;
    category_type := COALESCE(payload->>'type',current_category.type);
    IF category_type <> current_category.type AND (
      EXISTS (SELECT 1 FROM public.categories WHERE budget_id=target_budget AND parent_id=target_category)
      OR EXISTS (SELECT 1 FROM public.flows WHERE budget_id=target_budget AND category_id=target_category)
      OR EXISTS (SELECT 1 FROM public.occurrence_changes WHERE budget_id=target_budget AND patch->>'categoryId'=target_category::text)) THEN
      -- Retyping dependents requires its later coherent financial command.
      RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE = '23503'; END IF;
  END IF;
  IF parent IS NOT NULL THEN
    SELECT type INTO parent_type FROM public.categories WHERE budget_id=target_budget AND id=parent;
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_CATEGORY_PARENT_NOT_FOUND' USING ERRCODE = '23503'; END IF;
    IF parent_type <> category_type THEN RAISE EXCEPTION 'EB_CATEGORY_TYPE_MISMATCH' USING ERRCODE = '23514'; END IF;
  END IF;
  written_at := date_trunc('milliseconds',clock_timestamp());
  IF command_name='category.create' THEN
    IF payload ? 'sortOrder' THEN next_rank := eb_private.fn_json_sort_rank(payload->'sortOrder');
    ELSE SELECT COALESCE(max(sort_order),0)+1 INTO next_rank FROM public.categories
      WHERE budget_id=target_budget AND parent_id IS NOT DISTINCT FROM parent AND type=category_type;
      PERFORM eb_private.fn_json_sort_rank(to_jsonb(trim_scale(next_rank)::text)); END IF;
    INSERT INTO public.categories(budget_id,name,description,type,parent_id,icon_name,sort_order,created_at,updated_at)
      VALUES (target_budget,payload->>'name',payload->>'description',category_type,parent,payload->>'iconName',next_rank,written_at,written_at)
      RETURNING id INTO target_category;
  ELSE
    UPDATE public.categories SET name=CASE WHEN payload ? 'name' THEN payload->>'name' ELSE name END,
      description=CASE WHEN payload ? 'description' THEN payload->>'description' ELSE description END,
      icon_name=CASE WHEN payload ? 'iconName' THEN payload->>'iconName' ELSE icon_name END,
      sort_order=CASE WHEN payload ? 'sortOrder' THEN (payload->>'sortOrder')::numeric ELSE sort_order END,
      parent_id=parent,type=category_type,version=next_version,updated_at=written_at WHERE id=target_category;
  END IF;
  revision := eb_private.fn_record_budget_entity_change(target_budget,'category',target_category,next_version,'upsert',mutation_request_id);
  result := jsonb_build_object('requestId',mutation_request_id,'scopeRevision',revision,
    'entities',jsonb_build_array(jsonb_build_object('kind','category','entity',eb_private.fn_category_json(target_budget,target_category))),'deleted','[]'::jsonb);
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES (actor,mutation_request_id,'budget',target_budget,command_name,fingerprint,result,revision,written_at);
  RETURN result;
EXCEPTION WHEN unique_violation THEN
  GET STACKED DIAGNOSTICS violated_constraint = CONSTRAINT_NAME;
  IF violated_constraint='idx_categories_budget_name' THEN RAISE EXCEPTION 'EB_DUPLICATE_NAME' USING ERRCODE = '23505'; END IF;
  RAISE;
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_category_delete(jsonb,uuid) FROM PUBLIC;
DO $privileges$
DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_category_delete(jsonb,uuid) FROM %I',role_name);
  END LOOP;
END $privileges$;

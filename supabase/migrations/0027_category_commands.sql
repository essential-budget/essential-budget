CREATE UNIQUE INDEX idx_categories_budget_name ON public.categories (budget_id, lower(name COLLATE pg_catalog.pg_c_utf8));
ALTER TABLE public.categories ADD CONSTRAINT ck_categories_description CHECK (description IS NULL OR length(description) <= 1000);

CREATE FUNCTION eb_private.fn_category_command_input(request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog
AS $function$
DECLARE command_name text; payload jsonb; normalized jsonb := request; key text;
BEGIN
  IF jsonb_typeof(request) IS DISTINCT FROM 'object' OR NOT eb_private.fn_json_uuid_valid(request->'requestId')
    OR NOT eb_private.fn_json_uuid_valid(request->'budgetId') THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  command_name := request->>'command';
  CASE command_name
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
  RETURN jsonb_set(normalized,CASE WHEN command_name='category.create' THEN ARRAY['input'] ELSE ARRAY['patch'] END,payload);
END $function$;

CREATE FUNCTION eb_private.fn_category_json(target_budget_id uuid, target_category_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $function$
  SELECT jsonb_build_object('id',c.id,'budgetId',c.budget_id,'name',c.name,'description',c.description,
    'type',c.type,'parentId',c.parent_id,'iconName',c.icon_name,'sortOrder',trim_scale(c.sort_order)::text,
    'createdAt',to_char(c.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updatedAt',to_char(c.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'version',c.version)
  FROM public.categories c WHERE c.budget_id=target_budget_id AND c.id=target_category_id
$function$;

CREATE FUNCTION public.fn_category_mutate(request jsonb) RETURNS jsonb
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
      OR EXISTS (SELECT 1 FROM public.flows WHERE budget_id=target_budget AND category_id=target_category)) THEN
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

REVOKE ALL ON FUNCTION eb_private.fn_category_command_input(jsonb),eb_private.fn_category_json(uuid,uuid),public.fn_category_mutate(jsonb) FROM PUBLIC;
DO $privileges$
DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_category_command_input(jsonb),eb_private.fn_category_json(uuid,uuid),public.fn_category_mutate(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS (SELECT 1 FROM eb_private.installation WHERE mode='local') THEN GRANT EXECUTE ON FUNCTION public.fn_category_mutate(jsonb) TO eb_local_app;
  ELSE GRANT EXECUTE ON FUNCTION public.fn_category_mutate(jsonb) TO authenticated; END IF;
END $privileges$;

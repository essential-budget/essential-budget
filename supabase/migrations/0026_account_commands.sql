-- Account names retain case-insensitive uniqueness within their budget.
CREATE UNIQUE INDEX idx_accounts_budget_name ON public.accounts (budget_id, lower(name COLLATE pg_catalog.pg_c_utf8));
ALTER TABLE public.accounts ADD CONSTRAINT ck_accounts_description CHECK (description IS NULL OR length(description) <= 1000);

CREATE FUNCTION eb_private.fn_account_command_input(request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog
AS $function$
DECLARE command_name text; payload jsonb; normalized jsonb := request; key text;
BEGIN
  IF jsonb_typeof(request) IS DISTINCT FROM 'object' OR NOT eb_private.fn_json_uuid_valid(request->'requestId')
    OR NOT eb_private.fn_json_uuid_valid(request->'budgetId') THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  command_name := request->>'command';
  CASE command_name
    WHEN 'account.create' THEN
      IF NOT eb_private.fn_json_object_shape(request, ARRAY['command','requestId','budgetId','input'])
        OR jsonb_typeof(request->'input') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
      payload := '{"description":null,"iconName":null,"type":"checking"}'::jsonb || (request->'input');
      IF NOT eb_private.fn_json_object_shape(payload - 'sortOrder', ARRAY['name','description','iconName','type','balance']) THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
    WHEN 'account.update' THEN
      IF NOT eb_private.fn_json_object_shape(request, ARRAY['command','requestId','budgetId','accountId','expectedVersion','patch'])
        OR jsonb_typeof(request->'patch') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
      payload := request->'patch';
      IF payload = '{}'::jsonb OR payload - ARRAY['name','description','iconName','type','sortOrder'] <> '{}'::jsonb THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
    WHEN 'account.adjustBalance' THEN
      IF NOT eb_private.fn_json_object_shape(request, ARRAY['command','requestId','budgetId','accountId','expectedVersion','input'])
        OR NOT eb_private.fn_json_object_shape(request->'input', ARRAY['balance']) THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
      payload := request->'input';
    ELSE RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023';
  END CASE;
  IF command_name <> 'account.create' THEN
    IF NOT eb_private.fn_json_uuid_valid(request->'accountId') OR NOT eb_private.fn_json_integer_valid(request->'expectedVersion', 1, 9007199254740991) THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
    normalized := jsonb_set(normalized, '{expectedVersion}', to_jsonb((request->>'expectedVersion')::numeric::bigint));
  END IF;
  -- Budget and account names deliberately share one Unicode normalization rule.
  IF payload ? 'name' THEN payload := jsonb_set(payload, '{name}', to_jsonb(eb_private.fn_json_budget_name(payload->'name'))); END IF;
  FOREACH key IN ARRAY ARRAY['description','iconName'] LOOP
    IF payload ? key AND jsonb_typeof(payload->key) NOT IN ('string','null') THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  END LOOP;
  IF length(payload->>'description') > 1000 THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  IF payload ? 'type' AND (jsonb_typeof(payload->'type') IS DISTINCT FROM 'string' OR payload->>'type' NOT IN ('checking','savings')) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  IF payload ? 'balance' THEN payload := jsonb_set(payload, '{balance}', to_jsonb(eb_private.fn_json_minor_units(payload->'balance'))); END IF;
  IF payload ? 'sortOrder' THEN PERFORM eb_private.fn_json_sort_rank(payload->'sortOrder'); END IF;
  RETURN jsonb_set(normalized, CASE WHEN command_name = 'account.update' THEN ARRAY['patch'] ELSE ARRAY['input'] END, payload);
END $function$;

CREATE FUNCTION eb_private.fn_account_json(target_budget_id uuid, target_account_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $function$
  SELECT jsonb_build_object('id', a.id, 'budgetId', a.budget_id, 'name', a.name,
    'description', a.description, 'balance', a.balance, 'type', a.type, 'iconName', a.icon_name,
    'sortOrder', trim_scale(a.sort_order)::text, 'bankAccountId', a.bank_account_id, 'lastModifiedBy', a.last_modified_by,
    'createdAt', to_char(a.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updatedAt', to_char(a.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'version', a.version)
  FROM public.accounts a WHERE a.budget_id = target_budget_id AND a.id = target_account_id
$function$;

CREATE FUNCTION eb_private.fn_account_totals(target_budget_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog
AS $function$
DECLARE checking numeric; savings numeric; total numeric;
BEGIN
  -- Aggregate in exact, unbounded numeric; check final totals, not row-order-dependent partial sums.
  SELECT COALESCE(sum(balance::numeric) FILTER (WHERE type = 'checking'), 0),
    COALESCE(sum(balance::numeric) FILTER (WHERE type = 'savings'), 0), COALESCE(sum(balance::numeric), 0)
    INTO checking, savings, total FROM public.accounts WHERE budget_id = target_budget_id;
  IF checking NOT BETWEEN -9007199254740991 AND 9007199254740991
    OR savings NOT BETWEEN -9007199254740991 AND 9007199254740991
    OR total NOT BETWEEN -9007199254740991 AND 9007199254740991 THEN
    RAISE EXCEPTION 'EB_AMOUNT_OVERFLOW' USING ERRCODE = '22003'; END IF;
  RETURN jsonb_build_object('checking', checking, 'savings', savings, 'total', total);
END $function$;

CREATE FUNCTION eb_private.fn_record_budget_entity_change(target_budget_id uuid, entity_kind text, entity_id uuid,
  entity_version bigint, operation text, request_id uuid) RETURNS bigint
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog
AS $function$
DECLARE revision bigint; written_at timestamptz := date_trunc('milliseconds', clock_timestamp());
BEGIN
  IF entity_kind IS NULL OR length(entity_kind) = 0 OR entity_id IS NULL OR entity_version IS NULL
    OR entity_version NOT BETWEEN 1 AND 9007199254740991 OR operation IS NULL OR operation NOT IN ('upsert','delete','invalidate')
    OR request_id IS NULL THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  UPDATE public.scope_revisions s SET revision = s.revision + 1, updated_at = written_at
    WHERE s.kind = 'budget' AND s.id = target_budget_id AND s.revision < 9007199254740991 RETURNING s.revision INTO revision;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_REVISION_OVERFLOW' USING ERRCODE = '22003'; END IF;
  INSERT INTO public.scope_changes(scope_kind, scope_id, revision, ordinal, entity_kind, entity_id, entity_version, operation, request_id, created_at)
    VALUES ('budget', target_budget_id, revision, 1, entity_kind, entity_id, entity_version, operation, request_id, written_at);
  INSERT INTO public.change_delivery(scope_kind, scope_id, revision) VALUES ('budget', target_budget_id, revision);
  RETURN revision;
END $function$;

CREATE FUNCTION public.fn_account_mutate(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid; normalized jsonb; command_name text; mutation_request_id uuid; target_budget uuid; target_account uuid;
  payload jsonb; fingerprint text; prior public.mutation_receipts%ROWTYPE; current_account public.accounts%ROWTYPE;
  next_version bigint; revision bigint; result jsonb; written_at timestamptz; next_rank numeric; violated_constraint text;
BEGIN
  actor := eb_private.fn_require_mutation_actor();
  normalized := eb_private.fn_account_command_input(request);
  command_name := normalized->>'command'; mutation_request_id := (normalized->>'requestId')::uuid;
  target_budget := (normalized->>'budgetId')::uuid;
  IF NOT EXISTS (SELECT 1 FROM public.budget_access WHERE budget_id = target_budget AND user_id = actor AND role IN ('edit','owner')) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE = '42501'; END IF;
  PERFORM eb_private.fn_lock_budget(target_budget);
  fingerprint := encode(sha256(convert_to(normalized::text, 'UTF8')), 'hex');
  SELECT * INTO prior FROM public.mutation_receipts r WHERE r.actor_id = actor AND r.request_id = mutation_request_id;
  IF FOUND THEN
    IF prior.command <> command_name OR prior.input_sha256 <> fingerprint THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE = '22023'; END IF;
    RETURN prior.result;
  END IF;
  payload := CASE WHEN command_name = 'account.update' THEN normalized->'patch' ELSE normalized->'input' END;
  IF command_name = 'account.create' THEN
    IF payload ? 'sortOrder' THEN next_rank := eb_private.fn_json_sort_rank(payload->'sortOrder');
    ELSE SELECT COALESCE(max(sort_order), 0) + 1 INTO next_rank FROM public.accounts WHERE budget_id = target_budget;
      PERFORM eb_private.fn_json_sort_rank(to_jsonb(trim_scale(next_rank)::text)); END IF;
    written_at := date_trunc('milliseconds', clock_timestamp()); next_version := 1;
    INSERT INTO public.accounts(budget_id, name, description, balance, type, icon_name, sort_order, last_modified_by, created_at, updated_at)
      VALUES (target_budget, payload->>'name', payload->>'description', (payload->>'balance')::numeric::bigint,
        payload->>'type', payload->>'iconName', next_rank, actor, written_at, written_at) RETURNING id INTO target_account;
  ELSE
    target_account := (normalized->>'accountId')::uuid;
    SELECT * INTO current_account FROM public.accounts WHERE budget_id = target_budget AND id = target_account FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE = '42501'; END IF;
    IF current_account.version <> (normalized->>'expectedVersion')::bigint THEN RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE = 'P0001'; END IF;
    IF current_account.version = 9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE = '22003'; END IF;
    written_at := date_trunc('milliseconds', clock_timestamp()); next_version := current_account.version + 1;
    UPDATE public.accounts SET
      name = CASE WHEN payload ? 'name' THEN payload->>'name' ELSE name END,
      description = CASE WHEN payload ? 'description' THEN payload->>'description' ELSE description END,
      icon_name = CASE WHEN payload ? 'iconName' THEN payload->>'iconName' ELSE icon_name END,
      type = CASE WHEN payload ? 'type' THEN payload->>'type' ELSE type END,
      sort_order = CASE WHEN payload ? 'sortOrder' THEN (payload->>'sortOrder')::numeric ELSE sort_order END,
      balance = CASE WHEN command_name = 'account.adjustBalance' THEN (payload->>'balance')::numeric::bigint ELSE balance END,
      last_modified_by = actor, version = next_version, updated_at = written_at WHERE id = target_account;
  END IF;
  PERFORM eb_private.fn_account_totals(target_budget);
  revision := eb_private.fn_record_budget_entity_change(target_budget, 'account', target_account, next_version, 'upsert', mutation_request_id);
  result := jsonb_build_object('requestId', mutation_request_id, 'scopeRevision', revision,
    'entities', jsonb_build_array(jsonb_build_object('kind','account','entity',eb_private.fn_account_json(target_budget, target_account))), 'deleted', '[]'::jsonb);
  INSERT INTO public.mutation_receipts(actor_id, request_id, scope_kind, scope_id, command, input_sha256, result, committed_revision, created_at)
    VALUES (actor, mutation_request_id, 'budget', target_budget, command_name, fingerprint, result, revision, written_at);
  RETURN result;
EXCEPTION WHEN unique_violation THEN
  GET STACKED DIAGNOSTICS violated_constraint = CONSTRAINT_NAME;
  IF violated_constraint = 'idx_accounts_budget_name' THEN RAISE EXCEPTION 'EB_DUPLICATE_NAME' USING ERRCODE = '23505'; END IF;
  RAISE;
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_account_command_input(jsonb), eb_private.fn_account_json(uuid,uuid),
  eb_private.fn_account_totals(uuid), eb_private.fn_record_budget_entity_change(uuid,text,uuid,bigint,text,uuid),
  public.fn_account_mutate(jsonb) FROM PUBLIC;
DO $privileges$
DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_account_command_input(jsonb), eb_private.fn_account_json(uuid,uuid), eb_private.fn_account_totals(uuid), eb_private.fn_record_budget_entity_change(uuid,text,uuid,bigint,text,uuid), public.fn_account_mutate(jsonb) FROM %I', role_name);
  END LOOP;
  IF EXISTS (SELECT 1 FROM eb_private.installation WHERE mode = 'local') THEN GRANT EXECUTE ON FUNCTION public.fn_account_mutate(jsonb) TO eb_local_app;
  ELSE GRANT EXECUTE ON FUNCTION public.fn_account_mutate(jsonb) TO authenticated; END IF;
END $privileges$;

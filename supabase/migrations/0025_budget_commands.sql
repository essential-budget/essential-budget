CREATE FUNCTION eb_private.fn_json_budget_name(input jsonb) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog
AS $function$
DECLARE value text;
BEGIN
  IF jsonb_typeof(input) IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  -- The same whitespace set as the shared string trim operation. PostgreSQL
  -- JSONB already rejects NUL and unpaired Unicode surrogates.
  value := btrim(input #>> '{}', U&'\0009\000a\000b\000c\000d\0020\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff');
  IF length(value) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  RETURN value;
END $function$;

CREATE FUNCTION eb_private.fn_budget_command_input(request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog
AS $function$
DECLARE command_name text; payload jsonb; normalized jsonb; key text;
BEGIN
  IF jsonb_typeof(request) IS DISTINCT FROM 'object' OR NOT eb_private.fn_json_uuid_valid(request->'requestId') THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023';
  END IF;
  command_name := request->>'command';
  normalized := request;
  CASE command_name
    WHEN 'budget.create' THEN
      IF NOT eb_private.fn_json_object_shape(request, ARRAY['command', 'requestId', 'input'])
        OR jsonb_typeof(request->'input') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
      payload := '{"receiptsFirst":false,"shareDetailsVisibleToAll":false}'::jsonb || (request->'input');
      IF NOT eb_private.fn_json_object_shape(payload, ARRAY['name', 'currency', 'receiptsFirst', 'shareDetailsVisibleToAll']) THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
    WHEN 'budget.update' THEN
      IF NOT eb_private.fn_json_object_shape(request, ARRAY['command', 'requestId', 'budgetId', 'expectedVersion', 'patch'])
        OR jsonb_typeof(request->'patch') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
      payload := request->'patch';
      IF payload = '{}'::jsonb OR payload - ARRAY['name', 'currency', 'receiptsFirst', 'shareDetailsVisibleToAll'] <> '{}'::jsonb THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
    WHEN 'budget.delete' THEN
      IF NOT eb_private.fn_json_object_shape(request, ARRAY['command', 'requestId', 'budgetId', 'expectedVersion']) THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
      payload := '{}'::jsonb;
    ELSE RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023';
  END CASE;
  IF command_name <> 'budget.create' THEN
    IF NOT eb_private.fn_json_uuid_valid(request->'budgetId') OR NOT eb_private.fn_json_integer_valid(request->'expectedVersion', 1, 9007199254740991) THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
    normalized := jsonb_set(normalized, '{expectedVersion}', to_jsonb((request->>'expectedVersion')::numeric::bigint));
  END IF;
  IF payload ? 'name' THEN payload := jsonb_set(payload, '{name}', to_jsonb(eb_private.fn_json_budget_name(payload->'name'))); END IF;
  IF payload ? 'currency' AND (jsonb_typeof(payload->'currency') IS DISTINCT FROM 'string' OR payload->>'currency' !~ '^[A-Z]{3}$') THEN
    RAISE EXCEPTION 'EB_UNSUPPORTED_CURRENCY' USING ERRCODE = '22023'; END IF;
  FOREACH key IN ARRAY ARRAY['receiptsFirst', 'shareDetailsVisibleToAll'] LOOP
    IF payload ? key AND jsonb_typeof(payload->key) IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  END LOOP;
  IF command_name = 'budget.create' THEN RETURN jsonb_set(normalized, '{input}', payload); END IF;
  IF command_name = 'budget.update' THEN RETURN jsonb_set(normalized, '{patch}', payload); END IF;
  RETURN normalized;
END $function$;

CREATE FUNCTION eb_private.fn_require_mutation_actor() RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid;
BEGIN
  PERFORM eb_private.fn_lock_identity();
  actor := eb_private.fn_current_actor();
  IF actor IS NULL THEN RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.instance_members WHERE user_id = actor) THEN
    RAISE EXCEPTION 'EB_MEMBERSHIP_REQUIRED' USING ERRCODE = '42501'; END IF;
  -- Phase 05 replaces this fail-closed check with verified recovery enrollment.
  IF EXISTS (SELECT 1 FROM eb_private.installation WHERE mode = 'local') THEN
    RAISE EXCEPTION 'EB_RECOVERY_REQUIRED' USING ERRCODE = '55000'; END IF;
  RETURN actor;
END $function$;

CREATE FUNCTION eb_private.fn_budget_json(target_budget_id uuid, actor_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $function$
  SELECT jsonb_build_object('id', b.id, 'name', b.name, 'currency', b.currency,
    'receiptsFirst', b.receipts_first, 'shareDetailsVisibleToAll', b.share_details_visible_to_all,
    'isAiGenerated', b.is_ai_generated, 'themeId', b.theme_id, 'iconSetId', b.icon_set_id, 'permission', a.role,
    'createdAt', to_char(b.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updatedAt', to_char(b.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'version', b.version)
  FROM public.budgets b JOIN public.budget_access a ON a.budget_id = b.id AND a.user_id = actor_id
  WHERE b.id = target_budget_id
$function$;

CREATE FUNCTION eb_private.fn_record_budget_change(target_budget_id uuid, target_version bigint, operation text, request_id uuid, audience uuid[]) RETURNS bigint
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog
AS $function$
DECLARE revision bigint; personal_revision bigint; recipient uuid; written_at timestamptz := date_trunc('milliseconds', clock_timestamp());
BEGIN
  IF operation IS NULL OR operation NOT IN ('upsert', 'delete') OR target_version IS NULL OR target_version NOT BETWEEN 1 AND 9007199254740991
    OR request_id IS NULL OR audience IS NULL OR cardinality(audience) = 0 OR array_position(audience, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  UPDATE public.scope_revisions s SET revision = s.revision + 1, updated_at = written_at
    WHERE kind = 'budget' AND id = target_budget_id AND s.revision < 9007199254740991 RETURNING s.revision INTO revision;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_REVISION_OVERFLOW' USING ERRCODE = '22003'; END IF;
  INSERT INTO public.scope_changes(scope_kind, scope_id, revision, ordinal, entity_kind, entity_id, entity_version, operation, request_id, created_at)
    VALUES ('budget', target_budget_id, revision, 1, 'budget', target_budget_id, target_version, operation, request_id, written_at);
  INSERT INTO public.change_delivery(scope_kind, scope_id, revision) VALUES ('budget', target_budget_id, revision);
  FOR recipient IN SELECT DISTINCT value FROM unnest(audience) value ORDER BY value LOOP
    UPDATE public.scope_revisions s SET revision = s.revision + 1, updated_at = written_at
      WHERE kind = 'personal' AND id = recipient AND s.revision < 9007199254740991 RETURNING s.revision INTO personal_revision;
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_REVISION_OVERFLOW' USING ERRCODE = '22003'; END IF;
    INSERT INTO public.scope_changes(scope_kind, scope_id, revision, ordinal, entity_kind, entity_id, entity_version, operation, request_id, created_at)
      VALUES ('personal', recipient, personal_revision, 1, 'budget', target_budget_id, target_version,
        CASE WHEN operation = 'delete' THEN 'delete' ELSE 'invalidate' END, request_id, written_at);
    INSERT INTO public.change_delivery(scope_kind, scope_id, revision) VALUES ('personal', recipient, personal_revision);
  END LOOP;
  RETURN revision;
END $function$;

CREATE FUNCTION public.fn_budget_mutate(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid; normalized jsonb; command_name text; mutation_request_id uuid; target uuid; payload jsonb;
  fingerprint text; prior public.mutation_receipts%ROWTYPE; current_budget public.budgets%ROWTYPE;
  audience uuid[]; selected_users uuid[] := '{}'; revision bigint; next_version bigint; result jsonb; written_at timestamptz;
  table_name text; has_content boolean;
BEGIN
  actor := eb_private.fn_require_mutation_actor();
  normalized := eb_private.fn_budget_command_input(request);
  command_name := normalized->>'command';
  mutation_request_id := (normalized->>'requestId')::uuid;
  fingerprint := encode(sha256(convert_to(normalized::text, 'UTF8')), 'hex');
  SELECT * INTO prior FROM public.mutation_receipts r WHERE r.actor_id = actor AND r.request_id = mutation_request_id;
  IF FOUND THEN
    IF prior.command <> command_name OR prior.input_sha256 <> fingerprint THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE = '22023'; END IF;
    IF command_name = 'budget.delete' THEN RETURN prior.result; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.budget_access WHERE budget_id = prior.scope_id AND user_id = actor AND role = 'owner') THEN
      RAISE EXCEPTION 'EB_DENIED' USING ERRCODE = '42501'; END IF;
    RETURN prior.result;
  END IF;
  payload := CASE WHEN command_name = 'budget.create' THEN normalized->'input' ELSE COALESCE(normalized->'patch', '{}'::jsonb) END;
  IF payload ? 'currency' AND NOT EXISTS (SELECT 1 FROM public.currencies WHERE code = payload->>'currency') THEN
    RAISE EXCEPTION 'EB_UNSUPPORTED_CURRENCY' USING ERRCODE = '22023'; END IF;
  IF command_name = 'budget.create' THEN
    written_at := date_trunc('milliseconds', clock_timestamp());
    INSERT INTO public.budgets(name, currency, receipts_first, share_details_visible_to_all, created_at, updated_at)
      VALUES (payload->>'name', payload->>'currency', (payload->>'receiptsFirst')::boolean,
        (payload->>'shareDetailsVisibleToAll')::boolean, written_at, written_at) RETURNING id INTO target;
    INSERT INTO public.budget_access(budget_id, user_id, role) VALUES (target, actor, 'owner');
    INSERT INTO public.user_budget_sort(user_id, budget_id) VALUES (actor, target);
    INSERT INTO public.scope_revisions(kind, id) VALUES ('budget', target);
    audience := ARRAY[actor]; next_version := 1;
  ELSE
    target := (normalized->>'budgetId')::uuid;
    IF NOT EXISTS (SELECT 1 FROM public.budget_access WHERE budget_id = target AND user_id = actor AND role = 'owner') THEN
      RAISE EXCEPTION 'EB_DENIED' USING ERRCODE = '42501'; END IF;
    -- Parent update lock precedes both its guard and dependency reads. A first
    -- financial insert cannot hold a parent key while waiting on this command.
    SELECT * INTO current_budget FROM public.budgets WHERE id = target FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE = '42501'; END IF;
    IF current_budget.version <> (normalized->>'expectedVersion')::bigint THEN
      -- A permanent expected-version mismatch is not a retryable serialization failure.
      RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE = 'P0001'; END IF;
    IF current_budget.version = 9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE = '22003'; END IF;
    written_at := date_trunc('milliseconds', clock_timestamp());
    next_version := current_budget.version + 1;
    SELECT array_agg(user_id ORDER BY user_id) INTO audience FROM public.budget_access WHERE budget_id = target;
    IF command_name = 'budget.update' THEN
      UPDATE public.budgets SET name = CASE WHEN payload ? 'name' THEN payload->>'name' ELSE name END,
        currency = CASE WHEN payload ? 'currency' THEN payload->>'currency' ELSE currency END,
        receipts_first = CASE WHEN payload ? 'receiptsFirst' THEN (payload->>'receiptsFirst')::boolean ELSE receipts_first END,
        share_details_visible_to_all = CASE WHEN payload ? 'shareDetailsVisibleToAll' THEN (payload->>'shareDetailsVisibleToAll')::boolean ELSE share_details_visible_to_all END,
        version = next_version, updated_at = written_at WHERE id = target;
    ELSE
      -- Initial command scope permits empty-budget deletion. Feature contents,
      -- files, recovery generations and jobs require their later disposal protocol.
      FOR table_name IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'budget_id' AND NOT a.attisdropped
        WHERE n.nspname = 'public' AND c.relkind = 'r' AND a.atttypid = 'uuid'::regtype
          AND c.relname NOT IN ('budget_access', 'user_budget_sort', 'access_audit') ORDER BY c.relname LOOP
        EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE budget_id = $1)', table_name) INTO has_content USING target;
        IF has_content THEN RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE = '23503'; END IF;
      END LOOP;
      IF EXISTS (SELECT 1 FROM public.jobs WHERE scope_kind = 'budget' AND scope_id = target)
        OR EXISTS (SELECT 1 FROM public.job_schedules WHERE scope_kind = 'budget' AND scope_id = target) THEN
        RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE = '23503'; END IF;
      SELECT COALESCE(array_agg(user_id ORDER BY user_id), '{}'::uuid[]) INTO selected_users
        FROM public.user_settings WHERE last_selected_budget_id = target;
      IF EXISTS (SELECT 1 FROM public.user_settings WHERE user_id = ANY(selected_users) AND version = 9007199254740991) THEN
        RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE = '22003'; END IF;
      UPDATE public.user_settings SET last_selected_budget_id = NULL, version = version + 1, updated_at = written_at
        WHERE user_id = ANY(selected_users);
      DELETE FROM public.budgets WHERE id = target;
    END IF;
  END IF;
  revision := eb_private.fn_record_budget_change(target, next_version,
    CASE WHEN command_name = 'budget.delete' THEN 'delete' ELSE 'upsert' END, mutation_request_id, audience);
  INSERT INTO public.scope_changes(scope_kind, scope_id, revision, ordinal, entity_kind, entity_id, entity_version, operation, request_id, created_at)
    SELECT 'personal', u.user_id, r.revision, 2, 'settings', u.user_id, u.version, 'invalidate', mutation_request_id, written_at
    FROM public.user_settings u JOIN public.scope_revisions r ON r.kind = 'personal' AND r.id = u.user_id
    WHERE u.user_id = ANY(selected_users);
  result := jsonb_build_object('requestId', mutation_request_id, 'scopeRevision', revision,
    'entities', CASE WHEN command_name = 'budget.delete' THEN '[]'::jsonb ELSE
      jsonb_build_array(jsonb_build_object('kind', 'budget', 'entity', eb_private.fn_budget_json(target, actor))) END,
    'deleted', CASE WHEN command_name = 'budget.delete' THEN
      jsonb_build_array(jsonb_build_object('kind', 'budget', 'id', target, 'version', next_version)) ELSE '[]'::jsonb END);
  INSERT INTO public.mutation_receipts(actor_id, request_id, scope_kind, scope_id, command, input_sha256, result, committed_revision, created_at)
    VALUES (actor, mutation_request_id, 'budget', target, command_name, fingerprint, result, revision, written_at);
  RETURN result;
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_json_budget_name(jsonb), eb_private.fn_budget_command_input(jsonb),
  eb_private.fn_require_mutation_actor(), eb_private.fn_budget_json(uuid, uuid),
  eb_private.fn_record_budget_change(uuid, bigint, text, uuid, uuid[]), public.fn_budget_mutate(jsonb) FROM PUBLIC;
DO $command_privileges$
DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role', 'eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_json_budget_name(jsonb), eb_private.fn_budget_command_input(jsonb), eb_private.fn_require_mutation_actor(), eb_private.fn_budget_json(uuid, uuid), eb_private.fn_record_budget_change(uuid, bigint, text, uuid, uuid[]), public.fn_budget_mutate(jsonb) FROM %I', role_name);
  END LOOP;
  IF EXISTS (SELECT 1 FROM eb_private.installation WHERE mode = 'local') THEN
    GRANT EXECUTE ON FUNCTION public.fn_budget_mutate(jsonb) TO eb_local_app;
  ELSE GRANT EXECUTE ON FUNCTION public.fn_budget_mutate(jsonb) TO authenticated;
  END IF;
END $command_privileges$;

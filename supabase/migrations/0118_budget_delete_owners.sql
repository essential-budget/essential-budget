-- Retain the multi-owner deletion refusal inside the authorized mutation.
-- Existing grants and definer hardening remain unchanged by replacement.
CREATE OR REPLACE FUNCTION public.fn_budget_mutate(request jsonb) RETURNS jsonb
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
  payload := CASE WHEN command_name IN ('budget.create','budget.sample') THEN normalized->'input' ELSE COALESCE(normalized->'patch', '{}'::jsonb) END;
  IF payload ? 'currency' AND NOT EXISTS (SELECT 1 FROM public.currencies WHERE code = payload->>'currency') THEN
    RAISE EXCEPTION 'EB_UNSUPPORTED_CURRENCY' USING ERRCODE = '22023'; END IF;
  IF command_name IN ('budget.create','budget.sample') THEN
    IF command_name='budget.sample' AND EXISTS(SELECT 1 FROM public.budget_access WHERE user_id=actor) THEN
      RAISE EXCEPTION 'EB_SAMPLE_BUDGET_EXISTS' USING ERRCODE='55000'; END IF;
    written_at := date_trunc('milliseconds', clock_timestamp());
    INSERT INTO public.budgets(name, currency, receipts_first, share_details_visible_to_all, created_at, updated_at)
      VALUES (payload->>'name', payload->>'currency', COALESCE((payload->>'receiptsFirst')::boolean,false),
        COALESCE((payload->>'shareDetailsVisibleToAll')::boolean,false), written_at, written_at) RETURNING id INTO target;
    INSERT INTO public.budget_access(budget_id, user_id, role) VALUES (target, actor, 'owner');
    INSERT INTO public.user_budget_sort(user_id, budget_id) VALUES (actor, target);
    INSERT INTO public.scope_revisions(kind, id) VALUES ('budget', target);
    audience := ARRAY[actor]; next_version := 1;
    IF command_name='budget.sample' THEN
      PERFORM eb_private.fn_seed_sample_budget(target,payload->>'language',(payload->>'startDate')::date);
      UPDATE public.user_settings SET last_selected_budget_id=target,welcome_complete=true,version=version+1,updated_at=written_at
        WHERE user_id=actor AND version<9007199254740991;
      IF NOT FOUND THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003'; END IF;
      selected_users := ARRAY[actor];
    END IF;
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
      -- fn_require_mutation_actor already owns the identity serialization row.
      -- Membership writers acquire that same row before changing any owners;
      -- a Repeatable Read snapshot also conflicts on its real revision update.
      IF (SELECT count(*) FROM public.budget_access WHERE budget_id = target AND role = 'owner') > 1 THEN
        RAISE EXCEPTION 'EB_BUDGET_HAS_COOWNERS' USING ERRCODE = '23514';
      END IF;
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

-- Only a current owner may inspect this deletion warning. No identities are exposed.
CREATE FUNCTION public.fn_budget_ownership_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid; target uuid; budget_version bigint;
BEGIN
  IF eb_private.fn_json_object_shape(request,ARRAY['budgetId']) IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'budgetId') IS NOT TRUE THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  target:=(request->>'budgetId')::uuid;
  actor:=eb_private.fn_current_actor();
  IF actor IS NULL THEN RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE='42501';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.instance_members WHERE user_id=actor) THEN
    RAISE EXCEPTION 'EB_MEMBERSHIP_REQUIRED' USING ERRCODE='42501';END IF;
  SELECT b.version INTO budget_version FROM public.budgets b JOIN public.budget_access a ON a.budget_id=b.id
    WHERE b.id=target AND a.user_id=actor AND a.role='owner';
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  RETURN jsonb_build_object('budgetId',target,'version',budget_version,
    'ownerCount',(SELECT count(*) FROM public.budget_access WHERE budget_id=target AND role='owner'));
END $function$;
REVOKE ALL ON FUNCTION public.fn_budget_ownership_read(jsonb) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.fn_budget_ownership_read(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.fn_budget_ownership_read(jsonb) TO authenticated;
  END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='eb_local_app') THEN
    GRANT EXECUTE ON FUNCTION public.fn_budget_ownership_read(jsonb) TO eb_local_app;
  END IF;
END $privileges$;

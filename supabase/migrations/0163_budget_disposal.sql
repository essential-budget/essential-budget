-- Job settlement is shared; hosted publication reconciliation overrides only dispatch.
CREATE FUNCTION eb_private.fn_cancel_disposal_job(target_job uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE job public.jobs%ROWTYPE; stamp timestamptz;
BEGIN
  PERFORM eb_private.fn_lock_identity();
  SELECT * INTO STRICT job FROM public.jobs WHERE id=target_job FOR UPDATE;
  IF job.scope_kind<>'budget' OR job.kind NOT IN ('search.reindex','backup.generate') OR job.state='uncertain' THEN
    RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE='23503';END IF;
  IF job.state NOT IN ('queued','retry-wait','running') THEN RETURN;END IF;
  IF job.version>=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
  IF job.state='running' THEN
    IF NOT eb_private.fn_job_settle(job.id,job.lease_token,job.fence,'cancelled','cancelled',job.lease_expires_at<=clock_timestamp()) THEN
      RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
  ELSE
    stamp:=date_trunc('milliseconds',clock_timestamp());
    UPDATE public.jobs SET state='cancelled',cancel_requested_at=stamp,finished_at=stamp,error_code='cancelled',
      version=version+1,updated_at=stamp WHERE id=job.id;
  END IF;
END $function$;

CREATE FUNCTION eb_private.fn_dispose_budget_job(target_job uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.jobs WHERE id=target_job AND scope_kind='budget' AND kind='search.reindex') THEN
    RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE='23503';END IF;
  PERFORM eb_private.fn_cancel_disposal_job(target_job);
END $function$;

CREATE FUNCTION eb_private.fn_dispose_budget_contents(target_budget uuid,review jsonb,request_id_value uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE actor uuid; current_revision bigint; item uuid; recipient uuid; notice_recipients uuid[];
  table_name text; has_content boolean; personal_revision bigint; stamp timestamptz;
BEGIN
  actor:=eb_private.fn_require_mutation_actor();
  PERFORM 1 FROM public.budgets WHERE id=target_budget FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.budget_access WHERE budget_id=target_budget AND user_id=actor AND role='owner') THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  IF (SELECT count(*) FROM public.budget_access WHERE budget_id=target_budget AND role='owner')<>1 THEN
    RAISE EXCEPTION 'EB_BUDGET_HAS_COOWNERS' USING ERRCODE='23514';END IF;
  SELECT revision INTO current_revision FROM public.scope_revisions WHERE kind='budget' AND id=target_budget FOR UPDATE;
  IF current_revision IS DISTINCT FROM (review->>'scopeRevision')::bigint
    OR eb_private.fn_budget_disposal_token(target_budget) IS DISTINCT FROM review->>'resourceToken' THEN
    RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE='23503';END IF;
  -- New budget-owned tables need an explicit disposal policy before their data can be removed.
  FOR table_name IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname='budget_id' AND NOT a.attisdropped
    WHERE n.nspname='public' AND c.relkind='r' AND a.atttypid='uuid'::regtype
      AND c.relname<>ALL(ARRAY['access_audit','accounts','backup_generations','bank_accounts','bank_connections','bank_sync_checkpoints','bank_transactions','budget_access','budget_attributions','categories','file_objects','flows','history','import_batches','invitations','merchant_aliases','notifications','occurrence_changes','package_reads','product_mappings','product_names','product_pairings','product_records','receipt_batches','receipt_images','receipt_lines','receipt_match_dismissals','receipt_posting_lines','receipt_postings','receipt_sync_proposals','receipt_sync_rules','receipts','recipe_images','recipe_ingredients','recipes','schedule_positions','schedules','shopping_items','shopping_lists','source_identities','transactions','user_budget_sort']) ORDER BY c.relname LOOP
    EXECUTE format('SELECT EXISTS(SELECT 1 FROM public.%I WHERE budget_id=$1)',table_name) INTO has_content USING target_budget;
    IF has_content THEN RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE='23503';END IF;
  END LOOP;
  -- The implemented byte-cleanup capability owns images. Retained archive manifests stay protected.
  IF EXISTS(SELECT 1 FROM public.file_objects f WHERE f.budget_id=target_budget AND f.kind<>'image'
    AND NOT (f.kind='archive-part' AND EXISTS(SELECT 1 FROM public.backup_generations g WHERE g.budget_id=target_budget AND g.manifest_object_id=f.id))) THEN
    RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE='23503';END IF;
  -- External delivery may already have happened. Do not erase uncertainty or cancel unrelated personal work.
  IF EXISTS(SELECT 1 FROM public.notification_deliveries d JOIN public.notifications n ON n.id=d.notification_id
    LEFT JOIN public.jobs j ON j.id=d.job_id WHERE n.budget_id=target_budget
      AND (d.state IN ('pending','uncertain') OR j.state IN ('queued','retry-wait','running','uncertain'))) THEN
    RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE='23503';END IF;
  PERFORM eb_private.fn_record_budget_disposal(target_budget);
  FOR item IN SELECT id FROM public.jobs WHERE scope_kind='budget' AND scope_id=target_budget
    AND state IN ('queued','retry-wait','running','uncertain') ORDER BY id FOR UPDATE LOOP
    PERFORM eb_private.fn_dispose_budget_job(item);
  END LOOP;
  IF EXISTS(SELECT 1 FROM public.job_schedules WHERE scope_kind='budget' AND scope_id=target_budget AND enabled AND version>=9007199254740991) THEN
    RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
  stamp:=date_trunc('milliseconds',clock_timestamp());
  UPDATE public.job_schedules SET enabled=false,version=version+1,updated_at=stamp
    WHERE scope_kind='budget' AND scope_id=target_budget AND enabled;
  SELECT COALESCE(array_agg(DISTINCT recipient_id ORDER BY recipient_id),'{}'::uuid[]) INTO notice_recipients
    FROM public.notifications WHERE budget_id=target_budget;
  DELETE FROM public.notifications WHERE budget_id=target_budget;
  FOREACH recipient IN ARRAY notice_recipients LOOP
    INSERT INTO public.scope_revisions(kind,id) VALUES('personal',recipient) ON CONFLICT DO NOTHING;
    UPDATE public.scope_revisions SET revision=revision+1,updated_at=stamp
      WHERE kind='personal' AND id=recipient AND revision<9007199254740991 RETURNING revision INTO personal_revision;
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_REVISION_OVERFLOW' USING ERRCODE='22003';END IF;
    INSERT INTO public.scope_changes(scope_kind,scope_id,revision,ordinal,entity_kind,entity_id,entity_version,operation,request_id,created_at)
      VALUES('personal',recipient,personal_revision,1,'notification',recipient,personal_revision,'invalidate',request_id_value,stamp);
    INSERT INTO public.change_delivery(scope_kind,scope_id,revision) VALUES('personal',recipient,personal_revision);
  END LOOP;
  INSERT INTO public.pending_object_deletions(object_id)
    SELECT id FROM public.file_objects WHERE budget_id=target_budget AND kind='image' ON CONFLICT DO NOTHING;
  -- Receipt posting foreign-key updates must run while the guarded budget still exists.
  DELETE FROM public.receipt_postings WHERE budget_id=target_budget;
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_cancel_disposal_job(uuid),eb_private.fn_dispose_budget_job(uuid),
  eb_private.fn_dispose_budget_contents(uuid,jsonb,uuid) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_cancel_disposal_job(uuid),eb_private.fn_dispose_budget_job(uuid),eb_private.fn_dispose_budget_contents(uuid,jsonb,uuid) FROM %I',role_name);
  END LOOP;
END $privileges$;

CREATE OR REPLACE FUNCTION eb_private.fn_budget_command_input(request jsonb) RETURNS jsonb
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
    WHEN 'budget.sample' THEN
      IF NOT eb_private.fn_json_object_shape(request, ARRAY['command','requestId','input'])
        OR NOT eb_private.fn_json_object_shape(request->'input', ARRAY['name','currency','language','startDate']) THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
      payload := request->'input';
      IF jsonb_typeof(payload->'language') IS DISTINCT FROM 'string' OR payload->>'language' NOT IN ('en','es')
        OR NOT eb_private.fn_json_date_valid(payload->'startDate') OR payload->>'startDate' > '9999-12-01' THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
    WHEN 'budget.update' THEN
      IF NOT eb_private.fn_json_object_shape(request, ARRAY['command', 'requestId', 'budgetId', 'expectedVersion', 'patch'])
        OR jsonb_typeof(request->'patch') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
      payload := request->'patch';
      IF payload = '{}'::jsonb OR payload - ARRAY['name', 'currency', 'receiptsFirst', 'shareDetailsVisibleToAll'] <> '{}'::jsonb THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
    WHEN 'budget.delete' THEN
      IF NOT eb_private.fn_json_object_shape(request, CASE WHEN request ? 'review'
        THEN ARRAY['command','requestId','budgetId','expectedVersion','review']
        ELSE ARRAY['command','requestId','budgetId','expectedVersion'] END) THEN
        RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
      IF request ? 'review' THEN
        IF eb_private.fn_json_object_shape(request->'review',ARRAY['scopeRevision','resourceToken']) IS NOT TRUE
          OR eb_private.fn_json_integer_valid(request->'review'->'scopeRevision',0,9007199254740991) IS NOT TRUE
          OR jsonb_typeof(request->'review'->'resourceToken') IS DISTINCT FROM 'string'
          OR request->'review'->>'resourceToken' !~ '^[a-f0-9]{64}$' THEN
          RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
        normalized:=jsonb_set(normalized,'{review,scopeRevision}',to_jsonb((request->'review'->>'scopeRevision')::numeric::bigint));
      END IF;
      payload := '{}'::jsonb;
    ELSE RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023';
  END CASE;
  IF command_name NOT IN ('budget.create','budget.sample') THEN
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
  IF command_name IN ('budget.create','budget.sample') THEN RETURN jsonb_set(normalized, '{input}', payload); END IF;
  IF command_name = 'budget.update' THEN RETURN jsonb_set(normalized, '{patch}', payload); END IF;
  RETURN normalized;
END $function$;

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
      IF normalized ? 'review' THEN
        PERFORM eb_private.fn_dispose_budget_contents(target,normalized->'review',mutation_request_id);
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
      END IF;
      SELECT COALESCE(array_agg(user_id ORDER BY user_id), '{}'::uuid[]) INTO selected_users
        FROM public.user_settings WHERE last_selected_budget_id = target;
      IF EXISTS (SELECT 1 FROM public.user_settings WHERE user_id = ANY(selected_users) AND version = 9007199254740991) THEN
        RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE = '22003'; END IF;
      UPDATE public.user_settings SET last_selected_budget_id = NULL, version = version + 1, updated_at = written_at
        WHERE user_id = ANY(selected_users);
      DELETE FROM public.budgets WHERE id = target;
      IF normalized ? 'review' THEN
        UPDATE public.file_objects f SET state='deleting' WHERE f.budget_id=target AND f.kind='image'
          AND f.state<>'deleting' AND NOT eb_private.fn_file_referenced(f.id);
      END IF;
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

CREATE OR REPLACE FUNCTION public.fn_image_cleanup_claim() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE image public.file_objects%ROWTYPE; work public.pending_object_deletions%ROWTYPE; claimed jsonb := '[]'; claim uuid;
BEGIN
  PERFORM eb_private.fn_lock_identity();
  -- Retiring an expired intent also makes any delayed upload unreadable. Hosted
  -- reconciliation catches metadata arriving after an earlier delete completed.
  FOR image IN SELECT f.* FROM public.file_objects f JOIN public.upload_staging s ON s.object_id=f.id
    WHERE f.kind='image' AND f.state='pending' AND s.expires_at<=clock_timestamp()
    ORDER BY s.expires_at,f.id LIMIT 20 FOR UPDATE OF f LOOP
    UPDATE public.file_objects SET state='deleting' WHERE id=image.id;
    INSERT INTO public.pending_object_deletions(object_id) VALUES (image.id) ON CONFLICT (object_id) DO NOTHING;
  END LOOP;
  DELETE FROM public.object_pins WHERE id IN (SELECT id FROM public.object_pins
    WHERE expires_at<=clock_timestamp() ORDER BY expires_at,id LIMIT 1000);
  -- Disposal leaves a durable intent for images still protected by backup/download pins.
  -- Reconsider only explicitly queued images after their live parent is gone.
  FOR image IN SELECT f.* FROM public.file_objects f JOIN public.pending_object_deletions d ON d.object_id=f.id
    WHERE f.kind='image' AND f.state<>'deleting' AND f.budget_id IS NOT NULL
      AND NOT EXISTS(SELECT 1 FROM public.budgets b WHERE b.id=f.budget_id)
      AND NOT eb_private.fn_file_referenced(f.id)
    ORDER BY d.next_attempt_at,f.id LIMIT 20 FOR UPDATE OF f LOOP
    UPDATE public.file_objects SET state='deleting' WHERE id=image.id;
  END LOOP;
  FOR work IN SELECT d.* FROM public.pending_object_deletions d JOIN public.file_objects f ON f.id=d.object_id
    WHERE f.kind='image' AND f.state='deleting' AND d.attempts<8 AND d.next_attempt_at<=clock_timestamp()
      AND (d.lease_expires_at IS NULL OR d.lease_expires_at<=clock_timestamp())
    ORDER BY d.next_attempt_at,d.object_id LIMIT 20 FOR UPDATE OF d LOOP
    claim := public.fn_uuid_v7();
    UPDATE public.pending_object_deletions SET claim_id=claim,lease_expires_at=clock_timestamp()+interval '5 minutes',attempts=attempts+1 WHERE object_id=work.object_id;
    claimed := claimed || jsonb_build_array(jsonb_build_object('objectId',work.object_id,'claimId',claim));
  END LOOP;
  RETURN claimed;
END $function$;

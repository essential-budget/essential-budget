-- Retained snapshots are complete values, independent of mutable live labels.
CREATE FUNCTION eb_private.fn_json_object_shape(input jsonb, keys text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $function$
  SELECT CASE WHEN jsonb_typeof(input) = 'object' AND keys IS NOT NULL
    THEN input ?& keys AND input - keys = '{}'::jsonb ELSE false END
$function$;

CREATE FUNCTION eb_private.fn_json_uuid_valid(input jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $function$
  SELECT COALESCE(jsonb_typeof(input) = 'string' AND (input #>> '{}') ~
    '^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$', false)
$function$;

CREATE FUNCTION eb_private.fn_json_date_valid(input jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog
AS $function$
DECLARE value text;
BEGIN
  IF jsonb_typeof(input) IS DISTINCT FROM 'string' THEN RETURN false; END IF;
  value := input #>> '{}';
  IF value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR left(value, 4) = '0000' THEN RETURN false; END IF;
  PERFORM value::date;
  RETURN true;
EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN RETURN false;
END $function$;

CREATE FUNCTION eb_private.fn_json_integer_valid(input jsonb, minimum bigint, maximum bigint) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $function$
  SELECT CASE WHEN jsonb_typeof(input) = 'number' AND minimum IS NOT NULL AND maximum IS NOT NULL
    THEN (input #>> '{}')::numeric BETWEEN minimum AND maximum
      AND trunc((input #>> '{}')::numeric) = (input #>> '{}')::numeric ELSE false END
$function$;

CREATE FUNCTION eb_private.fn_history_snapshot_valid(input jsonb, kind text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog
AS $function$
DECLARE keys text[]; days jsonb; day jsonb; previous_day integer := 0; day_limit integer; value integer;
BEGIN
  IF jsonb_typeof(input) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
  CASE kind
    WHEN 'label' THEN keys := ARRAY['id', 'name', 'iconName'];
    WHEN 'account' THEN keys := ARRAY['id', 'name', 'iconName', 'type'];
    WHEN 'category' THEN keys := ARRAY['id', 'name', 'iconName', 'type', 'parent', 'paletteIndex'];
    WHEN 'schedule' THEN keys := ARRAY['id', 'flowId', 'amount', 'timing'];
    WHEN 'timing' THEN
      CASE input->>'kind'
        WHEN 'one-time' THEN keys := ARRAY['kind', 'startingPosition', 'endDate', 'oneTimeDate'];
        WHEN 'weekly' THEN keys := ARRAY['kind', 'startingPosition', 'endDate', 'startDate', 'intervalEvery', 'weekdays'];
        WHEN 'monthly' THEN keys := ARRAY['kind', 'startingPosition', 'endDate', 'startDate', 'intervalEvery', 'monthDays'];
        ELSE RETURN false;
      END CASE;
    ELSE RETURN false;
  END CASE;
  IF NOT eb_private.fn_json_object_shape(input, keys) THEN RETURN false; END IF;
  IF kind <> 'timing' AND NOT eb_private.fn_json_uuid_valid(input->'id') THEN RETURN false; END IF;
  IF kind IN ('label', 'account', 'category') THEN
    IF jsonb_typeof(input->'name') IS DISTINCT FROM 'string' OR length(input->>'name') = 0
      OR jsonb_typeof(input->'iconName') NOT IN ('string', 'null') THEN RETURN false; END IF;
    IF kind = 'label' THEN RETURN true; END IF;
    IF kind = 'account' THEN RETURN COALESCE(input->>'type' IN ('checking', 'savings'), false); END IF;
    RETURN COALESCE(input->>'type' IN ('income', 'expense', 'transfer')
      AND (input->'parent' = 'null'::jsonb OR
        (eb_private.fn_history_snapshot_valid(input->'parent', 'label') AND input->'parent'->>'id' <> input->>'id'))
      AND (input->'paletteIndex' = 'null'::jsonb OR eb_private.fn_json_integer_valid(input->'paletteIndex', 0, 9007199254740991)), false);
  END IF;
  IF kind = 'schedule' THEN
    RETURN eb_private.fn_json_uuid_valid(input->'flowId')
      AND eb_private.fn_json_integer_valid(input->'amount', 0, 9007199254740991)
      AND eb_private.fn_history_snapshot_valid(input->'timing', 'timing');
  END IF;
  IF NOT eb_private.fn_json_integer_valid(input->'startingPosition', 1, 9007199254740991)
    OR NOT (input->'endDate' = 'null'::jsonb OR eb_private.fn_json_date_valid(input->'endDate')) THEN RETURN false; END IF;
  IF input->>'kind' = 'one-time' THEN
    RETURN eb_private.fn_json_date_valid(input->'oneTimeDate')
      AND (input->'endDate' = 'null'::jsonb OR input->>'endDate' >= input->>'oneTimeDate');
  END IF;
  IF NOT eb_private.fn_json_date_valid(input->'startDate')
    OR (input->'endDate' <> 'null'::jsonb AND input->>'endDate' < input->>'startDate')
    OR NOT eb_private.fn_json_integer_valid(input->'intervalEvery', 1, 10000) THEN RETURN false; END IF;
  IF input->>'kind' = 'weekly' THEN days := input->'weekdays'; day_limit := 7;
    ELSE days := input->'monthDays'; day_limit := 32; END IF;
  IF jsonb_typeof(days) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(days) NOT BETWEEN 1 AND day_limit THEN RETURN false; END IF;
  FOR day IN SELECT jsonb_array_elements(days) LOOP
    IF NOT eb_private.fn_json_integer_valid(day, 1, day_limit) THEN RETURN false; END IF;
    value := (day #>> '{}')::numeric::integer;
    IF value <= previous_day THEN RETURN false; END IF;
    previous_day := value;
  END LOOP;
  RETURN true;
END $function$;

ALTER TABLE public.history
  DROP CONSTRAINT ck_history_account_snapshot,
  DROP CONSTRAINT ck_history_category_snapshot,
  DROP CONSTRAINT ck_history_transfer_snapshot,
  DROP CONSTRAINT ck_history_schedule_snapshot,
  ADD CONSTRAINT ck_history_account_snapshot CHECK (eb_private.fn_history_snapshot_valid(account_snapshot, 'account')),
  ADD CONSTRAINT ck_history_category_snapshot CHECK (eb_private.fn_history_snapshot_valid(category_snapshot, 'category')),
  ADD CONSTRAINT ck_history_transfer_snapshot CHECK (transfer_snapshot IS NULL OR eb_private.fn_history_snapshot_valid(transfer_snapshot, 'account')),
  ADD CONSTRAINT ck_history_schedule_snapshot CHECK (eb_private.fn_history_snapshot_valid(schedule_snapshot, 'schedule')),
  ADD CONSTRAINT ck_history_name CHECK (length(name) > 0),
  ADD CONSTRAINT ck_history_snapshot_references CHECK (
    (account_id IS NULL OR account_id::text = account_snapshot->>'id') AND
    (category_id IS NULL OR category_id::text = category_snapshot->>'id') AND
    (flow_id IS NULL OR flow_id::text = schedule_snapshot->>'flowId') AND
    schedule_id::text = schedule_snapshot->>'id' AND
    (transfer_to_account_id IS NULL OR (transfer_snapshot IS NOT NULL AND transfer_to_account_id::text = transfer_snapshot->>'id')) AND
    (category_snapshot->>'type' = 'transfer') = (transfer_snapshot IS NOT NULL) AND
    (transfer_snapshot IS NULL OR transfer_snapshot->>'id' <> account_snapshot->>'id')),
  ADD CONSTRAINT ck_history_instants CHECK (
    created_at BETWEEN '0001-01-01T00:00:00.000Z'::timestamptz AND '9999-12-31T23:59:59.999Z'::timestamptz AND
    updated_at BETWEEN '0001-01-01T00:00:00.000Z'::timestamptz AND '9999-12-31T23:59:59.999Z'::timestamptz AND
    created_at = date_trunc('milliseconds', created_at) AND updated_at = date_trunc('milliseconds', updated_at));

-- This mapper is private. Its caller must authorize the budget in the same
-- transaction before using it; no client receives direct execution rights.
CREATE FUNCTION eb_private.fn_history_json(target_budget_id uuid, target_history_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $function$
  SELECT jsonb_build_object(
    'id', h.id, 'budgetId', h.budget_id, 'flowId', h.flow_id, 'scheduleId', h.schedule_id,
    'position', h.position, 'status', h.status, 'dueDate', to_char(h.due_date, 'YYYY-MM-DD'),
    'payOnDate', to_char(h.pay_on_date, 'YYYY-MM-DD'), 'paidDate', to_char(h.paid_date, 'YYYY-MM-DD'),
    'name', h.name, 'description', h.description, 'amount', h.amount, 'budgetedAmount', h.budgeted_amount,
    'accountId', h.account_id, 'categoryId', h.category_id, 'transferToAccountId', h.transfer_to_account_id,
    'accountSnapshot', h.account_snapshot, 'categorySnapshot', h.category_snapshot,
    'transferSnapshot', h.transfer_snapshot, 'scheduleSnapshot', h.schedule_snapshot,
    'changeId', h.change_id, 'trackActuals', h.track_actuals,
    'transactionIds', COALESCE((SELECT jsonb_agg(t.id ORDER BY t.id) FROM public.transactions t
      WHERE t.budget_id = h.budget_id AND t.history_id = h.id), '[]'::jsonb),
    'createdAt', to_char(h.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updatedAt', to_char(h.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'version', h.version)
  FROM public.history h WHERE h.budget_id = target_budget_id AND h.id = target_history_id
$function$;

REVOKE ALL ON FUNCTION eb_private.fn_json_object_shape(jsonb, text[]), eb_private.fn_json_uuid_valid(jsonb),
  eb_private.fn_json_date_valid(jsonb), eb_private.fn_json_integer_valid(jsonb, bigint, bigint),
  eb_private.fn_history_snapshot_valid(jsonb, text), eb_private.fn_history_json(uuid, uuid) FROM PUBLIC;
DO $private_privileges$
DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role', 'eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_json_object_shape(jsonb, text[]), eb_private.fn_json_uuid_valid(jsonb), eb_private.fn_json_date_valid(jsonb), eb_private.fn_json_integer_valid(jsonb, bigint, bigint), eb_private.fn_history_snapshot_valid(jsonb, text), eb_private.fn_history_json(uuid, uuid) FROM %I', role_name);
  END LOOP;
END $private_privileges$;

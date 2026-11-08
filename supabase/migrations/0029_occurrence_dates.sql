-- Date-only formatting must not select the timestamptz overload: some zones
-- skip whole calendar dates, which must remain representable in financial data.
CREATE FUNCTION eb_private.fn_date_only_text(input date) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog
AS $function$ SELECT to_char(input::timestamp without time zone,'YYYY-MM-DD') $function$;

-- Canonical timing is shared by schedule definitions and authoritative occurrence
-- lookup. Historical snapshots retain their stricter already-canonical validator.
CREATE FUNCTION eb_private.fn_schedule_timing_input(input jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog
AS $function$
DECLARE timing jsonb := input; key text; days jsonb; day jsonb;
BEGIN
  IF jsonb_typeof(timing) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  FOREACH key IN ARRAY ARRAY['weekdays','monthDays'] LOOP
    IF timing ? key THEN
      days := timing->key;
      IF jsonb_typeof(days) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
      FOR day IN SELECT jsonb_array_elements(days) LOOP
        IF NOT eb_private.fn_json_integer_valid(day,1,32) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
      END LOOP;
      SELECT COALESCE(jsonb_agg(value::text::numeric::integer ORDER BY value::text::numeric),'[]'::jsonb) INTO days FROM jsonb_array_elements(days);
      timing := jsonb_set(timing,ARRAY[key],days);
    END IF;
  END LOOP;
  IF NOT eb_private.fn_history_snapshot_valid(timing,'timing') THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  FOREACH key IN ARRAY ARRAY['startingPosition','intervalEvery'] LOOP
    IF timing ? key THEN timing := jsonb_set(timing,ARRAY[key],to_jsonb((timing->>key)::numeric::bigint)); END IF;
  END LOOP;
  RETURN timing;
END $function$;

CREATE OR REPLACE FUNCTION eb_private.fn_flow_schedule_input(input jsonb, allow_identity boolean) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog
AS $function$
DECLARE normalized jsonb := input; amount bigint;
BEGIN
  IF jsonb_typeof(input) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  IF allow_identity IS NULL OR NOT eb_private.fn_json_object_shape(input - 'id', ARRAY['amount','timing']) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  IF input ? 'id' AND (NOT allow_identity OR NOT eb_private.fn_json_uuid_valid(input->'id')) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  amount := eb_private.fn_json_minor_units(input->'amount');
  IF amount < 0 THEN RAISE EXCEPTION 'EB_INVALID_MONEY' USING ERRCODE = '22023'; END IF;
  normalized := jsonb_set(normalized,'{amount}',to_jsonb(amount));
  RETURN jsonb_set(normalized,'{timing}',eb_private.fn_schedule_timing_input(input->'timing'));
END $function$;

-- Resolve one stable position without enumerating every intervening occurrence.
-- Selected days that clamp to the same date keep their distinct positions.
CREATE FUNCTION eb_private.fn_schedule_occurrence_date(input jsonb, occurrence_position jsonb) RETURNS date
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog
AS $function$
DECLARE timing jsonb; offset_position bigint; start_date date; end_date date; anchor date; due_date date;
  days integer[]; selected_day integer; first_dates date[] := '{}'; first_count integer;
  period_steps numeric; selection_index integer; cadence integer; maximum_steps integer;
BEGIN
  timing := eb_private.fn_schedule_timing_input(input);
  IF NOT eb_private.fn_json_integer_valid(occurrence_position,1,9007199254740991) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  offset_position := (occurrence_position #>> '{}')::numeric::bigint - (timing->>'startingPosition')::bigint;
  IF offset_position < 0 THEN RAISE EXCEPTION 'EB_OCCURRENCE_NOT_FOUND' USING ERRCODE = '22023'; END IF;
  end_date := (timing->>'endDate')::date;
  IF timing->>'kind'='one-time' THEN
    IF offset_position <> 0 THEN RAISE EXCEPTION 'EB_OCCURRENCE_NOT_FOUND' USING ERRCODE = '22023'; END IF;
    RETURN (timing->>'oneTimeDate')::date;
  END IF;
  start_date := (timing->>'startDate')::date; cadence := (timing->>'intervalEvery')::integer;
  IF timing->>'kind'='weekly' THEN
    anchor := start_date - extract(dow FROM start_date)::integer;
    SELECT array_agg(value::text::integer ORDER BY value::text::integer) INTO days FROM jsonb_array_elements(timing->'weekdays');
    FOREACH selected_day IN ARRAY days LOOP
      due_date := anchor + selected_day - 1;
      IF due_date >= start_date THEN first_dates := array_append(first_dates,due_date); END IF;
    END LOOP;
  ELSE
    anchor := start_date - (extract(day FROM start_date)::integer - 1);
    SELECT array_agg(value::text::integer ORDER BY value::text::integer) INTO days FROM jsonb_array_elements(timing->'monthDays');
    FOREACH selected_day IN ARRAY days LOOP
      due_date := LEAST(anchor + selected_day - 1,(anchor + interval '1 month')::date - 1);
      IF due_date >= start_date THEN first_dates := array_append(first_dates,due_date); END IF;
    END LOOP;
  END IF;
  first_count := cardinality(first_dates);
  IF offset_position < first_count THEN due_date := first_dates[offset_position::integer+1];
  ELSE
    offset_position := offset_position - first_count;
    -- An empty initial period advances once to the first active period before
    -- applying the cadence. This preserves the established interval anchor.
    period_steps := CASE WHEN first_count=0 THEN 1 ELSE cadence END + (offset_position / cardinality(days))::numeric * cadence;
    selection_index := (offset_position % cardinality(days))::integer + 1;
    IF timing->>'kind'='weekly' THEN
      maximum_steps := (DATE '9999-12-31' - anchor) / 7;
      IF period_steps > maximum_steps THEN RAISE EXCEPTION 'EB_OCCURRENCE_NOT_FOUND' USING ERRCODE = '22023'; END IF;
      due_date := anchor + period_steps::integer * 7 + days[selection_index] - 1;
    ELSE
      maximum_steps := (9999-extract(year FROM anchor)::integer)*12 + 12-extract(month FROM anchor)::integer;
      IF period_steps > maximum_steps THEN RAISE EXCEPTION 'EB_OCCURRENCE_NOT_FOUND' USING ERRCODE = '22023'; END IF;
      anchor := (anchor + make_interval(months => period_steps::integer))::date;
      due_date := LEAST(anchor + days[selection_index] - 1,(anchor + interval '1 month')::date - 1);
    END IF;
  END IF;
  IF due_date > DATE '9999-12-31' OR (end_date IS NOT NULL AND due_date > end_date) THEN
    RAISE EXCEPTION 'EB_OCCURRENCE_NOT_FOUND' USING ERRCODE = '22023'; END IF;
  RETURN due_date;
END $function$;

CREATE OR REPLACE FUNCTION eb_private.fn_history_json(target_budget_id uuid, target_history_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $function$
  SELECT jsonb_build_object(
    'id', h.id, 'budgetId', h.budget_id, 'flowId', h.flow_id, 'scheduleId', h.schedule_id,
    'position', h.position, 'status', h.status, 'dueDate', eb_private.fn_date_only_text(h.due_date),
    'payOnDate', eb_private.fn_date_only_text(h.pay_on_date), 'paidDate', eb_private.fn_date_only_text(h.paid_date),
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

CREATE OR REPLACE FUNCTION eb_private.fn_schedule_definition(target_budget_id uuid, target_schedule_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $function$
  SELECT jsonb_build_object('id',s.id,'amount',s.amount,'timing',
    jsonb_build_object('kind',s.kind,'startingPosition',s.starting_position,'endDate',eb_private.fn_date_only_text(s.end_date)) ||
    CASE s.kind WHEN 'one-time' THEN jsonb_build_object('oneTimeDate',eb_private.fn_date_only_text(s.one_time_date))
      WHEN 'weekly' THEN jsonb_build_object('startDate',eb_private.fn_date_only_text(s.start_date),'intervalEvery',s.interval_every,'weekdays',s.weekdays)
      ELSE jsonb_build_object('startDate',eb_private.fn_date_only_text(s.start_date),'intervalEvery',s.interval_every,'monthDays',s.month_days) END)
  FROM public.schedules s WHERE s.budget_id=target_budget_id AND s.id=target_schedule_id
$function$;

CREATE OR REPLACE FUNCTION eb_private.fn_flow_json(target_budget_id uuid, target_flow_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $function$
  SELECT jsonb_build_object('id',f.id,'budgetId',f.budget_id,'name',f.name,'description',f.description,
    'accountId',f.account_id,'categoryId',f.category_id,'transferToAccountId',f.transfer_to_account_id,
    'autoPay',f.auto_pay,'showProgress',f.show_progress,'spansPeriod',f.spans_period,'bankDescription',f.bank_description,
    'sortOrder',trim_scale(f.sort_order)::text,
    'createdAt',to_char(f.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updatedAt',to_char(f.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'version',f.version,
    'schedules',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',s.id,'budgetId',s.budget_id,'flowId',s.flow_id,
      'amount',s.amount,'kind',s.kind,'intervalEvery',s.interval_every,'oneTimeDate',eb_private.fn_date_only_text(s.one_time_date),
      'startDate',eb_private.fn_date_only_text(s.start_date),'endDate',eb_private.fn_date_only_text(s.end_date),
      'startingPosition',s.starting_position,'weekdays',s.weekdays,'monthDays',s.month_days,
      'resolvedPositions',COALESCE((SELECT jsonb_agg(p.position ORDER BY p.position) FROM public.schedule_positions p WHERE p.budget_id=s.budget_id AND p.schedule_id=s.id AND p.state='resolved'),'[]'::jsonb),
      'deletedPositions',COALESCE((SELECT jsonb_agg(p.position ORDER BY p.position) FROM public.schedule_positions p WHERE p.budget_id=s.budget_id AND p.schedule_id=s.id AND p.state='deleted'),'[]'::jsonb),
      'createdAt',to_char(s.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'updatedAt',to_char(s.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'version',s.version) ORDER BY s.id)
      FROM public.schedules s WHERE s.budget_id=f.budget_id AND s.flow_id=f.id),'[]'::jsonb))
  FROM public.flows f WHERE f.budget_id=target_budget_id AND f.id=target_flow_id
$function$;

REVOKE ALL ON FUNCTION eb_private.fn_date_only_text(date),eb_private.fn_schedule_timing_input(jsonb),eb_private.fn_schedule_occurrence_date(jsonb,jsonb) FROM PUBLIC;
DO $privileges$
DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_date_only_text(date),eb_private.fn_schedule_timing_input(jsonb),eb_private.fn_schedule_occurrence_date(jsonb,jsonb) FROM %I',role_name);
  END LOOP;
END $privileges$;

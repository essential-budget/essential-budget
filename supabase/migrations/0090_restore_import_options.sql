-- Retained parser decisions are explicit metadata, never restore authority.
CREATE FUNCTION eb_private.fn_bank_import_options_valid(value jsonb,kind text,source_format text) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $function$
DECLARE columns_value jsonb;amount_value jsonb;dates_value jsonb;numbers_value jsonb;financial bigint[];field text;
BEGIN
  IF kind IS NULL OR kind NOT IN ('manual','file','simplefin')
    OR (kind='file' AND (source_format IS NULL OR source_format NOT IN ('csv','ofx','qfx')))
    OR (kind<>'file' AND source_format IS NOT NULL) THEN RETURN false;END IF;
  IF value='{}'::jsonb THEN RETURN true;END IF;
  IF kind<>'file' THEN RETURN false;END IF;
  IF source_format IN ('ofx','qfx') THEN
    IF NOT eb_private.fn_json_object_shape(value,ARRAY['version','format','encoding','timeZone']) THEN RETURN false;END IF;
  ELSIF NOT eb_private.fn_json_object_shape(value,ARRAY['version','format','encoding','sourceLocale','delimiter','skipRows','header','columns','dates','numbers']) THEN
    RETURN false;END IF;
  IF value->'format' IS DISTINCT FROM to_jsonb(source_format) OR NOT eb_private.fn_json_integer_valid(value->'version',1,1)
    OR NOT COALESCE(value->>'encoding'=ANY(ARRAY['utf-8','utf-16le','utf-16be','windows-1252']),false) THEN RETURN false;END IF;
  IF source_format IN ('ofx','qfx') THEN
    IF jsonb_typeof(value->'timeZone') IS DISTINCT FROM 'string'
      OR value->>'timeZone' !~ '^(UTC|[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+)+)$' THEN RETURN false;END IF;
    PERFORM timezone(value->>'timeZone',TIMESTAMPTZ '2000-01-01 12:00:00+00');
    RETURN true;
  END IF;
  IF jsonb_typeof(value->'sourceLocale') IS DISTINCT FROM 'string'
    OR value->>'sourceLocale' !~ '^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$'
    OR NOT COALESCE(value->>'delimiter'=ANY(ARRAY[',',E'\t',';','|']),false)
    OR NOT eb_private.fn_json_integer_valid(value->'skipRows',0,9007199254740991)
    OR jsonb_typeof(value->'header') IS DISTINCT FROM 'boolean' THEN RETURN false;END IF;
  columns_value:=value->'columns';amount_value:=columns_value->'amount';dates_value:=value->'dates';numbers_value:=value->'numbers';
  IF NOT eb_private.fn_json_object_shape(columns_value,ARRAY['postedDate','description','amount','balance','reference','sourceId'])
    OR NOT eb_private.fn_json_integer_valid(columns_value->'postedDate',0,9007199254740991)
    OR NOT eb_private.fn_json_integer_valid(columns_value->'description',0,9007199254740991) THEN RETURN false;END IF;
  financial:=ARRAY[(columns_value->>'postedDate')::numeric::bigint,(columns_value->>'description')::numeric::bigint];
  IF amount_value->>'kind'='signed' THEN
    IF NOT eb_private.fn_json_object_shape(amount_value,ARRAY['kind','column','positive'])
      OR NOT eb_private.fn_json_integer_valid(amount_value->'column',0,9007199254740991)
      OR NOT COALESCE(amount_value->>'positive'=ANY(ARRAY['credit','debit']),false) THEN RETURN false;END IF;
    financial:=financial||(amount_value->>'column')::numeric::bigint;
  ELSIF amount_value->>'kind'='split' THEN
    IF NOT eb_private.fn_json_object_shape(amount_value,ARRAY['kind','debit','credit'])
      OR NOT eb_private.fn_json_integer_valid(amount_value->'debit',0,9007199254740991)
      OR NOT eb_private.fn_json_integer_valid(amount_value->'credit',0,9007199254740991) THEN RETURN false;END IF;
    financial:=financial||ARRAY[(amount_value->>'debit')::numeric::bigint,(amount_value->>'credit')::numeric::bigint];
  ELSE RETURN false;END IF;
  IF (SELECT count(DISTINCT n) FROM unnest(financial) n)<>cardinality(financial) THEN RETURN false;END IF;
  FOREACH field IN ARRAY ARRAY['balance','reference','sourceId'] LOOP
    IF columns_value->field='null'::jsonb THEN CONTINUE;END IF;
    IF NOT eb_private.fn_json_integer_valid(columns_value->field,0,9007199254740991) THEN RETURN false;END IF;
    IF field='balance' AND (columns_value->>field)::numeric::bigint=ANY(financial) THEN RETURN false;END IF;
  END LOOP;
  IF dates_value->>'kind'='iso' THEN
    IF NOT eb_private.fn_json_object_shape(dates_value,ARRAY['kind']) THEN RETURN false;END IF;
  ELSIF dates_value->>'kind' IN ('numeric','textual') THEN
    IF dates_value->>'kind'='numeric' THEN
      IF NOT eb_private.fn_json_object_shape(dates_value,ARRAY['kind','order','twoDigitYearStart'])
        OR NOT COALESCE(dates_value->>'order'=ANY(ARRAY['DMY','MDY']),false) THEN RETURN false;END IF;
    ELSE
      IF NOT eb_private.fn_json_object_shape(dates_value,ARRAY['kind','language','order','twoDigitYearStart'])
        OR NOT COALESCE(dates_value->>'order'=ANY(ARRAY['DMY','MDY','YMD']),false)
        OR NOT COALESCE(dates_value->>'language'=ANY(ARRAY['en','es']),false) THEN RETURN false;END IF;
    END IF;
    IF dates_value->'twoDigitYearStart'<>'null'::jsonb
      AND NOT eb_private.fn_json_integer_valid(dates_value->'twoDigitYearStart',1,9900) THEN RETURN false;END IF;
  ELSE RETURN false;END IF;
  IF NOT eb_private.fn_json_object_shape(numbers_value,ARRAY['decimalSeparator','groupSeparator','parenthesesNegative','trailingMinusNegative','currencyNotation'])
    OR NOT COALESCE(numbers_value->>'decimalSeparator'=ANY(ARRAY['.',',']),false)
    OR NOT (numbers_value->'groupSeparator'='null'::jsonb OR COALESCE(numbers_value->>'groupSeparator'=ANY(ARRAY['.',',',' ',U&'\00a0',U&'\202f']),false))
    OR numbers_value->'groupSeparator'=numbers_value->'decimalSeparator'
    OR jsonb_typeof(numbers_value->'parenthesesNegative') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(numbers_value->'trailingMinusNegative') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(numbers_value->'currencyNotation') IS DISTINCT FROM 'boolean' THEN RETURN false;END IF;
  RETURN true;
EXCEPTION WHEN invalid_parameter_value THEN RETURN false;
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_bank_import_options_valid(jsonb,text,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION eb_private.fn_portable_restore_project_budget_row(target uuid,kind text,original_key jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE chosen uuid[]; selected_id uuid; actor uuid; source_budget uuid; destination_budget uuid;
  definition jsonb; source jsonb; result jsonb; field record; reference jsonb; candidate uuid;
  destination uuid; matches bigint; resolved boolean; alternative text; snapshot jsonb; component record;
BEGIN
  chosen:=eb_private.fn_portable_restore_selection(target);
  SELECT actor_id,(manifest->>'sourceId')::uuid INTO actor,source_budget FROM eb_private.portable_restore_sessions
    WHERE id=target AND manifest->>'scope'='budget';
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  definition:=eb_private.fn_portable_row_profile()->kind;
  IF definition IS NULL OR definition->>'scope' NOT IN ('budget','dual') OR original_key IS NULL THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  SELECT payload INTO source FROM eb_private.portable_restore_rows WHERE stage_id=target AND entity=kind AND source_key=original_key;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  SELECT destination_id INTO destination_budget FROM eb_private.portable_restore_rows
    WHERE stage_id=target AND entity='budget' AND source_key=jsonb_build_array(source_budget);
  IF destination_budget IS NULL THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  result:=source;
  FOR field IN SELECT key AS name,value#>>'{}' AS type FROM jsonb_each(definition->'columns') WHERE value#>>'{}' IN ('uuid','uuid?') LOOP
    IF source->>field.name IS NULL THEN CONTINUE; END IF;
    destination:=NULL;
    IF kind='attribution' AND field.name IN ('source_budget_id','source_actor_id') THEN CONTINUE;
    ELSIF field.name='id' AND definition->'key'='["id"]'::jsonb THEN
      destination:=(eb_private.fn_portable_restore_key(target,kind,original_key)->>0)::uuid;
    ELSIF definition->'ownership' ? field.name THEN destination:=actor;
    ELSIF definition->'attribution' ? field.name THEN
      alternative:=CASE WHEN field.name IN ('actor_id','subject_id') THEN left(field.name,-3) ELSE field.name END||'_attribution_id';
      IF NOT definition->'columns' ? alternative THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
      result:=jsonb_set(result,ARRAY[field.name],'null'::jsonb);
      result:=jsonb_set(result,ARRAY[alternative],to_jsonb(eb_private.fn_portable_restore_actor_key(target,(source->>field.name)::uuid)));
      CONTINUE;
    ELSIF field.name='budget_id' THEN
      IF source->>field.name<>source_budget::text THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
      destination:=destination_budget;
    ELSIF kind='occurrence-change' AND field.name='flow_id' THEN
      destination:=(eb_private.fn_portable_restore_key(target,'flow',jsonb_build_array(source->field.name))->>0)::uuid;
    ELSIF kind='receipt-posting-line' AND field.name='receipt_id' THEN
      destination:=(eb_private.fn_portable_restore_key(target,'receipt',jsonb_build_array(source->field.name))->>0)::uuid;
    ELSIF field.name='schedule_id' AND kind IN ('history','transaction','receipt','receipt-posting') THEN
      destination:=eb_private.fn_portable_restore_history_key(target,'schedule',(source->>field.name)::uuid);
    ELSE
      resolved:=false;
      FOR reference IN SELECT value FROM jsonb_array_elements(eb_private.fn_portable_reference_profile())
        WHERE value->>'source'=kind AND value->>'mode'='retained'
          AND EXISTS(SELECT 1 FROM jsonb_array_elements_text(value->'sourceColumns') WITH ORDINALITY c(name,position)
            WHERE c.name=field.name AND value->'targetColumns'->>(c.position::integer-1)='id') LOOP
        IF EXISTS(SELECT 1 FROM jsonb_array_elements_text(reference->'sourceColumns') c(name) WHERE source->>c.name IS NULL) THEN CONTINUE;END IF;
        SELECT count(*),(array_agg(r.destination_id))[1] INTO matches,candidate FROM eb_private.portable_restore_rows r
          WHERE r.stage_id=ANY(chosen) AND r.entity=reference->>'target'
            AND r.source_key=jsonb_build_array(source->field.name)
            AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(reference->'targetColumns') WITH ORDINALITY c(name,position)
              WHERE r.payload->>c.name IS DISTINCT FROM source->>(reference->'sourceColumns'->>(c.position::integer-1)));
        IF matches<>1 OR candidate IS NULL OR (resolved AND destination<>candidate) THEN
          RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE='23503'; END IF;
        destination:=candidate;resolved:=true;
      END LOOP;
      IF NOT resolved THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
    END IF;
    IF destination IS NULL THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
    result:=jsonb_set(result,ARRAY[field.name],to_jsonb(destination));
  END LOOP;
  IF kind='import-batch' AND NOT eb_private.fn_bank_import_options_valid((source->>'options')::jsonb,source->>'source_kind',source->>'source_format') THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  IF kind='shopping-item' AND source->>'closeout_snapshot' IS NOT NULL
    AND NOT eb_private.fn_shopping_closeout_snapshot_valid((source->>'closeout_snapshot')::jsonb) THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
  IF kind='history' THEN
    FOR component IN SELECT * FROM (VALUES
      ('account_snapshot','account'),('transfer_snapshot','account'),('category_snapshot','category'),('schedule_snapshot','schedule')) c(name,entity) LOOP
      IF source->>component.name IS NULL THEN CONTINUE;END IF;
      snapshot:=(source->>component.name)::jsonb;
      IF NOT eb_private.fn_history_snapshot_valid(snapshot,component.entity) THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
      snapshot:=jsonb_set(snapshot,'{id}',to_jsonb(eb_private.fn_portable_restore_history_key(target,component.entity,(snapshot->>'id')::uuid)));
      IF component.entity='category' AND snapshot->'parent'<>'null'::jsonb THEN
        snapshot:=jsonb_set(snapshot,'{parent,id}',to_jsonb(eb_private.fn_portable_restore_history_key(target,'category',(snapshot->'parent'->>'id')::uuid)));
      ELSIF component.entity='schedule' THEN
        snapshot:=jsonb_set(snapshot,'{flowId}',to_jsonb(eb_private.fn_portable_restore_history_key(target,'flow',(snapshot->>'flowId')::uuid)));
      END IF;
      IF NOT eb_private.fn_history_snapshot_valid(snapshot,component.entity) THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
      result:=jsonb_set(result,ARRAY[component.name],to_jsonb(snapshot::text));
    END LOOP;
  ELSIF kind='occurrence-change' THEN
    snapshot:=eb_private.fn_occurrence_overrides((source->>'patch')::jsonb);
    FOR component IN SELECT * FROM (VALUES ('accountId','account'),('categoryId','category'),('transferToAccountId','account')) c(name,entity) LOOP
      IF snapshot->>component.name IS NULL THEN CONTINUE;END IF;
      snapshot:=jsonb_set(snapshot,ARRAY[component.name],eb_private.fn_portable_restore_key(target,component.entity,jsonb_build_array(snapshot->component.name))->0);
    END LOOP;
    result:=jsonb_set(result,'{patch}',to_jsonb(snapshot::text));
  ELSIF kind='bank-connection' THEN
    result:=jsonb_set(result,'{state}',to_jsonb(CASE WHEN source->>'owner_user_id' IS NULL OR source->>'state'='disabled' THEN 'disabled'::text ELSE 'needs-auth'::text END));
  END IF;
  PERFORM eb_private.fn_portable_row_validate(kind,'budget',result::text);
  FOREACH selected_id IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(selected_id);END LOOP;
  RETURN result;
EXCEPTION WHEN data_exception OR check_violation THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_portable_restore_project_budget_row(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

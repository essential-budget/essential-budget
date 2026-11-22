-- Retain device-only date format in validated encrypted capture and explicit recovery adoption.
CREATE OR REPLACE FUNCTION eb_private.fn_display_preferences_valid(value jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $function$
DECLARE destination jsonb;
BEGIN
  IF value='{}'::jsonb THEN RETURN true;END IF;
  IF jsonb_typeof(value) IS DISTINCT FROM 'object' OR value-ARRAY['version','fontScale','budgetDestination','gridLayouts','dateFormat']<>'{}'::jsonb
    OR NOT eb_private.fn_json_integer_valid(value->'version',1,1) THEN RETURN false;END IF;
  IF value ? 'dateFormat' AND (jsonb_typeof(value->'dateFormat') IS DISTINCT FROM 'string'
    OR value->>'dateFormat' NOT IN ('short','medium','long')) THEN RETURN false;END IF;
  IF value ? 'gridLayouts' AND NOT eb_private.fn_grid_layouts_valid(value->'gridLayouts') THEN RETURN false;END IF;
  IF value ? 'fontScale' THEN
    IF jsonb_typeof(value->'fontScale') IS DISTINCT FROM 'number' THEN RETURN false;END IF;
    IF (value->>'fontScale')::numeric NOT BETWEEN 0.75 AND 2 THEN RETURN false;END IF;
  END IF;
  IF value ? 'budgetDestination' THEN
    destination:=value->'budgetDestination';
    IF destination->>'kind' IN ('planner','calendar') THEN
      IF NOT eb_private.fn_json_object_shape(destination,ARRAY['kind']) THEN RETURN false;END IF;
    ELSIF destination->>'kind'='report' THEN
      IF NOT eb_private.fn_json_object_shape(destination,ARRAY['kind','report'])
        OR NOT COALESCE(destination->>'report'=ANY(ARRAY['subscriptions','account-balance','category','unresolved-expenses','cashflow-bars','cashflow-sankey','insights','receipt-spending','receipt-prices','receipt-stores','receipt-recap']),false) THEN RETURN false;END IF;
    ELSE RETURN false;END IF;
  END IF;
  RETURN true;
END $function$;

CREATE OR REPLACE FUNCTION eb_private.fn_personal_export_device_settings(settings jsonb,device jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $function$
DECLARE display jsonb;
BEGIN
  IF jsonb_typeof(settings) IS DISTINCT FROM 'object' OR jsonb_typeof(settings->'display_preferences') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  display:=(settings->>'display_preferences')::jsonb;
  IF NOT eb_private.fn_display_preferences_valid(display) THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  IF device IS NULL THEN RETURN settings;END IF;
  IF jsonb_typeof(device) IS DISTINCT FROM 'object' OR device-ARRAY['language','formatLocale','theme','fontScale','gridLayouts','budgetDestination','chartPreferences','plannerPreferences','plannerHeaderType','maxEventsPerDay','dateFormat']<>'{}'::jsonb
    OR NOT(device ?& ARRAY['language','formatLocale','theme'])
    OR jsonb_typeof(device->'language') IS DISTINCT FROM 'string' OR device->>'language' NOT IN ('en','es')
    OR jsonb_typeof(device->'theme') IS DISTINCT FROM 'string' OR device->>'theme' NOT IN ('system','light','dark')
    OR jsonb_typeof(device->'formatLocale') IS DISTINCT FROM 'string'
    OR device->>'formatLocale' !~ '^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$' THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  display:=display-ARRAY['fontScale','gridLayouts'];
  IF device ? 'fontScale' THEN
    display:=display||jsonb_build_object('version',1,'fontScale',device->'fontScale');
    IF NOT eb_private.fn_display_preferences_valid(display) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  END IF;
  IF device ? 'gridLayouts' THEN
    display:=display||jsonb_build_object('version',1,'gridLayouts',device->'gridLayouts');
    IF NOT eb_private.fn_display_preferences_valid(display) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  END IF;
  -- Older captures preserve an omitted date-format choice without inventing a default.
  IF device ? 'dateFormat' THEN
    display:=display||jsonb_build_object('version',1,'dateFormat',device->'dateFormat');
    IF NOT eb_private.fn_display_preferences_valid(display) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  END IF;
  -- Older device captures omit this field and retain the archived destination.
  IF device ? 'budgetDestination' THEN
    display:=display||jsonb_build_object('version',1,'budgetDestination',device->'budgetDestination');
    IF NOT eb_private.fn_display_preferences_valid(display) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  END IF;
  -- Older captures omit these fields and preserve the stored choices.
  IF device ? 'chartPreferences' THEN
    IF NOT eb_private.fn_chart_preferences_valid(device->'chartPreferences') THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    settings:=settings||jsonb_build_object('chart_preferences',(device->'chartPreferences')::text);
  END IF;
  IF device ? 'plannerPreferences' THEN
    IF NOT eb_private.fn_planner_preferences_valid(device->'plannerPreferences') THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    settings:=settings||jsonb_build_object('planner_preferences',(device->'plannerPreferences')::text);
  END IF;
  IF device ? 'plannerHeaderType' THEN
    IF NOT eb_private.fn_json_integer_valid(device->'plannerHeaderType',0,5) THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    settings:=settings||jsonb_build_object('planner_header_type',device->'plannerHeaderType');
  END IF;
  IF device ? 'maxEventsPerDay' THEN
    IF device->'maxEventsPerDay'<>'null'::jsonb
      AND NOT eb_private.fn_json_integer_valid(device->'maxEventsPerDay',1,2147483647) THEN
      RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    settings:=settings||jsonb_build_object('max_events_per_day',device->'maxEventsPerDay');
  END IF;
  RETURN settings||jsonb_build_object('interface_language',device->'language','format_locale',device->'formatLocale',
    'appearance',CASE WHEN device->>'theme'='system' THEN 'device' ELSE device->>'theme' END,'display_preferences',display::text);
EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';
END $function$;

CREATE OR REPLACE FUNCTION eb_private.fn_portable_restore_device_preferences(target uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE chosen uuid[];selected_id uuid;personal uuid;personal_count bigint;source_value jsonb;display_value jsonb;planner_value jsonb;chart_value jsonb;result jsonb;
BEGIN
  chosen:=eb_private.fn_portable_restore_selection(target);
  FOREACH selected_id IN ARRAY chosen LOOP
    IF EXISTS(SELECT 1 FROM eb_private.portable_restore_rows WHERE stage_id=selected_id AND projected_payload IS NULL)
      OR (SELECT projection_offset FROM eb_private.portable_restore_sessions WHERE id=selected_id)
        IS DISTINCT FROM (SELECT count(*) FROM eb_private.portable_restore_rows WHERE stage_id=selected_id) THEN
      RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  END LOOP;
  SELECT count(*),(array_agg(id))[1] INTO personal_count,personal FROM eb_private.portable_restore_sessions
    WHERE id=ANY(chosen) AND manifest->>'scope'='personal-assets';
  IF personal_count>1 THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  IF personal IS NOT NULL THEN
    SELECT projected_payload INTO STRICT source_value FROM eb_private.portable_restore_rows
      WHERE stage_id=personal AND entity='user-settings';
    display_value:=(source_value->>'display_preferences')::jsonb;
    IF NOT eb_private.fn_display_preferences_valid(display_value) THEN
      RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    -- Projection already remaps source budget/account pairs and marks inert history.
    IF jsonb_typeof(source_value->'planner_preferences') IS DISTINCT FROM 'string'
      OR jsonb_typeof(source_value->'chart_preferences') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    planner_value:=(source_value->>'planner_preferences')::jsonb;
    chart_value:=(source_value->>'chart_preferences')::jsonb;
    IF NOT eb_private.fn_chart_preferences_valid(chart_value)
      OR NOT eb_private.fn_planner_preferences_valid(planner_value)
      OR NOT eb_private.fn_json_integer_valid(source_value->'planner_header_type',0,5)
      OR NOT source_value ? 'max_events_per_day'
      OR (source_value->'max_events_per_day'<>'null'::jsonb
        AND NOT eb_private.fn_json_integer_valid(source_value->'max_events_per_day',1,2147483647)) THEN
      RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    result:=jsonb_build_object('language',source_value->'interface_language','formatLocale',source_value->'format_locale',
      'theme',CASE WHEN source_value->>'appearance'='device' THEN 'system' ELSE source_value->>'appearance' END,
      'chartPreferences',chart_value,'plannerPreferences',planner_value,'plannerHeaderType',source_value->'planner_header_type',
      'maxEventsPerDay',source_value->'max_events_per_day');
    IF display_value ? 'gridLayouts' THEN result:=result||jsonb_build_object('gridLayouts',display_value->'gridLayouts');END IF;
    IF display_value ? 'fontScale' THEN result:=result||jsonb_build_object('fontScale',display_value->'fontScale');END IF;
    IF display_value ? 'dateFormat' THEN result:=result||jsonb_build_object('dateFormat',display_value->'dateFormat');END IF;
    IF display_value ? 'budgetDestination' THEN result:=result||jsonb_build_object('budgetDestination',display_value->'budgetDestination');END IF;
  END IF;
  FOREACH selected_id IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(selected_id);END LOOP;
  RETURN jsonb_build_object('stageId',target,'personalStageId',personal,'preferences',result);
EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_display_preferences_valid(jsonb),
  eb_private.fn_personal_export_device_settings(jsonb,jsonb),
  eb_private.fn_portable_restore_device_preferences(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Device grid layouts are inert presentation settings; no resource identifiers or authority.
CREATE FUNCTION eb_private.fn_grid_layouts_valid(value jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $function$
DECLARE layout jsonb;entry jsonb;seen text[]:=ARRAY[]::text[];
BEGIN
  IF jsonb_typeof(value) IS DISTINCT FROM 'object' OR value-ARRAY['budgets']<>'{}'::jsonb THEN RETURN false;END IF;
  IF NOT value ? 'budgets' THEN RETURN true;END IF;
  layout:=value->'budgets';
  IF NOT eb_private.fn_json_object_shape(layout,ARRAY['version','sizingMode','autoSizedOnce','columns'])
    OR NOT eb_private.fn_json_integer_valid(layout->'version',2,2)
    OR NOT COALESCE(layout->>'sizingMode' IN ('flex','autoSize'),false)
    OR jsonb_typeof(layout->'autoSizedOnce') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(layout->'columns') IS DISTINCT FROM 'array' THEN RETURN false;END IF;
  IF jsonb_array_length(layout->'columns')<>4 THEN RETURN false;END IF;
  FOR entry IN SELECT v FROM jsonb_array_elements(layout->'columns') v LOOP
    IF jsonb_typeof(entry) IS DISTINCT FROM 'object' OR entry-ARRAY['colId','hide','width']<>'{}'::jsonb
      OR NOT COALESCE(entry->>'colId' IN ('name','theme','iconSet','sharing'),false)
      OR jsonb_typeof(entry->'hide') IS DISTINCT FROM 'boolean'
      OR entry->>'colId'=ANY(seen) THEN RETURN false;END IF;
    IF entry ? 'width' AND (layout->>'sizingMode'='flex' OR NOT eb_private.fn_json_integer_valid(entry->'width',60,10000)) THEN RETURN false;END IF;
    seen:=array_append(seen,entry->>'colId');
  END LOOP;
  RETURN true;
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_grid_layouts_valid(jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION eb_private.fn_display_preferences_valid(value jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $function$
DECLARE destination jsonb;
BEGIN
  IF value='{}'::jsonb THEN RETURN true;END IF;
  IF jsonb_typeof(value) IS DISTINCT FROM 'object' OR value-ARRAY['version','fontScale','budgetDestination','gridLayouts']<>'{}'::jsonb
    OR NOT eb_private.fn_json_integer_valid(value->'version',1,1) THEN RETURN false;END IF;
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
  IF jsonb_typeof(device) IS DISTINCT FROM 'object' OR device-ARRAY['language','formatLocale','theme','fontScale','gridLayouts']<>'{}'::jsonb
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
  RETURN settings||jsonb_build_object('interface_language',device->'language','format_locale',device->'formatLocale',
    'appearance',CASE WHEN device->>'theme'='system' THEN 'device' ELSE device->>'theme' END,'display_preferences',display::text);
EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';
END $function$;

CREATE OR REPLACE FUNCTION eb_private.fn_portable_restore_device_preferences(target uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE chosen uuid[];selected_id uuid;personal uuid;personal_count bigint;source_value jsonb;display_value jsonb;result jsonb;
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
    result:=jsonb_build_object('language',source_value->'interface_language','formatLocale',source_value->'format_locale',
      'theme',CASE WHEN source_value->>'appearance'='device' THEN 'system' ELSE source_value->>'appearance' END);
    IF display_value ? 'gridLayouts' THEN result:=result||jsonb_build_object('gridLayouts',display_value->'gridLayouts');END IF;
    IF display_value ? 'fontScale' THEN result:=result||jsonb_build_object('fontScale',display_value->'fontScale');END IF;
  END IF;
  FOREACH selected_id IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(selected_id);END LOOP;
  RETURN jsonb_build_object('stageId',target,'personalStageId',personal,'preferences',result);
END $function$;

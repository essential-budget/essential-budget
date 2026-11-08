-- Closed personal export source; durable capture and browser delivery follow separately.
-- Every source field is explicitly serialized; credentials and operational state are absent.
CREATE FUNCTION eb_private.fn_personal_export_rows(target_user uuid)
RETURNS SETOF jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $function$
  SELECT jsonb_build_object('entity',q.entity,'recordKey',q.record_key,'payload',q.payload) FROM (
  SELECT 'file-object'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'owner_user_id',r.owner_user_id,'budget_id',r.budget_id,'kind',r.kind,'state',r.state,'mime_type',r.mime_type,'sha256',r.sha256,'byte_size',r.byte_size::text,'width',r.width,'height',r.height,'confirmed_at',to_char(r.confirmed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')))::text||E'\n' AS payload FROM public.file_objects r WHERE r.owner_user_id=target_user AND r.budget_id IS NULL AND r.kind='image' AND r.state='confirmed'
  UNION ALL
  SELECT 'icon-set-item'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'owner_user_id',r.owner_user_id,'icon_set_id',r.icon_set_id,'key',r.key,'name',r.name,'description',r.description,'object_id',r.object_id,'status',r.status,'error_code',r.error_code,'category',r.category,'tags',r.tags,'expanded_description',r.expanded_description,'corner_smoothing',r.corner_smoothing,'generated_at',to_char(r.generated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text))::text||E'\n' AS payload FROM public.icon_set_items r WHERE r.owner_user_id=target_user
  UNION ALL
  SELECT 'icon-set'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'owner_user_id',r.owner_user_id,'name',r.name,'description',r.description,'icon_style',r.icon_style,'line_thickness',r.line_thickness,'corner_smoothing',r.corner_smoothing,'use_defaults',r.use_defaults,'search_language',r.search_language,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text,'search_text',r.search_text))::text||E'\n' AS payload FROM public.icon_sets r WHERE r.owner_user_id=target_user
  UNION ALL
  SELECT 'notification-kind-preferences'::text AS entity,jsonb_build_array(r.user_id::text,r.kind::text) AS record_key,(jsonb_build_object('user_id',r.user_id,'kind',r.kind,'enabled',r.enabled))::text||E'\n' AS payload FROM public.notification_kind_preferences r WHERE r.user_id=target_user
  UNION ALL
  SELECT 'notification-preferences'::text AS entity,jsonb_build_array(r.user_id::text) AS record_key,(jsonb_build_object('user_id',r.user_id,'push_enabled',r.push_enabled,'delivery_hour',r.delivery_hour,'timezone',r.timezone,'digest_frequency',r.digest_frequency,'digest_weekday',r.digest_weekday,'include_past_due',r.include_past_due,'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text))::text||E'\n' AS payload FROM public.notification_preferences r WHERE r.user_id=target_user
  UNION ALL
  SELECT 'notification'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'recipient_id',r.recipient_id,'kind',r.kind,'budget_id',r.budget_id,'invitation_id',r.invitation_id,'parameters',r.parameters::text,'read_at',to_char(r.read_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'actioned_at',to_char(r.actioned_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'response',r.response,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text,'historical_budget_id',r.historical_budget_id,'historical_invitation_id',r.historical_invitation_id))::text||E'\n' AS payload FROM public.notifications r WHERE r.recipient_id=target_user
  UNION ALL
  SELECT 'product-name'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'owner_user_id',r.owner_user_id,'budget_id',r.budget_id,'gtin',r.gtin,'merchant_key',r.merchant_key,'abbreviation',r.abbreviation,'name',r.name,'provenance',r.provenance,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text))::text||E'\n' AS payload FROM public.product_names r WHERE r.owner_user_id=target_user AND r.budget_id IS NULL
  UNION ALL
  SELECT 'product-pairing'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'owner_user_id',r.owner_user_id,'budget_id',r.budget_id,'merchant_key',r.merchant_key,'abbreviation',r.abbreviation,'gtin',r.gtin,'provenance',r.provenance,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text))::text||E'\n' AS payload FROM public.product_pairings r WHERE r.owner_user_id=target_user AND r.budget_id IS NULL
  UNION ALL
  SELECT 'product-record'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'owner_user_id',r.owner_user_id,'budget_id',r.budget_id,'gtin',r.gtin,'gtin_provenance',r.gtin_provenance,'name',r.name,'name_provenance',r.name_provenance,'size_quantity',r.size_quantity::text,'size_unit',r.size_unit,'pack_count',r.pack_count::text,'size_provenance',r.size_provenance,'photo_id',r.photo_id,'photo_provenance',r.photo_provenance,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text))::text||E'\n' AS payload FROM public.product_records r WHERE r.owner_user_id=target_user AND r.budget_id IS NULL
  UNION ALL
  SELECT 'user-budget-sort'::text AS entity,jsonb_build_array(r.user_id::text,r.budget_id::text) AS record_key,(jsonb_build_object('user_id',r.user_id,'budget_id',r.budget_id,'sort_order',r.sort_order::text,'version',r.version::text))::text||E'\n' AS payload FROM public.user_budget_sort r WHERE r.user_id=target_user
  UNION ALL
  SELECT 'user-icon-override'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'owner_user_id',r.owner_user_id,'icon_set_id',r.icon_set_id,'base_icon_id',r.base_icon_id,'key',r.key,'name',r.name,'description',r.description,'object_id',r.object_id,'is_hidden',r.is_hidden,'is_addition',r.is_addition,'category',r.category,'tags',r.tags,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text))::text||E'\n' AS payload FROM public.user_icon_overrides r WHERE r.owner_user_id=target_user
  UNION ALL
  SELECT 'user-settings'::text AS entity,jsonb_build_array(r.user_id::text) AS record_key,(jsonb_build_object('user_id',r.user_id,'interface_language',r.interface_language,'format_locale',r.format_locale,'timezone',r.timezone,'appearance',r.appearance,'search_language',r.search_language,'last_selected_budget_id',r.last_selected_budget_id,'date_format',r.date_format,'single_tap_edit',r.single_tap_edit,'theme_id',r.theme_id,'icon_set_id',r.icon_set_id,'planner_preferences',r.planner_preferences::text,'chart_preferences',r.chart_preferences::text,'provider_preferences',r.provider_preferences::text,'planner_header_type',r.planner_header_type,'max_events_per_day',r.max_events_per_day,'ai_enabled',r.ai_enabled,'ai_reasoning_level',r.ai_reasoning_level,'welcome_complete',r.welcome_complete,'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text,'display_preferences',r.display_preferences::text))::text||E'\n' AS payload FROM public.user_settings r WHERE r.user_id=target_user
  UNION ALL
  SELECT 'user-theme'::text AS entity,jsonb_build_array(r.id::text) AS record_key,(jsonb_build_object('id',r.id,'owner_user_id',r.owner_user_id,'name',r.name,'description',r.description,'theme_data',r.theme_data::text,'prompts',r.prompts::text,'style_preset',r.style_preset,'is_ai_generated',r.is_ai_generated,'search_language',r.search_language,'created_at',to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updated_at',to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',r.version::text,'search_text',r.search_text))::text||E'\n' AS payload FROM public.user_themes r WHERE r.owner_user_id=target_user
  ) q
$function$;

-- Device choices are copied into archive settings, never written to live settings here.
CREATE FUNCTION eb_private.fn_personal_export_device_settings(settings jsonb,device jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $function$
DECLARE display jsonb;
BEGIN
  IF jsonb_typeof(settings) IS DISTINCT FROM 'object' OR jsonb_typeof(settings->'display_preferences') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  display:=(settings->>'display_preferences')::jsonb;
  IF NOT eb_private.fn_display_preferences_valid(display) THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  IF device IS NULL THEN RETURN settings;END IF;
  IF jsonb_typeof(device) IS DISTINCT FROM 'object' OR device-ARRAY['language','formatLocale','theme','fontScale']<>'{}'::jsonb
    OR NOT(device ?& ARRAY['language','formatLocale','theme'])
    OR jsonb_typeof(device->'language') IS DISTINCT FROM 'string' OR device->>'language' NOT IN ('en','es')
    OR jsonb_typeof(device->'theme') IS DISTINCT FROM 'string' OR device->>'theme' NOT IN ('system','light','dark')
    OR jsonb_typeof(device->'formatLocale') IS DISTINCT FROM 'string'
    OR device->>'formatLocale' !~ '^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$' THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  display:=display-'fontScale';
  IF device ? 'fontScale' THEN
    display:=display||jsonb_build_object('version',1,'fontScale',device->'fontScale');
    IF NOT eb_private.fn_display_preferences_valid(display) THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
  END IF;
  RETURN settings||jsonb_build_object('interface_language',device->'language','format_locale',device->'formatLocale',
    'appearance',CASE WHEN device->>'theme'='system' THEN 'device' ELSE device->>'theme' END,'display_preferences',display::text);
EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';
END $function$;

-- One invocation resolves the real current actor and one statement snapshot of all thirteen kinds.
-- This remains private until immutable capture, image holds and bounded reads are composed.
CREATE FUNCTION eb_private.fn_personal_export_source(device jsonb DEFAULT NULL)
RETURNS SETOF jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE actor uuid;item record;value jsonb;
BEGIN
  actor:=eb_private.fn_require_restore_actor();
  IF NOT eb_private.fn_backup_snapshot_schema_valid() THEN RAISE EXCEPTION 'EB_SNAPSHOT_SCHEMA_CHANGED' USING ERRCODE='55000';END IF;
  IF NOT EXISTS(SELECT 1 FROM public.user_settings WHERE user_id=actor) THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  IF EXISTS(SELECT 1 FROM public.file_objects WHERE owner_user_id=actor AND budget_id IS NULL AND state='confirmed' AND kind='document') THEN
    RAISE EXCEPTION 'EB_DEPENDENCY_REQUIRED' USING ERRCODE='55000';END IF;
  FOR item IN SELECT r.value FROM eb_private.fn_personal_export_rows(actor) r(value) ORDER BY r.value->>'entity',r.value->'recordKey' LOOP
    value:=eb_private.fn_portable_row_validate(item.value->>'entity','personal-assets',item.value->>'payload');
    IF item.value->>'entity'='user-settings' THEN
      IF NOT eb_private.fn_provider_preferences_valid((value->>'provider_preferences')::jsonb) THEN
        RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
      value:=eb_private.fn_personal_export_device_settings(value,device);
    END IF;
    RETURN NEXT item.value||jsonb_build_object('payload',value::text||E'\n');
  END LOOP;
  IF eb_private.fn_require_restore_actor() IS DISTINCT FROM actor THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_personal_export_rows(uuid),eb_private.fn_personal_export_device_settings(jsonb,jsonb),eb_private.fn_personal_export_source(jsonb)
  FROM PUBLIC,anon,authenticated,service_role;

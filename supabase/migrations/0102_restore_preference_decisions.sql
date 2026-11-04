-- Preference review and publication share the existing identity lock. This also
-- protects missing rows and unversioned kind preferences against concurrent writes.
CREATE TRIGGER tr_user_settings_00_lock BEFORE INSERT OR UPDATE OR DELETE ON public.user_settings
  FOR EACH STATEMENT EXECUTE FUNCTION eb_private.fn_lock_identity_statement();
CREATE TRIGGER tr_notification_preferences_00_lock BEFORE INSERT OR UPDATE OR DELETE ON public.notification_preferences
  FOR EACH STATEMENT EXECUTE FUNCTION eb_private.fn_lock_identity_statement();
CREATE TRIGGER tr_notification_kind_preferences_00_lock BEFORE INSERT OR UPDATE OR DELETE ON public.notification_kind_preferences
  FOR EACH STATEMENT EXECUTE FUNCTION eb_private.fn_lock_identity_statement();

CREATE FUNCTION eb_private.fn_portable_restore_preferences(target uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog SET timezone='UTC' AS $function$
DECLARE chosen uuid[];selected_id uuid;actor uuid;personal uuid;personal_count bigint;
  settings_value jsonb;notifications_value jsonb;kinds_value jsonb;fingerprint text;
BEGIN
  chosen:=eb_private.fn_portable_restore_selection(target);
  SELECT actor_id INTO actor FROM eb_private.portable_restore_sessions WHERE id=target;
  SELECT count(*) INTO personal_count FROM eb_private.portable_restore_sessions
    WHERE id=ANY(chosen) AND manifest->>'scope'='personal-assets';
  IF personal_count>1 THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  SELECT id INTO personal FROM eb_private.portable_restore_sessions
    WHERE id=ANY(chosen) AND manifest->>'scope'='personal-assets';
  SELECT to_jsonb(s) INTO settings_value FROM public.user_settings s WHERE user_id=actor;
  SELECT to_jsonb(p) INTO notifications_value FROM public.notification_preferences p WHERE user_id=actor;
  SELECT COALESCE(jsonb_agg(to_jsonb(p) ORDER BY p.kind),'[]'::jsonb) INTO kinds_value
    FROM public.notification_kind_preferences p WHERE user_id=actor;
  fingerprint:=encode(sha256(convert_to(jsonb_build_object('stageId',target,'selection',chosen,'actorId',actor,
    'instanceId',(SELECT instance_id FROM eb_private.identity_state WHERE singleton),
    'settings',settings_value,'notifications',notifications_value,'kinds',kinds_value)::text,'UTF8')),'hex');
  FOREACH selected_id IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(selected_id);END LOOP;
  RETURN jsonb_build_object('stageId',target,'personalStageId',personal,'sha256',fingerprint,
    'settingsVersion',settings_value->>'version','notificationsVersion',notifications_value->>'version',
    'notificationKindCount',jsonb_array_length(kinds_value));
END $function$;

CREATE FUNCTION eb_private.fn_portable_restore_require_preferences(target uuid,decision jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE current_state jsonb;
BEGIN
  IF NOT eb_private.fn_json_object_shape(decision,ARRAY['settings','notifications','expectedSha256'])
    OR decision->'settings' IS NULL OR decision->'settings' NOT IN ('"keep-current"'::jsonb,'"use-backup"'::jsonb)
    OR decision->'notifications' IS NULL OR decision->'notifications' NOT IN ('"keep-current"'::jsonb,'"use-backup"'::jsonb)
    OR jsonb_typeof(decision->'expectedSha256') IS DISTINCT FROM 'string'
    OR decision->>'expectedSha256' !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  current_state:=eb_private.fn_portable_restore_preferences(target);
  IF current_state->'personalStageId'='null'::jsonb AND
    (decision->>'settings'='use-backup' OR decision->>'notifications'='use-backup') THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  IF current_state->>'sha256' IS DISTINCT FROM decision->>'expectedSha256' THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
  RETURN current_state||jsonb_build_object('settings',decision->'settings','notifications',decision->'notifications');
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_portable_restore_preferences(uuid),eb_private.fn_portable_restore_require_preferences(uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;

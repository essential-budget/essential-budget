-- System messages retain literal display text without navigation authority.
CREATE FUNCTION eb_private.fn_notification_system_valid(value jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $function$
DECLARE field text;
BEGIN
  IF jsonb_typeof(value) IS DISTINCT FROM 'object' OR NOT value ? 'version'
    OR value-ARRAY['version','title','message']<>'{}'::jsonb
    OR NOT eb_private.fn_json_integer_valid(value->'version',1,1) THEN RETURN false;END IF;
  FOREACH field IN ARRAY ARRAY['title','message'] LOOP
    IF value ? field AND jsonb_typeof(value->field) IS DISTINCT FROM 'string' THEN RETURN false;END IF;
  END LOOP;
  RETURN true;
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_notification_system_valid(jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION eb_private.fn_portable_restore_project_personal_row(target uuid,kind text,original_key jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE chosen uuid[];selected_id uuid;actor uuid;definition jsonb;source_payload jsonb;projected jsonb;
  field record;reference jsonb;destination uuid;candidate uuid;matches bigint;resolved boolean;
  preferences jsonb;notice_parameters jsonb;account_reference record;budget_stage uuid;reference_path text[];
BEGIN
  chosen:=eb_private.fn_portable_restore_selection(target);
  SELECT actor_id INTO actor FROM eb_private.portable_restore_sessions WHERE id=target AND manifest->>'scope'='personal-assets';
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  definition:=eb_private.fn_portable_row_profile()->kind;
  IF definition IS NULL OR definition->>'scope' NOT IN ('personal','dual') OR original_key IS NULL THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  SELECT payload INTO source_payload FROM eb_private.portable_restore_rows WHERE stage_id=target AND entity=kind AND source_key=original_key;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  projected:=source_payload;
  FOR field IN SELECT key AS name,value#>>'{}' AS type FROM jsonb_each(definition->'columns') WHERE value#>>'{}' IN ('uuid','uuid?') LOOP
    IF source_payload->>field.name IS NULL THEN CONTINUE;END IF;
    destination:=NULL;
    IF kind='notification' AND field.name IN ('historical_budget_id','historical_invitation_id') THEN CONTINUE;
    ELSIF field.name='id' AND definition->'key'='["id"]'::jsonb THEN
      destination:=(eb_private.fn_portable_restore_key(target,kind,original_key)->>0)::uuid;
    ELSIF definition->'ownership' ? field.name THEN destination:=actor;
    ELSIF kind='notification' AND field.name='invitation_id' THEN
      projected:=jsonb_set(jsonb_set(projected,'{invitation_id}','null'),'{historical_invitation_id}',source_payload->field.name);
      CONTINUE;
    ELSIF (kind='notification' AND field.name='budget_id') OR (kind='user-settings' AND field.name='last_selected_budget_id')
      OR (kind='user-budget-sort' AND field.name='budget_id') THEN
      SELECT count(*),(array_agg(r.destination_id))[1] INTO matches,destination FROM eb_private.portable_restore_rows r
        WHERE r.stage_id=ANY(chosen) AND r.entity='budget' AND r.source_key=jsonb_build_array(source_payload->field.name);
      IF matches=0 AND kind='notification' THEN
        projected:=jsonb_set(jsonb_set(projected,'{budget_id}','null'),'{historical_budget_id}',source_payload->field.name);
        CONTINUE;
      END IF;
      IF matches<>1 OR destination IS NULL THEN RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE='23503';END IF;
    ELSE
      resolved:=false;
      FOR reference IN SELECT value FROM jsonb_array_elements(eb_private.fn_portable_reference_profile())
        WHERE value->>'source'=kind AND value->>'mode'='retained'
          AND EXISTS(SELECT 1 FROM jsonb_array_elements_text(value->'sourceColumns') WITH ORDINALITY c(name,position)
            WHERE c.name=field.name AND value->'targetColumns'->>(c.position::integer-1)='id') LOOP
        IF EXISTS(SELECT 1 FROM jsonb_array_elements_text(reference->'sourceColumns') c(name) WHERE source_payload->>c.name IS NULL) THEN CONTINUE;END IF;
        SELECT count(*),(array_agg(r.destination_id))[1] INTO matches,candidate FROM eb_private.portable_restore_rows r
          WHERE r.stage_id=ANY(chosen) AND r.entity=reference->>'target' AND r.source_key=jsonb_build_array(source_payload->field.name)
            AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(reference->'targetColumns') WITH ORDINALITY c(name,position)
              WHERE r.payload->>c.name IS DISTINCT FROM source_payload->>(reference->'sourceColumns'->>(c.position::integer-1)));
        IF matches<>1 OR candidate IS NULL OR (resolved AND destination<>candidate) THEN
          RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE='23503';END IF;
        destination:=candidate;resolved:=true;
      END LOOP;
      IF NOT resolved THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    END IF;
    IF destination IS NULL THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    projected:=jsonb_set(projected,ARRAY[field.name],to_jsonb(destination));
  END LOOP;
  IF kind='user-settings' AND (NOT eb_private.fn_display_preferences_valid((source_payload->>'display_preferences')::jsonb)
    OR NOT eb_private.fn_provider_preferences_valid((source_payload->>'provider_preferences')::jsonb)) THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  IF kind='user-settings' THEN
    FOR field IN SELECT * FROM (VALUES ('planner_preferences','planner'),('chart_preferences','chart')) f(name,family) LOOP
      preferences:=(source_payload->>field.name)::jsonb;
      IF NOT (CASE WHEN field.family='planner' THEN eb_private.fn_planner_preferences_valid(preferences)
        ELSE eb_private.fn_chart_preferences_valid(preferences) END) THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
      FOR account_reference IN SELECT r.value FROM eb_private.fn_saved_view_account_references(preferences,field.family) r(value) LOOP
        reference_path:=ARRAY(SELECT jsonb_array_elements_text(account_reference.value->'path'));
        budget_stage:=eb_private.fn_portable_restore_budget_stage(target,(account_reference.value->>'budgetId')::uuid);
        preferences:=jsonb_set(preferences,reference_path||'budgetId'::text,eb_private.fn_portable_restore_key(budget_stage,'budget',jsonb_build_array(account_reference.value->'budgetId'))->0);
        preferences:=jsonb_set(preferences,reference_path||'accountId'::text,to_jsonb(eb_private.fn_portable_restore_history_key(budget_stage,'account',(account_reference.value->>'accountId')::uuid)));
        IF NOT EXISTS(SELECT 1 FROM eb_private.portable_restore_historical_ids WHERE stage_id=budget_stage AND entity='account'
          AND source_id=(account_reference.value->>'accountId')::uuid AND live_source) THEN
          preferences:=jsonb_set(preferences,reference_path||'kind'::text,to_jsonb('historical-account'::text));
        END IF;
      END LOOP;
      IF NOT (CASE WHEN field.family='planner' THEN eb_private.fn_planner_preferences_valid(preferences)
        ELSE eb_private.fn_chart_preferences_valid(preferences) END) THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
      projected:=jsonb_set(projected,ARRAY[field.name],to_jsonb(preferences::text));
    END LOOP;
  END IF;
  IF kind='notification' AND source_payload->>'kind'='system' AND NOT eb_private.fn_notification_system_valid((source_payload->>'parameters')::jsonb) THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  IF kind='notification' AND source_payload->>'kind'='bill-due-digest' THEN
    projected:=jsonb_set(projected,'{parameters}',to_jsonb(eb_private.fn_portable_restore_notification_digest(target,(source_payload->>'parameters')::jsonb)::text));
  ELSIF kind='notification' AND source_payload->>'kind'<>'system' THEN
    notice_parameters:=eb_private.fn_portable_restore_notification_notice(target,source_payload->>'kind',(source_payload->>'budget_id')::uuid,(source_payload->>'parameters')::jsonb);
    IF notice_parameters IS DISTINCT FROM (source_payload->>'parameters')::jsonb THEN projected:=jsonb_set(projected,'{parameters}',to_jsonb(notice_parameters::text));END IF;
  END IF;
  PERFORM eb_private.fn_portable_row_validate(kind,'personal-assets',projected::text);
  FOREACH selected_id IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(selected_id);END LOOP;
  RETURN projected;
EXCEPTION WHEN data_exception OR check_violation THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_portable_restore_project_personal_row(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

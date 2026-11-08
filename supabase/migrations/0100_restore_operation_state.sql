-- Interrupted source work is retained as data, never resumed as execution.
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
  IF kind='receipt-sync-proposal' THEN
    snapshot:=(source->>'proposal')::jsonb;
    IF NOT eb_private.fn_receipt_proposal_valid(snapshot,(source->>'schema_version')::bigint) THEN
      RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    FOR component IN SELECT r.value FROM eb_private.fn_receipt_proposal_references(snapshot,(source->>'schema_version')::bigint) r(value) LOOP
      snapshot:=jsonb_set(snapshot,ARRAY(SELECT jsonb_array_elements_text(component.value->'path')),
        to_jsonb(eb_private.fn_portable_restore_history_key(target,component.value->>'entity',(component.value->>'sourceId')::uuid)));
    END LOOP;
    IF NOT eb_private.fn_receipt_proposal_valid(snapshot,(source->>'schema_version')::bigint) THEN
      RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    result:=jsonb_set(result,'{proposal}',to_jsonb(snapshot::text));
  ELSIF kind='history' THEN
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
  -- Source jobs are not restored. Retain data for a fresh explicit operation.
  IF kind='import-batch' AND source->>'state'='committing' THEN result:=jsonb_set(result,'{state}','"review"');
  ELSIF kind='receipt-batch' AND source->>'state'='running' THEN result:=jsonb_set(result,'{state}','"pending"');END IF;
  PERFORM eb_private.fn_portable_row_validate(kind,'budget',result::text);
  FOREACH selected_id IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(selected_id);END LOOP;
  RETURN result;
EXCEPTION WHEN data_exception OR check_violation THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_portable_restore_project_budget_row(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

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
  IF kind='user-theme' AND (NOT eb_private.fn_theme_data_valid((source_payload->>'theme_data')::jsonb)
    OR (source_payload->>'style_preset' IS NOT NULL AND NOT (source_payload->>'style_preset'=ANY(ARRAY['americana','candyPink','christmas','classic','easter','fuchsia','halloween','mechanic','minimal','modern','neon','newyears','playful','primary','professional','rustic','thanksgiving','tropical','tuxedo','vibrant'])))) THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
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
  IF kind='icon-set-item' AND source_payload->>'status'='generating' THEN
    projected:=jsonb_set(projected,'{status}',to_jsonb(CASE WHEN projected->>'object_id' IS NOT NULL
      AND projected->>'generated_at' IS NOT NULL THEN 'generated'::text ELSE 'pending'::text END));
    projected:=jsonb_set(projected,'{error_code}','null');
  END IF;
  PERFORM eb_private.fn_portable_row_validate(kind,'personal-assets',projected::text);
  FOREACH selected_id IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(selected_id);END LOOP;
  RETURN projected;
EXCEPTION WHEN data_exception OR check_violation THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_portable_restore_project_personal_row(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

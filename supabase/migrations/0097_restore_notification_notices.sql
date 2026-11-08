-- Personal event payloads retain historical facts without restoring authority.
CREATE FUNCTION eb_private.fn_notification_notice_valid(kind text,value jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $function$
DECLARE required text[];optional text[]:='{}';field text;actor jsonb;connection jsonb;
BEGIN
  CASE kind
    WHEN 'budget-invite' THEN required:=ARRAY['version','budgetName','actor','permission'];
    WHEN 'instance-invite' THEN required:=ARRAY['version','instanceName','actor','role'];
    WHEN 'budget-updated','access-revoked','budget-deleted','user-left' THEN required:=ARRAY['version','budgetName','actor'];
    WHEN 'access-changed' THEN required:=ARRAY['version','budgetName','actor','newPermission'];optional:=ARRAY['previousPermission'];
    WHEN 'owner-demoted' THEN required:=ARRAY['version','budgetName','newPermission'];optional:=ARRAY['actor'];
    WHEN 'bank-reauth-required' THEN required:=ARRAY['version','connection','reason'];
    WHEN 'bank-connection-restored' THEN required:=ARRAY['version','connection'];
    WHEN 'receipt-price-low' THEN required:=ARRAY['version','productKey','productName','amount','currency'];optional:=ARRAY['budgetName','store'];
    WHEN 'receipt-recap-annual' THEN required:=ARRAY['version','year'];optional:=ARRAY['budgetName','receiptsScanned'];
    WHEN 'account-removal-notice' THEN required:=ARRAY['version','graceDays'];
    ELSE RETURN false;
  END CASE;
  IF jsonb_typeof(value) IS DISTINCT FROM 'object' OR NOT value ?& required OR value-(required||optional)<>'{}'::jsonb
    OR NOT eb_private.fn_json_integer_valid(value->'version',1,1) THEN RETURN false;END IF;
  FOREACH field IN ARRAY ARRAY['budgetName','instanceName','productKey','productName','store'] LOOP
    IF value ? field AND (jsonb_typeof(value->field) IS DISTINCT FROM 'string' OR btrim(value->>field)='') THEN RETURN false;END IF;
  END LOOP;
  IF value ? 'actor' THEN
    actor:=value->'actor';
    IF NOT eb_private.fn_json_object_shape(actor,ARRAY['kind','id','label']) OR actor->>'kind' IS DISTINCT FROM 'historical-user'
      OR NOT (actor->'id'='null'::jsonb OR eb_private.fn_json_uuid_valid(actor->'id'))
      OR jsonb_typeof(actor->'label') IS DISTINCT FROM 'string' OR btrim(actor->>'label')='' THEN RETURN false;END IF;
  END IF;
  FOREACH field IN ARRAY ARRAY['permission','previousPermission','newPermission'] LOOP
    IF value ? field AND NOT COALESCE(value->>field=ANY(ARRAY['view','edit','owner']),false) THEN RETURN false;END IF;
  END LOOP;
  IF kind='owner-demoted' AND value->>'newPermission'='owner' THEN RETURN false;END IF;
  IF kind='instance-invite' AND NOT COALESCE(value->>'role'=ANY(ARRAY['member','administrator']),false) THEN RETURN false;END IF;
  IF value ? 'connection' THEN
    connection:=value->'connection';
    IF NOT eb_private.fn_json_object_shape(connection,ARRAY['kind','id','institutionName'])
      OR NOT COALESCE(connection->>'kind'=ANY(ARRAY['bank-connection','historical-bank-connection']),false)
      OR NOT eb_private.fn_json_uuid_valid(connection->'id')
      OR jsonb_typeof(connection->'institutionName') IS DISTINCT FROM 'string' OR btrim(connection->>'institutionName')='' THEN RETURN false;END IF;
  END IF;
  IF kind='bank-reauth-required' AND NOT COALESCE(value->>'reason'=ANY(ARRAY['login-required','permission-revoked','connection-ended']),false) THEN RETURN false;END IF;
  IF kind='receipt-price-low' THEN
    IF NOT eb_private.fn_json_integer_valid(value->'amount',0,9007199254740991)
      OR jsonb_typeof(value->'currency') IS DISTINCT FROM 'string'
      OR NOT EXISTS(SELECT 1 FROM public.currencies WHERE code=value->>'currency') THEN RETURN false;END IF;
  ELSIF kind='receipt-recap-annual' THEN
    IF NOT eb_private.fn_json_integer_valid(value->'year',1,9999)
      OR (value ? 'receiptsScanned' AND NOT eb_private.fn_json_integer_valid(value->'receiptsScanned',0,9007199254740991)) THEN RETURN false;END IF;
  ELSIF kind='account-removal-notice' AND NOT eb_private.fn_json_integer_valid(value->'graceDays',1,9007199254740991) THEN RETURN false;END IF;
  RETURN true;
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_notification_notice_valid(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION eb_private.fn_portable_restore_notification_notice(target uuid,kind text,source_budget uuid,value jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE chosen uuid[];selected_id uuid;source_stage uuid;destination uuid;matches bigint;currency_value text;result jsonb:=value;
BEGIN
  chosen:=eb_private.fn_portable_restore_selection(target);
  IF NOT eb_private.fn_notification_notice_valid(kind,value) THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  IF kind IN ('bank-reauth-required','bank-connection-restored','receipt-price-low') THEN
    SELECT count(*),(array_agg(r.stage_id))[1],(array_agg(r.payload->>'currency'))[1]
      INTO matches,source_stage,currency_value FROM eb_private.portable_restore_rows r
      WHERE r.stage_id=ANY(chosen) AND r.entity='budget' AND r.source_key=jsonb_build_array(source_budget);
    IF matches>1 THEN RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE='23503';END IF;
    IF kind='receipt-price-low' THEN
      IF matches=1 AND currency_value<>value->>'currency' THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    ELSIF value->'connection'->>'kind'='bank-connection' THEN
      IF matches=1 THEN
        SELECT count(*),(array_agg(r.destination_id))[1] INTO matches,destination FROM eb_private.portable_restore_rows r
          WHERE r.stage_id=source_stage AND r.entity='bank-connection' AND r.source_key=jsonb_build_array(value->'connection'->'id')
            AND r.payload->>'budget_id'=source_budget::text;
      END IF;
      IF matches>1 THEN RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE='23503';END IF;
      IF matches=0 THEN result:=jsonb_set(result,'{connection,kind}','"historical-bank-connection"');
      ELSIF destination IS NULL THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';
      ELSE result:=jsonb_set(result,'{connection,id}',to_jsonb(destination));END IF;
    END IF;
  END IF;
  IF NOT eb_private.fn_notification_notice_valid(kind,result) THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  FOREACH selected_id IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(selected_id);END LOOP;
  RETURN result;
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_portable_restore_notification_notice(uuid,text,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;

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

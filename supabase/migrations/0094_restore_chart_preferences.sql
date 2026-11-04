-- Chart choices retain exact layout and source-scoped account visibility facts.
CREATE FUNCTION eb_private.fn_chart_preferences_valid(value jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $function$
DECLARE section text;settings jsonb;allowed text[];booleans text[];levels text[];field text;reference jsonb;bound record;
BEGIN
  IF value='{}'::jsonb THEN RETURN true;END IF;
  IF jsonb_typeof(value) IS DISTINCT FROM 'object'
    OR value-ARRAY['version','report','period','legend','accountBalance','cashFlowBars','unresolvedExpenses','category','sankey','receiptSpending','receiptPrices']<>'{}'::jsonb
    OR NOT eb_private.fn_json_integer_valid(value->'version',1,1) THEN RETURN false;END IF;
  IF value ? 'report' AND NOT COALESCE(value->>'report'=ANY(ARRAY['subscriptions','account-balance','category','unresolved-expenses','cashflow-bars','cashflow-sankey','insights','receipt-spending','receipt-prices','receipt-stores','receipt-recap']),false) THEN RETURN false;END IF;
  IF value ? 'period' AND NOT COALESCE(value->>'period'=ANY(ARRAY['daily','weekly','payperiod','monthly','quarterly','yearly']),false) THEN RETURN false;END IF;
  FOREACH section IN ARRAY ARRAY['legend','accountBalance','cashFlowBars','unresolvedExpenses','category','sankey','receiptSpending','receiptPrices'] LOOP
    IF NOT value ? section THEN CONTINUE;END IF;
    settings:=value->section;booleans:='{}';
    CASE section
      WHEN 'legend' THEN allowed:=ARRAY['width','height'];
      WHEN 'accountBalance' THEN allowed:=ARRAY['hiddenAccounts'];
      WHEN 'cashFlowBars' THEN booleans:=ARRAY['showTrendLine','normalizeBarHeights'];allowed:=ARRAY['hiddenAccounts']||booleans;
      WHEN 'unresolvedExpenses' THEN booleans:=ARRAY['showDateRangeExpenses','normalizeBarHeights'];allowed:=ARRAY['hiddenAccounts']||booleans;
      WHEN 'category' THEN booleans:=ARRAY['showIndividualEvents','includeEventName'];allowed:=ARRAY['hiddenAccounts','displayLevels']||booleans;
      WHEN 'sankey' THEN
        booleans:=ARRAY['showInnerLabels','showAmountsInDiagram','showPercentagesInDiagram','showIndividualIncomeEvents','includeIncomeEventName','showIndividualExpenseEvents','includeExpenseEventName'];
        allowed:=ARRAY['hiddenAccounts','displayLevels','percentDecimals','nodePaddingEm','nodeWidthEm','columnSpacingEm']||booleans;
      WHEN 'receiptSpending' THEN allowed:=ARRAY['groupBy'];
      WHEN 'receiptPrices' THEN allowed:=ARRAY['labelBy'];
    END CASE;
    IF jsonb_typeof(settings) IS DISTINCT FROM 'object' OR settings-allowed<>'{}'::jsonb THEN RETURN false;END IF;
    FOREACH field IN ARRAY booleans LOOP
      IF settings ? field AND jsonb_typeof(settings->field) IS DISTINCT FROM 'boolean' THEN RETURN false;END IF;
    END LOOP;
    IF settings ? 'hiddenAccounts' THEN
      IF jsonb_typeof(settings->'hiddenAccounts') IS DISTINCT FROM 'array' THEN RETURN false;END IF;
      FOR reference IN SELECT jsonb_array_elements(settings->'hiddenAccounts') LOOP
        IF NOT eb_private.fn_json_object_shape(reference,ARRAY['kind','budgetId','accountId'])
          OR NOT COALESCE(reference->>'kind'=ANY(ARRAY['account','historical-account']),false)
          OR NOT eb_private.fn_json_uuid_valid(reference->'budgetId') OR NOT eb_private.fn_json_uuid_valid(reference->'accountId') THEN RETURN false;END IF;
      END LOOP;
      IF (SELECT count(DISTINCT jsonb_build_array(r->'budgetId',r->'accountId')) FROM jsonb_array_elements(settings->'hiddenAccounts') r)
        <>jsonb_array_length(settings->'hiddenAccounts') THEN RETURN false;END IF;
    END IF;
    IF settings ? 'displayLevels' THEN
      levels:=CASE WHEN section='category' THEN ARRAY['accounts','categories','subcategories','items']
        ELSE ARRAY['incomeCategories','incomeSubcategories','incomeItems','accounts','expenseCategories','expenseSubcategories','expenseItems'] END;
      IF jsonb_typeof(settings->'displayLevels') IS DISTINCT FROM 'object' OR (settings->'displayLevels')-levels<>'{}'::jsonb THEN RETURN false;END IF;
      IF EXISTS(SELECT 1 FROM jsonb_each(settings->'displayLevels') l WHERE jsonb_typeof(l.value)<>'boolean') THEN RETURN false;END IF;
    END IF;
    IF section='legend' THEN
      FOREACH field IN ARRAY ARRAY['width','height'] LOOP
        IF NOT settings ? field THEN CONTINUE;END IF;
        IF jsonb_typeof(settings->field) IS DISTINCT FROM 'number' THEN RETURN false;END IF;
        IF (settings->>field)::numeric NOT BETWEEN 0 AND 600 THEN RETURN false;END IF;
      END LOOP;
    ELSIF section='sankey' THEN
      IF settings ? 'percentDecimals' AND NOT eb_private.fn_json_integer_valid(settings->'percentDecimals',0,4) THEN RETURN false;END IF;
      FOR bound IN SELECT * FROM (VALUES ('nodePaddingEm',0.9375,3.75),('nodeWidthEm',0.625,12.5),('columnSpacingEm',6.25,31.25)) b(name,minimum,maximum) LOOP
        IF NOT settings ? bound.name THEN CONTINUE;END IF;
        IF jsonb_typeof(settings->bound.name) IS DISTINCT FROM 'number' THEN RETURN false;END IF;
        IF (settings->>bound.name)::numeric NOT BETWEEN bound.minimum AND bound.maximum THEN RETURN false;END IF;
      END LOOP;
      IF settings ?& ARRAY['nodeWidthEm','columnSpacingEm'] AND (settings->>'nodeWidthEm')::numeric+3>(settings->>'columnSpacingEm')::numeric THEN RETURN false;END IF;
    ELSIF section='receiptSpending' THEN
      IF settings ? 'groupBy' AND NOT COALESCE(settings->>'groupBy'=ANY(ARRAY['departments','stores']),false) THEN RETURN false;END IF;
    ELSIF section='receiptPrices' THEN
      IF settings ? 'labelBy' AND NOT COALESCE(settings->>'labelBy'=ANY(ARRAY['receipt','product']),false) THEN RETURN false;END IF;
    END IF;
  END LOOP;
  RETURN true;
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_chart_preferences_valid(jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION eb_private.fn_chart_account_references(value jsonb) RETURNS SETOF jsonb
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path=pg_catalog AS $function$
DECLARE section text;item record;
BEGIN
  IF NOT eb_private.fn_chart_preferences_valid(value) THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  FOREACH section IN ARRAY ARRAY['accountBalance','cashFlowBars','unresolvedExpenses','category','sankey'] LOOP
    FOR item IN SELECT v,ordinality-1 AS position FROM jsonb_array_elements(value->section->'hiddenAccounts') WITH ORDINALITY c(v,ordinality) LOOP
      RETURN NEXT jsonb_build_object('path',ARRAY[section,'hiddenAccounts',item.position::text],'budgetId',item.v->'budgetId','accountId',item.v->'accountId');
    END LOOP;
  END LOOP;
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_chart_account_references(jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION eb_private.fn_saved_view_account_references(value jsonb,kind text) RETURNS SETOF jsonb
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path=pg_catalog AS $function$
BEGIN
  IF kind='planner' THEN RETURN QUERY SELECT * FROM eb_private.fn_planner_account_references(value);
  ELSIF kind='chart' THEN RETURN QUERY SELECT * FROM eb_private.fn_chart_account_references(value);
  ELSE RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_saved_view_account_references(jsonb,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION eb_private.fn_portable_restore_history_map(target uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE chosen uuid[]; stage_id_value uuid; subject record; live_id uuid; allocated uuid; profile jsonb; collision boolean;
  prior eb_private.portable_restore_historical_ids%ROWTYPE; total public.nonnegative_integer; inert public.nonnegative_integer;
BEGIN
  chosen:=eb_private.fn_portable_restore_selection(target);
  PERFORM eb_private.fn_portable_restore_map(target,chosen);
  FOR subject IN SELECT DISTINCT stage_id,entity,source_id::uuid FROM (
    SELECT stage_id,'schedule'::text AS entity,payload->>'schedule_id' AS source_id
      FROM eb_private.portable_restore_rows WHERE stage_id=ANY(chosen)
        AND entity IN ('history','transaction','receipt','receipt-posting')
    UNION ALL
    SELECT r.stage_id,component.entity,component.source_id FROM eb_private.portable_restore_rows r
      CROSS JOIN LATERAL (VALUES
        ('account',(r.payload->>'account_snapshot')::jsonb->>'id'),
        ('account',(r.payload->>'transfer_snapshot')::jsonb->>'id'),
        ('category',(r.payload->>'category_snapshot')::jsonb->>'id'),
        ('category',(r.payload->>'category_snapshot')::jsonb->'parent'->>'id'),
        ('flow',(r.payload->>'schedule_snapshot')::jsonb->>'flowId')
      ) component(entity,source_id) WHERE r.stage_id=ANY(chosen) AND r.entity='history'
    UNION ALL
    SELECT r.stage_id,p.value->>'entity',p.value->>'sourceId' FROM eb_private.portable_restore_rows r
      CROSS JOIN LATERAL eb_private.fn_receipt_proposal_references(
        CASE WHEN r.entity='receipt-sync-proposal' THEN (r.payload->>'proposal')::jsonb END,
        CASE WHEN r.entity='receipt-sync-proposal' THEN (r.payload->>'schema_version')::bigint END) p(value)
      WHERE r.stage_id=ANY(chosen) AND r.entity='receipt-sync-proposal'
    UNION ALL
    SELECT eb_private.fn_portable_restore_budget_stage(target,(p.value->>'budgetId')::uuid),'account',p.value->>'accountId'
      FROM eb_private.portable_restore_rows r CROSS JOIN LATERAL (VALUES
        ('planner',CASE WHEN r.stage_id=ANY(chosen) AND r.entity='user-settings' THEN (r.payload->>'planner_preferences')::jsonb END),
        ('chart',CASE WHEN r.stage_id=ANY(chosen) AND r.entity='user-settings' THEN (r.payload->>'chart_preferences')::jsonb END)
      ) preferences(kind,value)
      CROSS JOIN LATERAL eb_private.fn_saved_view_account_references(preferences.value,preferences.kind) p(value)
      WHERE r.stage_id=ANY(chosen) AND r.entity='user-settings'
    ) identities WHERE source_id IS NOT NULL ORDER BY stage_id,entity,source_id LOOP
    profile:=eb_private.fn_portable_row_profile()->subject.entity;
    SELECT destination_id INTO live_id FROM eb_private.portable_restore_rows WHERE stage_id=subject.stage_id
      AND entity=subject.entity AND source_key=jsonb_build_array(subject.source_id);
    SELECT * INTO prior FROM eb_private.portable_restore_historical_ids WHERE stage_id=subject.stage_id
      AND entity=subject.entity AND source_id=subject.source_id;
    IF FOUND THEN
      IF prior.live_source IS DISTINCT FROM (live_id IS NOT NULL) OR (live_id IS NOT NULL AND prior.destination_id<>live_id) THEN
        RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023'; END IF;
      allocated:=prior.destination_id;
    ELSE
      allocated:=COALESCE(live_id,public.fn_uuid_v7());
      INSERT INTO eb_private.portable_restore_historical_ids(stage_id,entity,source_id,destination_id,live_source)
        VALUES(subject.stage_id,subject.entity,subject.source_id,allocated,live_id IS NOT NULL);
    END IF;
    EXECUTE format('SELECT EXISTS(SELECT 1 FROM %I.%I WHERE id=$1)',profile->>'schema',profile->>'table') INTO collision USING allocated;
    IF collision
      OR EXISTS(SELECT 1 FROM eb_private.portable_restore_actor_ids WHERE destination_id=allocated)
      OR EXISTS(SELECT 1 FROM eb_private.portable_restore_rows WHERE destination_id=allocated
        AND (stage_id<>subject.stage_id OR entity<>subject.entity OR live_id IS NULL)) THEN
      RAISE EXCEPTION 'EB_CONFLICT' USING ERRCODE='40001'; END IF;
  END LOOP;
  FOREACH stage_id_value IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(stage_id_value);END LOOP;
  SELECT count(*),count(*) FILTER (WHERE NOT live_source) INTO total,inert FROM eb_private.portable_restore_historical_ids WHERE stage_id=ANY(chosen);
  RETURN jsonb_build_object('stageId',target,'selectedStages',cardinality(chosen),'identities',total,'inert',inert);
EXCEPTION WHEN unique_violation OR check_violation THEN RAISE EXCEPTION 'EB_CONFLICT' USING ERRCODE='40001';
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_portable_restore_history_map(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION eb_private.fn_portable_restore_project_personal_row(target uuid,kind text,original_key jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE chosen uuid[];selected_id uuid;actor uuid;definition jsonb;source_payload jsonb;projected jsonb;
  field record;reference jsonb;destination uuid;candidate uuid;matches bigint;resolved boolean;
  preferences jsonb;account_reference record;budget_stage uuid;reference_path text[];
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
  IF kind='user-settings' AND NOT eb_private.fn_display_preferences_valid((source_payload->>'display_preferences')::jsonb) THEN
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
  PERFORM eb_private.fn_portable_row_validate(kind,'personal-assets',projected::text);
  FOREACH selected_id IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(selected_id);END LOOP;
  RETURN projected;
EXCEPTION WHEN data_exception OR check_violation THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_portable_restore_project_personal_row(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

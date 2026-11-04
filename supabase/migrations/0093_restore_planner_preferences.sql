-- Restore planner choices without treating saved account columns as live authority.
CREATE FUNCTION eb_private.fn_planner_preferences_valid(value jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $function$
DECLARE grid jsonb;item jsonb;field text;required text[];identity jsonb;identities jsonb[]:='{}';indices numeric[]:='{}';position_value numeric;
BEGIN
  IF value='{}'::jsonb THEN RETURN true;END IF;
  IF jsonb_typeof(value) IS DISTINCT FROM 'object' OR value-ARRAY['version','viewMode','forecastYears','grid']<>'{}'::jsonb
    OR NOT eb_private.fn_json_integer_valid(value->'version',1,1) THEN RETURN false;END IF;
  IF value ? 'viewMode' AND NOT COALESCE(value->>'viewMode'=ANY(ARRAY['grid','calendar']),false) THEN RETURN false;END IF;
  IF value ? 'forecastYears' AND NOT eb_private.fn_json_integer_valid(value->'forecastYears',1,5) THEN RETURN false;END IF;
  IF NOT value ? 'grid' THEN RETURN true;END IF;
  grid:=value->'grid';
  IF jsonb_typeof(grid) IS DISTINCT FROM 'object' OR grid-ARRAY['sizingMode','autoSizedOnce','columns']<>'{}'::jsonb
    OR jsonb_typeof(grid->'columns') IS DISTINCT FROM 'array' THEN RETURN false;END IF;
  IF grid ? 'sizingMode' AND NOT COALESCE(grid->>'sizingMode'=ANY(ARRAY['flex','autoSize']),false) THEN RETURN false;END IF;
  IF grid ? 'autoSizedOnce' AND jsonb_typeof(grid->'autoSizedOnce') IS DISTINCT FROM 'boolean' THEN RETURN false;END IF;
  FOR item IN SELECT jsonb_array_elements(grid->'columns') LOOP
    IF item->>'kind'='field' THEN
      required:=ARRAY['kind','field'];
      IF NOT COALESCE(item->>'field'=ANY(ARRAY['type','category','name','account','amount','due','status','automatic']),false) THEN RETURN false;END IF;
      identity:=jsonb_build_array('field',item->'field');
    ELSIF item->>'kind' IN ('account','historical-account') THEN
      required:=ARRAY['kind','budgetId','accountId'];
      IF NOT eb_private.fn_json_uuid_valid(item->'budgetId') OR NOT eb_private.fn_json_uuid_valid(item->'accountId') THEN RETURN false;END IF;
      identity:=jsonb_build_array('account',item->'budgetId',item->'accountId');
    ELSE RETURN false;END IF;
    IF NOT item ?& required OR item-(required||ARRAY['hidden','width','flex','pinned','sort','sortIndex'])<>'{}'::jsonb
      OR identity=ANY(identities) THEN RETURN false;END IF;
    identities:=array_append(identities,identity);
    IF item ? 'hidden' AND item->'hidden'<>'null'::jsonb AND jsonb_typeof(item->'hidden') IS DISTINCT FROM 'boolean' THEN RETURN false;END IF;
    FOREACH field IN ARRAY ARRAY['width','flex'] LOOP
      IF NOT item ? field OR (field='flex' AND item->field='null'::jsonb) THEN CONTINUE;END IF;
      IF jsonb_typeof(item->field) IS DISTINCT FROM 'number' THEN RETURN false;END IF;
      IF (item->>field)::numeric<=0 OR (item->>field)::numeric>9007199254740991 THEN RETURN false;END IF;
    END LOOP;
    IF item ? 'pinned' AND item->'pinned'<>'null'::jsonb AND NOT COALESCE(item->>'pinned'=ANY(ARRAY['left','right']),false) THEN RETURN false;END IF;
    IF item ? 'sort' AND item->'sort'<>'null'::jsonb AND NOT COALESCE(item->>'sort'=ANY(ARRAY['asc','desc']),false) THEN RETURN false;END IF;
    IF item ? 'sortIndex' AND item->'sortIndex'<>'null'::jsonb THEN
      IF NOT eb_private.fn_json_integer_valid(item->'sortIndex',0,9007199254740991)
        OR NOT COALESCE(item->>'sort'=ANY(ARRAY['asc','desc']),false) THEN RETURN false;END IF;
      position_value:=(item->>'sortIndex')::numeric;
      IF position_value=ANY(indices) THEN RETURN false;END IF;
      indices:=array_append(indices,position_value);
    END IF;
  END LOOP;
  RETURN true;
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_planner_preferences_valid(jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION eb_private.fn_planner_account_references(value jsonb) RETURNS SETOF jsonb
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path=pg_catalog AS $function$
DECLARE item record;
BEGIN
  IF NOT eb_private.fn_planner_preferences_valid(value) THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  FOR item IN SELECT v,ordinality-1 AS position FROM jsonb_array_elements(value->'grid'->'columns') WITH ORDINALITY c(v,ordinality) WHERE v->>'kind' IN ('account','historical-account') LOOP
    RETURN NEXT jsonb_build_object('path',ARRAY['grid','columns',item.position::text],'budgetId',item.v->'budgetId','accountId',item.v->'accountId');
  END LOOP;
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_planner_account_references(jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Embedded preferences must bind exactly one explicitly selected source budget.
CREATE FUNCTION eb_private.fn_portable_restore_budget_stage(target uuid,source_budget uuid) RETURNS uuid
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE chosen uuid[];selected_id uuid;matches bigint;result uuid;
BEGIN
  chosen:=eb_private.fn_portable_restore_selection(target);
  SELECT count(*),(array_agg(id))[1] INTO matches,result FROM eb_private.portable_restore_sessions
    WHERE id=ANY(chosen) AND manifest->>'scope'='budget' AND manifest->>'sourceId'=source_budget::text;
  IF matches<>1 THEN RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE='23503';END IF;
  FOREACH selected_id IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(selected_id);END LOOP;
  RETURN result;
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_portable_restore_budget_stage(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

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
      FROM eb_private.portable_restore_rows r CROSS JOIN LATERAL eb_private.fn_planner_account_references(
        CASE WHEN r.stage_id=ANY(chosen) AND r.entity='user-settings' THEN (r.payload->>'planner_preferences')::jsonb END) p(value)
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
    preferences:=(source_payload->>'planner_preferences')::jsonb;
    IF NOT eb_private.fn_planner_preferences_valid(preferences) THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    FOR account_reference IN SELECT r.value FROM eb_private.fn_planner_account_references(preferences) r(value) LOOP
      reference_path:=ARRAY(SELECT jsonb_array_elements_text(account_reference.value->'path'));
      budget_stage:=eb_private.fn_portable_restore_budget_stage(target,(account_reference.value->>'budgetId')::uuid);
      preferences:=jsonb_set(preferences,reference_path||'budgetId'::text,eb_private.fn_portable_restore_key(budget_stage,'budget',jsonb_build_array(account_reference.value->'budgetId'))->0);
      preferences:=jsonb_set(preferences,reference_path||'accountId'::text,to_jsonb(eb_private.fn_portable_restore_history_key(budget_stage,'account',(account_reference.value->>'accountId')::uuid)));
      IF NOT EXISTS(SELECT 1 FROM eb_private.portable_restore_historical_ids WHERE stage_id=budget_stage AND entity='account'
        AND source_id=(account_reference.value->>'accountId')::uuid AND live_source) THEN
        preferences:=jsonb_set(preferences,reference_path||'kind'::text,to_jsonb('historical-account'::text));
      END IF;
    END LOOP;
    IF NOT eb_private.fn_planner_preferences_valid(preferences) THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    projected:=jsonb_set(projected,'{planner_preferences}',to_jsonb(preferences::text));
  END IF;
  PERFORM eb_private.fn_portable_row_validate(kind,'personal-assets',projected::text);
  FOREACH selected_id IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(selected_id);END LOOP;
  RETURN projected;
EXCEPTION WHEN data_exception OR check_violation THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_portable_restore_project_personal_row(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Cached receipt suggestions retain facts and scoped identities, never execution authority.
CREATE FUNCTION eb_private.fn_receipt_proposal_basis_valid(value jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $function$
DECLARE amount jsonb;total numeric:=0;
BEGIN
  IF NOT eb_private.fn_json_object_shape(value,ARRAY['receipts','firstDate','lastDate','coveredPeriods','periodTotals','observedTotal'])
    OR NOT eb_private.fn_json_integer_valid(value->'receipts',0,9007199254740991)
    OR NOT eb_private.fn_json_integer_valid(value->'coveredPeriods',0,3)
    OR NOT eb_private.fn_json_integer_valid(value->'observedTotal',0,9007199254740991)
    OR jsonb_typeof(value->'periodTotals') IS DISTINCT FROM 'array' THEN RETURN false;END IF;
  IF jsonb_array_length(value->'periodTotals')>3 THEN RETURN false;END IF;
  IF value->'receipts'='0'::jsonb THEN
    IF value->'firstDate'<>'null'::jsonb OR value->'lastDate'<>'null'::jsonb THEN RETURN false;END IF;
  ELSIF NOT eb_private.fn_json_date_valid(value->'firstDate') OR NOT eb_private.fn_json_date_valid(value->'lastDate')
    OR value->>'firstDate'>value->>'lastDate' THEN RETURN false;END IF;
  FOR amount IN SELECT jsonb_array_elements(value->'periodTotals') LOOP
    IF NOT eb_private.fn_json_integer_valid(amount,0,9007199254740991) THEN RETURN false;END IF;
    total:=total+(amount#>>'{}')::numeric;
  END LOOP;
  RETURN total<=9007199254740991;
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_receipt_proposal_basis_valid(jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION eb_private.fn_receipt_proposal_valid(value jsonb,schema_version bigint) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $function$
DECLARE item jsonb;field text;section text;keys text[];
BEGIN
  IF schema_version IS DISTINCT FROM 1 OR NOT eb_private.fn_json_object_shape(value,ARRAY['newCategories','flows','rules','update'])
    OR NOT eb_private.fn_json_object_shape(value->'update',ARRAY['amountRevisions','obsoleteFlows']) THEN RETURN false;END IF;
  FOREACH field IN ARRAY ARRAY['newCategories','flows','rules'] LOOP
    IF jsonb_typeof(value->field) IS DISTINCT FROM 'array' THEN RETURN false;END IF;
  END LOOP;
  FOREACH field IN ARRAY ARRAY['amountRevisions','obsoleteFlows'] LOOP
    IF jsonb_typeof(value->'update'->field) IS DISTINCT FROM 'array' THEN RETURN false;END IF;
  END LOOP;
  FOR item IN SELECT jsonb_array_elements(value->'newCategories') LOOP
    IF NOT eb_private.fn_json_object_shape(item,ARRAY['ref','name','parentCategoryId','parentRef'])
      OR NOT eb_private.fn_json_integer_valid(item->'ref',1,9007199254740991)
      OR jsonb_typeof(item->'name') IS DISTINCT FROM 'string' OR btrim(item->>'name')=''
      OR NOT (item->'parentCategoryId'='null'::jsonb OR eb_private.fn_json_uuid_valid(item->'parentCategoryId'))
      OR NOT (item->'parentRef'='null'::jsonb OR eb_private.fn_json_integer_valid(item->'parentRef',1,9007199254740991))
      OR (item->'parentCategoryId'<>'null'::jsonb AND item->'parentRef'<>'null'::jsonb) THEN RETURN false;END IF;
    IF item->'parentRef'<>'null'::jsonb AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(value->'newCategories') p
      WHERE p->'ref'=item->'parentRef' AND p->'parentCategoryId'='null'::jsonb AND p->'parentRef'='null'::jsonb) THEN RETURN false;END IF;
  END LOOP;
  IF (SELECT count(DISTINCT c->'ref') FROM jsonb_array_elements(value->'newCategories') c)<>jsonb_array_length(value->'newCategories') THEN RETURN false;END IF;
  FOR item IN SELECT jsonb_array_elements(value->'flows') LOOP
    IF NOT eb_private.fn_json_object_shape(item,ARRAY['ref','name','categoryId','newCategoryRef','cadence','amountBasis','amount','basis','history'])
      OR NOT eb_private.fn_json_integer_valid(item->'ref',1,9007199254740991)
      OR jsonb_typeof(item->'name') IS DISTINCT FROM 'string' OR btrim(item->>'name')=''
      OR NOT (item->'categoryId'='null'::jsonb OR eb_private.fn_json_uuid_valid(item->'categoryId'))
      OR NOT (item->'newCategoryRef'='null'::jsonb OR eb_private.fn_json_integer_valid(item->'newCategoryRef',1,9007199254740991))
      OR (item->'categoryId'='null'::jsonb)=(item->'newCategoryRef'='null'::jsonb)
      OR NOT COALESCE(item->>'cadence'=ANY(ARRAY['weekly','monthly','quarterly','yearly']),false)
      OR NOT COALESCE(item->>'amountBasis'=ANY(ARRAY['fixed','variable']),false)
      OR NOT eb_private.fn_json_integer_valid(item->'amount',0,9007199254740991)
      OR NOT eb_private.fn_receipt_proposal_basis_valid(item->'basis')
      OR NOT eb_private.fn_json_object_shape(item->'history',ARRAY['backdatedEvents','resolvedPeriods'])
      OR NOT eb_private.fn_json_integer_valid(item->'history'->'backdatedEvents',0,3)
      OR NOT eb_private.fn_json_integer_valid(item->'history'->'resolvedPeriods',0,3) THEN RETURN false;END IF;
    IF item->'newCategoryRef'<>'null'::jsonb AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(value->'newCategories') c
      WHERE c->'ref'=item->'newCategoryRef') THEN RETURN false;END IF;
  END LOOP;
  IF (SELECT count(DISTINCT f->'ref') FROM jsonb_array_elements(value->'flows') f)<>jsonb_array_length(value->'flows') THEN RETURN false;END IF;
  FOR item IN SELECT jsonb_array_elements(value->'rules') LOOP
    IF NOT eb_private.fn_json_object_shape(item,ARRAY['kind','key','name','existingFlowId','newFlowRef'])
      OR NOT COALESCE(item->>'kind'=ANY(ARRAY['merchant','product']),false)
      OR jsonb_typeof(item->'key') IS DISTINCT FROM 'string' OR btrim(item->>'key')=''
      OR jsonb_typeof(item->'name') IS DISTINCT FROM 'string' OR btrim(item->>'name')=''
      OR NOT (item->'existingFlowId'='null'::jsonb OR eb_private.fn_json_uuid_valid(item->'existingFlowId'))
      OR NOT (item->'newFlowRef'='null'::jsonb OR eb_private.fn_json_integer_valid(item->'newFlowRef',1,9007199254740991))
      OR (item->'existingFlowId'<>'null'::jsonb AND item->'newFlowRef'<>'null'::jsonb) THEN RETURN false;END IF;
    IF item->'newFlowRef'<>'null'::jsonb AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(value->'flows') f
      WHERE f->'ref'=item->'newFlowRef') THEN RETURN false;END IF;
  END LOOP;
  IF (SELECT count(DISTINCT jsonb_build_array(r->'kind',r->'key')) FROM jsonb_array_elements(value->'rules') r)<>jsonb_array_length(value->'rules') THEN RETURN false;END IF;
  FOREACH section IN ARRAY ARRAY['amountRevisions','obsoleteFlows'] LOOP
    keys:=ARRAY['flowId','flowName','categoryId','categoryName','scheduleId','cadence','currentAmount']||
      CASE WHEN section='amountRevisions' THEN ARRAY['proposedAmount','basis'] ELSE ARRAY['lastReceiptDate','quietPeriods'] END;
    FOR item IN SELECT jsonb_array_elements(value->'update'->section) LOOP
      IF NOT eb_private.fn_json_object_shape(item,keys)
        OR NOT COALESCE(item->>'cadence'=ANY(ARRAY['weekly','monthly','quarterly','yearly']),false)
        OR NOT eb_private.fn_json_integer_valid(item->'currentAmount',0,9007199254740991) THEN RETURN false;END IF;
      FOREACH field IN ARRAY ARRAY['flowId','categoryId','scheduleId'] LOOP
        IF NOT eb_private.fn_json_uuid_valid(item->field) THEN RETURN false;END IF;
      END LOOP;
      FOREACH field IN ARRAY ARRAY['flowName','categoryName'] LOOP
        IF jsonb_typeof(item->field) IS DISTINCT FROM 'string' OR btrim(item->>field)='' THEN RETURN false;END IF;
      END LOOP;
      IF section='amountRevisions' THEN
        IF NOT eb_private.fn_json_integer_valid(item->'proposedAmount',0,9007199254740991)
          OR NOT eb_private.fn_receipt_proposal_basis_valid(item->'basis') THEN RETURN false;END IF;
      ELSIF NOT eb_private.fn_json_date_valid(item->'lastReceiptDate')
        OR NOT eb_private.fn_json_integer_valid(item->'quietPeriods',0,9007199254740991) THEN RETURN false;END IF;
    END LOOP;
  END LOOP;
  IF (SELECT count(DISTINCT jsonb_build_array(u->'flowId',u->'scheduleId'))
    FROM jsonb_array_elements((value->'update'->'amountRevisions')||(value->'update'->'obsoleteFlows')) u)
    <>jsonb_array_length(value->'update'->'amountRevisions')+jsonb_array_length(value->'update'->'obsoleteFlows') THEN RETURN false;END IF;
  RETURN true;
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_receipt_proposal_valid(jsonb,bigint) FROM PUBLIC,anon,authenticated,service_role;

-- One reference inventory serves allocation and projection. STRICT avoids interpreting
-- unrelated row kinds when lateral evaluation is reordered; projection validates every proposal.
CREATE FUNCTION eb_private.fn_receipt_proposal_references(value jsonb,schema_version bigint)
RETURNS SETOF jsonb
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path=pg_catalog AS $function$
DECLARE item record;field record;section text;field_name text;entity_name text;
BEGIN
  IF NOT eb_private.fn_receipt_proposal_valid(value,schema_version) THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  FOR section IN SELECT unnest(ARRAY['newCategories','flows','rules']) LOOP
    FOR item IN SELECT v,ordinality-1 AS index FROM jsonb_array_elements(value->section) WITH ORDINALITY a(v,ordinality) LOOP
      field_name:=CASE section WHEN 'newCategories' THEN 'parentCategoryId' WHEN 'flows' THEN 'categoryId' ELSE 'existingFlowId' END;
      entity_name:=CASE WHEN section='rules' THEN 'flow' ELSE 'category' END;
      IF item.v->>field_name IS NOT NULL THEN
        RETURN NEXT jsonb_build_object('path',ARRAY[section,item.index::text,field_name],'entity',entity_name,'sourceId',item.v->field_name);
      END IF;
    END LOOP;
  END LOOP;
  FOREACH section IN ARRAY ARRAY['amountRevisions','obsoleteFlows'] LOOP
    FOR item IN SELECT v,ordinality-1 AS index FROM jsonb_array_elements(value->'update'->section) WITH ORDINALITY a(v,ordinality) LOOP
      FOR field IN SELECT * FROM (VALUES ('flowId','flow'),('categoryId','category'),('scheduleId','schedule')) f(name,kind) LOOP
        RETURN NEXT jsonb_build_object('path',ARRAY['update',section,item.index::text,field.name],'entity',field.kind,'sourceId',item.v->field.name);
      END LOOP;
    END LOOP;
  END LOOP;
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_receipt_proposal_references(jsonb,bigint) FROM PUBLIC,anon,authenticated,service_role;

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
  PERFORM eb_private.fn_portable_row_validate(kind,'budget',result::text);
  FOREACH selected_id IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(selected_id);END LOOP;
  RETURN result;
EXCEPTION WHEN data_exception OR check_violation THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_portable_restore_project_budget_row(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

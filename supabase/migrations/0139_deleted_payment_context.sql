-- Freeze open payment context before removing the definitions that supply it.
-- Callers hold the budget guard and affected transaction locks, and own their
-- single version advance and complete change receipt. This helper changes no balance.
CREATE FUNCTION eb_private.fn_archive_removed_payments(target_budget uuid,transaction_ids uuid[],written_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog
AS $function$
DECLARE occurrence record;context jsonb;definition jsonb;overrides jsonb;
  current_flow public.flows%ROWTYPE;source_snapshot jsonb;destination_snapshot jsonb;
  target_history uuid;changes jsonb:='[]'::jsonb;
BEGIN
  -- Existing closed snapshots remain authoritative and immutable. Already
  -- detached rows have no trustworthy live context and are never fabricated.
  FOR occurrence IN SELECT t.flow_id,t.live_schedule_id AS schedule_id,t.position,
      sum(CASE WHEN t.balance_state='applied' THEN t.amount::numeric ELSE 0 END) AS magnitude
    FROM public.transactions t JOIN public.schedules s ON s.budget_id=t.budget_id
      AND s.flow_id=t.flow_id AND s.id=t.live_schedule_id
    WHERE t.budget_id=target_budget AND t.id=ANY(transaction_ids) AND t.history_id IS NULL
      AND NOT EXISTS(SELECT 1 FROM public.history h WHERE h.budget_id=t.budget_id AND h.schedule_id=t.schedule_id AND h.position=t.position)
    GROUP BY t.flow_id,t.live_schedule_id,t.position ORDER BY t.flow_id,t.live_schedule_id,t.position LOOP
    IF occurrence.magnitude>9007199254740991 THEN RAISE EXCEPTION 'EB_AMOUNT_OVERFLOW' USING ERRCODE='22003';END IF;
    context:=eb_private.fn_open_occurrence_context(target_budget,occurrence.flow_id,occurrence.schedule_id,occurrence.position);
    definition:=eb_private.fn_schedule_definition(target_budget,occurrence.schedule_id)||jsonb_build_object('flowId',occurrence.flow_id);
    SELECT * INTO current_flow FROM public.flows WHERE budget_id=target_budget AND id=occurrence.flow_id;
    SELECT patch INTO overrides FROM public.occurrence_changes WHERE budget_id=target_budget
      AND schedule_id=occurrence.schedule_id AND position=occurrence.position;
    overrides:=COALESCE(overrides,'{}'::jsonb);
    SELECT jsonb_build_object('id',id,'name',name,'type',type,'iconName',icon_name) INTO source_snapshot
      FROM public.accounts WHERE budget_id=target_budget AND id=(context->>'accountId')::uuid;
    SELECT jsonb_build_object('id',id,'name',name,'type',type,'iconName',icon_name) INTO destination_snapshot
      FROM public.accounts WHERE budget_id=target_budget AND id=(context->>'transferToAccountId')::uuid;
    -- Fully detached archives cannot reopen an occurrence whose definition is
    -- being removed. Snapshots retain identities even when their resources survive.
    INSERT INTO public.history(budget_id,schedule_id,position,status,due_date,pay_on_date,name,description,amount,budgeted_amount,
      account_snapshot,category_snapshot,transfer_snapshot,schedule_snapshot,track_actuals,created_at,updated_at)
    VALUES(target_budget,occurrence.schedule_id,occurrence.position,'deleted',(context->>'dueDate')::date,
      COALESCE(overrides->>'payOnDate',context->>'dueDate')::date,COALESCE(overrides->>'name',current_flow.name),
      CASE WHEN overrides ? 'description' THEN overrides->>'description' ELSE current_flow.description END,
      CASE WHEN context->>'direction'='income' THEN occurrence.magnitude ELSE -occurrence.magnitude END,
      (definition->>'amount')::bigint,source_snapshot,eb_private.fn_category_snapshot(target_budget,(context->>'categoryId')::uuid),
      destination_snapshot,definition,false,written_at,written_at) RETURNING id INTO target_history;
    UPDATE public.transactions SET history_id=target_history WHERE budget_id=target_budget AND id=ANY(transaction_ids)
      AND flow_id=occurrence.flow_id AND live_schedule_id=occurrence.schedule_id AND position=occurrence.position AND history_id IS NULL;
    changes:=changes||jsonb_build_array(jsonb_build_object('kind','history','id',target_history,'version',1,'operation','upsert'));
  END LOOP;
  RETURN changes;
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_archive_removed_payments(uuid,uuid[],timestamptz) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_archive_removed_payments(uuid,uuid[],timestamptz) FROM %I',role_name);
  END LOOP;
END $privileges$;

CREATE OR REPLACE FUNCTION eb_private.fn_flow_schedule_remove(target_budget uuid,target_flow uuid,review jsonb,written_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog
AS $function$
DECLARE schedule_ids uuid[];change_ids uuid[];history_ids uuid[];transaction_ids uuid[];
  receipt_ids uuid[];posting_ids uuid[];target_set record;exhausted boolean;changes jsonb;
BEGIN
  IF COALESCE((SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id=target_budget),0)
    <>(review->>'expectedScopeRevision')::bigint THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
  SELECT ARRAY(SELECT (item->>'scheduleId')::uuid FROM jsonb_array_elements(review->'schedules') AS requested(item)) INTO schedule_ids;
  PERFORM 1 FROM public.schedules WHERE budget_id=target_budget AND flow_id=target_flow AND id=ANY(schedule_ids) ORDER BY id FOR UPDATE;
  IF (SELECT count(*) FROM public.schedules WHERE budget_id=target_budget AND flow_id=target_flow AND id=ANY(schedule_ids))<>cardinality(schedule_ids) THEN
    RAISE EXCEPTION 'EB_SCHEDULE_NOT_FOUND' USING ERRCODE='23503';END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(review->'schedules') AS requested(item)
    JOIN public.schedules s ON s.budget_id=target_budget AND s.flow_id=target_flow AND s.id=(item->>'scheduleId')::uuid
    WHERE s.version<>(item->>'expectedVersion')::bigint) THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
  SELECT ARRAY(SELECT id FROM public.occurrence_changes WHERE budget_id=target_budget AND schedule_id=ANY(schedule_ids)) INTO change_ids;
  SELECT ARRAY(SELECT id FROM public.history WHERE budget_id=target_budget AND
    (live_schedule_id=ANY(schedule_ids) OR change_id=ANY(change_ids))) INTO history_ids;
  SELECT ARRAY(SELECT id FROM public.transactions WHERE budget_id=target_budget AND live_schedule_id=ANY(schedule_ids)) INTO transaction_ids;
  SELECT ARRAY(SELECT id FROM public.receipts WHERE budget_id=target_budget AND live_schedule_id=ANY(schedule_ids)) INTO receipt_ids;
  SELECT ARRAY(SELECT id FROM public.receipt_postings WHERE budget_id=target_budget AND live_schedule_id=ANY(schedule_ids)) INTO posting_ids;
  FOR target_set IN SELECT * FROM (VALUES
    ('schedules',schedule_ids),('occurrence_changes',change_ids),('history',history_ids),
    ('transactions',transaction_ids),('receipts',receipt_ids),('receipt_postings',posting_ids)
  ) sets(table_name,ids) LOOP
    EXECUTE format('SELECT id FROM public.%I WHERE budget_id=$1 AND id=ANY($2) ORDER BY id FOR UPDATE',target_set.table_name)
      USING target_budget,target_set.ids;
    EXECUTE format('SELECT EXISTS(SELECT 1 FROM public.%I WHERE budget_id=$1 AND id=ANY($2) AND version=9007199254740991)',target_set.table_name)
      INTO exhausted USING target_budget,target_set.ids;
    IF exhausted THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
  END LOOP;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('kind',kind,'id',id,'version',version+1,'operation',operation) ORDER BY kind,id),'[]'::jsonb)
    INTO changes FROM (
      SELECT 'occurrence-change' AS kind,id,version,'delete' AS operation FROM public.occurrence_changes WHERE budget_id=target_budget AND id=ANY(change_ids)
      UNION ALL SELECT 'history',id,version,'upsert' FROM public.history WHERE budget_id=target_budget AND id=ANY(history_ids)
      UNION ALL SELECT 'transaction',id,version,'upsert' FROM public.transactions WHERE budget_id=target_budget AND id=ANY(transaction_ids)
    ) affected;
  changes:=changes||eb_private.fn_archive_removed_payments(target_budget,transaction_ids,written_at);
  UPDATE public.history SET live_schedule_id=NULL,
    change_id=CASE WHEN change_id=ANY(change_ids) THEN NULL ELSE change_id END,
    version=version+1,updated_at=written_at WHERE budget_id=target_budget AND id=ANY(history_ids);
  UPDATE public.transactions SET live_schedule_id=NULL,version=version+1,updated_at=written_at
    WHERE budget_id=target_budget AND id=ANY(transaction_ids);
  UPDATE public.receipts SET live_schedule_id=NULL,version=version+1,updated_at=written_at
    WHERE budget_id=target_budget AND id=ANY(receipt_ids);
  UPDATE public.receipt_postings SET live_schedule_id=NULL,version=version+1,updated_at=written_at
    WHERE budget_id=target_budget AND id=ANY(posting_ids);
  DELETE FROM public.schedule_positions WHERE budget_id=target_budget AND schedule_id=ANY(schedule_ids);
  DELETE FROM public.occurrence_changes WHERE budget_id=target_budget AND id=ANY(change_ids);
  DELETE FROM public.schedules WHERE budget_id=target_budget AND id=ANY(schedule_ids);
  -- Existing flow links, immutable occurrence keys, all financial contributions
  -- and source/receipt associations survive. Only changed live links gain versions.
  RETURN changes;
END $function$;

CREATE OR REPLACE FUNCTION eb_private.fn_flow_delete(request jsonb,actor uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog
AS $function$
DECLARE target_budget uuid:=(request->>'budgetId')::uuid; target_flow uuid:=(request->>'flowId')::uuid;
  replacement uuid:=(request#>>'{replacement,flowId}')::uuid; request_id uuid:=(request->>'requestId')::uuid;
  current_flow public.flows%ROWTYPE; replacement_flow public.flows%ROWTYPE;
  schedule_ids uuid[]; change_ids uuid[]; history_ids uuid[]; transaction_ids uuid[];
  receipt_ids uuid[]; posting_ids uuid[]; mapping_ids uuid[]; rule_ids uuid[];
  target_set record; exhausted boolean; changes jsonb:='[]'::jsonb; result jsonb; revision bigint;
  written_at timestamptz:=date_trunc('milliseconds',clock_timestamp());
BEGIN
  SELECT * INTO current_flow FROM public.flows WHERE budget_id=target_budget AND id=target_flow FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  IF current_flow.version<>(request->>'expectedVersion')::bigint
    OR COALESCE((SELECT s.revision FROM public.scope_revisions s WHERE s.kind='budget' AND s.id=target_budget),0)<>(request->>'expectedScopeRevision')::bigint THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001'; END IF;
  IF current_flow.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003'; END IF;
  IF replacement IS NOT NULL THEN
    SELECT * INTO replacement_flow FROM public.flows WHERE budget_id=target_budget AND id=replacement FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_FLOW_NOT_FOUND' USING ERRCODE='23503'; END IF;
    IF replacement_flow.version<>(request#>>'{replacement,expectedVersion}')::bigint THEN
      RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001'; END IF;
  END IF;
  SELECT ARRAY(SELECT id FROM public.schedules WHERE budget_id=target_budget AND flow_id=target_flow) INTO schedule_ids;
  SELECT ARRAY(SELECT id FROM public.occurrence_changes WHERE budget_id=target_budget AND flow_id=target_flow) INTO change_ids;
  -- Already detached marker history is preserved byte-for-byte. Only rows whose
  -- live references change acquire a new version; immutable occurrence keys stay.
  SELECT ARRAY(SELECT id FROM public.history WHERE budget_id=target_budget AND
    (flow_id=target_flow OR live_schedule_id=ANY(schedule_ids) OR change_id=ANY(change_ids))) INTO history_ids;
  SELECT ARRAY(SELECT id FROM public.transactions WHERE budget_id=target_budget AND
    (flow_id=target_flow OR live_schedule_id=ANY(schedule_ids))) INTO transaction_ids;
  SELECT ARRAY(SELECT id FROM public.receipts WHERE budget_id=target_budget AND live_schedule_id=ANY(schedule_ids)) INTO receipt_ids;
  SELECT ARRAY(SELECT id FROM public.receipt_postings WHERE budget_id=target_budget AND
    (flow_id=target_flow OR live_schedule_id=ANY(schedule_ids))) INTO posting_ids;
  SELECT ARRAY(SELECT id FROM public.product_mappings WHERE budget_id=target_budget AND flow_id=target_flow) INTO mapping_ids;
  SELECT ARRAY(SELECT id FROM public.receipt_sync_rules WHERE budget_id=target_budget AND flow_id=target_flow) INTO rule_ids;
  FOR target_set IN SELECT * FROM (VALUES
    ('schedules',schedule_ids),('occurrence_changes',change_ids),('history',history_ids),('transactions',transaction_ids),
    ('receipts',receipt_ids),('receipt_postings',posting_ids),('product_mappings',mapping_ids),('receipt_sync_rules',rule_ids)
  ) sets(table_name,ids) LOOP
    EXECUTE format('SELECT id FROM public.%I WHERE budget_id=$1 AND id=ANY($2) ORDER BY id FOR UPDATE',target_set.table_name)
      USING target_budget,target_set.ids;
    EXECUTE format('SELECT EXISTS(SELECT 1 FROM public.%I WHERE budget_id=$1 AND id=ANY($2) AND version=9007199254740991)',target_set.table_name)
      INTO exhausted USING target_budget,target_set.ids;
    IF exhausted THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003'; END IF;
  END LOOP;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('kind',kind,'id',id,'version',version+1,'operation',operation) ORDER BY kind,id),'[]'::jsonb)
    INTO changes FROM (
      SELECT 'occurrence-change' AS kind,id,version,'delete' AS operation FROM public.occurrence_changes WHERE budget_id=target_budget AND id=ANY(change_ids)
      UNION ALL SELECT 'history',id,version,'upsert' FROM public.history WHERE budget_id=target_budget AND id=ANY(history_ids)
      UNION ALL SELECT 'transaction',id,version,'upsert' FROM public.transactions WHERE budget_id=target_budget AND id=ANY(transaction_ids)
    ) affected;
  changes:=changes||eb_private.fn_archive_removed_payments(target_budget,transaction_ids,written_at);
  UPDATE public.history SET
    flow_id=CASE WHEN flow_id=target_flow THEN NULL ELSE flow_id END,
    live_schedule_id=CASE WHEN live_schedule_id=ANY(schedule_ids) THEN NULL ELSE live_schedule_id END,
    change_id=CASE WHEN change_id=ANY(change_ids) THEN NULL ELSE change_id END,
    version=version+1,updated_at=written_at WHERE budget_id=target_budget AND id=ANY(history_ids);
  UPDATE public.transactions SET
    flow_id=CASE WHEN flow_id=target_flow THEN NULL ELSE flow_id END,
    live_schedule_id=CASE WHEN live_schedule_id=ANY(schedule_ids) THEN NULL ELSE live_schedule_id END,
    version=version+1,updated_at=written_at WHERE budget_id=target_budget AND id=ANY(transaction_ids);
  UPDATE public.receipts SET live_schedule_id=NULL,version=version+1,updated_at=written_at
    WHERE budget_id=target_budget AND id=ANY(receipt_ids);
  UPDATE public.receipt_postings SET
    flow_id=CASE WHEN flow_id=target_flow THEN NULL ELSE flow_id END,
    live_schedule_id=CASE WHEN live_schedule_id=ANY(schedule_ids) THEN NULL ELSE live_schedule_id END,
    version=version+1,updated_at=written_at WHERE budget_id=target_budget AND id=ANY(posting_ids);
  IF replacement IS NULL THEN
    DELETE FROM public.product_mappings WHERE budget_id=target_budget AND id=ANY(mapping_ids);
  ELSE
    UPDATE public.product_mappings SET flow_id=replacement,version=version+1,updated_at=written_at
      WHERE budget_id=target_budget AND id=ANY(mapping_ids);
  END IF;
  DELETE FROM public.receipt_sync_rules WHERE budget_id=target_budget AND id=ANY(rule_ids);
  DELETE FROM public.schedule_positions WHERE budget_id=target_budget AND schedule_id=ANY(schedule_ids);
  DELETE FROM public.occurrence_changes WHERE budget_id=target_budget AND id=ANY(change_ids);
  DELETE FROM public.schedules WHERE budget_id=target_budget AND id=ANY(schedule_ids);
  DELETE FROM public.flows WHERE budget_id=target_budget AND id=target_flow;
  -- Deletion changes no financial contribution, source identity or immutable
  -- history field. Schedules belong to the flow aggregate; one budget invalidation
  -- also covers receipt and mapping consumers without unsupported event kinds.
  changes:=changes||jsonb_build_array(
    jsonb_build_object('kind','flow','id',target_flow,'version',current_flow.version+1,'operation','delete'),
    jsonb_build_object('kind','budget','id',target_budget,'version',(SELECT version FROM public.budgets WHERE id=target_budget),'operation','invalidate'));
  revision:=eb_private.fn_record_budget_entity_changes(target_budget,changes,request_id);
  result:=jsonb_build_object('requestId',request_id,'scopeRevision',revision,'entities','[]'::jsonb,'deleted',jsonb_build_array(
    jsonb_build_object('kind','flow','id',target_flow,'budgetId',target_budget,'version',current_flow.version+1)));
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,request_id,'budget',target_budget,'flow.delete',encode(sha256(convert_to(request::text,'UTF8')),'hex'),result,revision,written_at);
  RETURN result;
END $function$;

CREATE OR REPLACE FUNCTION eb_private.fn_account_delete(request jsonb,actor uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog
AS $function$
DECLARE target_budget uuid:=(request->>'budgetId')::uuid; target_account uuid:=(request->>'accountId')::uuid;
  replacement uuid:=(request#>>'{replacement,accountId}')::uuid; request_id uuid:=(request->>'requestId')::uuid;
  current_account public.accounts%ROWTYPE; replacement_account public.accounts%ROWTYPE;
  affected_flows uuid[]; affected_schedules uuid[]; change_ids uuid[]; history_ids uuid[]; transaction_ids uuid[];
  receipt_ids uuid[]; posting_ids uuid[]; batch_ids uuid[]; bank_transaction_ids uuid[];
  impact jsonb; target_set record; exhausted boolean; payment record; context jsonb; replacement_delta numeric:=0;
  changes jsonb:='[]'::jsonb; entities jsonb:='[]'::jsonb; result jsonb; revision bigint;
  written_at timestamptz:=date_trunc('milliseconds',clock_timestamp());
BEGIN
  SELECT * INTO current_account FROM public.accounts WHERE budget_id=target_budget AND id=target_account;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  IF current_account.bank_account_id IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM public.budget_access WHERE budget_id=target_budget AND user_id=actor AND role='owner') THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  IF current_account.version<>(request->>'expectedVersion')::bigint
    OR COALESCE((SELECT s.revision FROM public.scope_revisions s WHERE s.kind='budget' AND s.id=target_budget),0)<>(request->>'expectedScopeRevision')::bigint THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001'; END IF;
  IF current_account.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003'; END IF;
  IF replacement IS NOT NULL THEN
    SELECT * INTO replacement_account FROM public.accounts WHERE budget_id=target_budget AND id=replacement;
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_ACCOUNT_NOT_FOUND' USING ERRCODE='23503'; END IF;
    IF replacement_account.version<>(request#>>'{replacement,expectedVersion}')::bigint THEN
      RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001'; END IF;
    impact:=public.fn_account_deletion_read(jsonb_build_object('budgetId',target_budget,'accountId',target_account));
    IF EXISTS(SELECT 1 FROM jsonb_array_elements(impact->'replacements') entry
      WHERE entry#>>'{account,id}'=replacement::text AND (entry->>'blockedByTransfer')::boolean) THEN
      RAISE EXCEPTION 'EB_TRANSFER_ACCOUNT' USING ERRCODE='23514'; END IF;
  END IF;
  SELECT ARRAY(SELECT eb_private.fn_account_affected_flows(target_budget,target_account)) INTO affected_flows;
  SELECT ARRAY(SELECT id FROM public.schedules WHERE budget_id=target_budget AND flow_id=ANY(affected_flows)) INTO affected_schedules;
  SELECT ARRAY(SELECT id FROM public.occurrence_changes WHERE budget_id=target_budget AND flow_id=ANY(affected_flows)
    AND (replacement IS NULL OR patch->>'accountId'=target_account::text OR patch->>'transferToAccountId'=target_account::text)) INTO change_ids;
  SELECT ARRAY(SELECT id FROM public.history WHERE budget_id=target_budget AND
    (account_id=target_account OR transfer_to_account_id=target_account OR (replacement IS NULL AND
      (flow_id=ANY(affected_flows) OR live_schedule_id=ANY(affected_schedules) OR change_id=ANY(change_ids))))) INTO history_ids;
  SELECT ARRAY(SELECT id FROM public.transactions WHERE budget_id=target_budget AND replacement IS NULL AND
    (flow_id=ANY(affected_flows) OR live_schedule_id=ANY(affected_schedules))) INTO transaction_ids;
  SELECT ARRAY(SELECT id FROM public.receipts WHERE budget_id=target_budget AND
    (paid_from_account_id=target_account OR (replacement IS NULL AND live_schedule_id=ANY(affected_schedules)))) INTO receipt_ids;
  SELECT ARRAY(SELECT id FROM public.receipt_postings WHERE budget_id=target_budget AND replacement IS NULL AND
    (flow_id=ANY(affected_flows) OR live_schedule_id=ANY(affected_schedules))) INTO posting_ids;
  SELECT ARRAY(SELECT id FROM public.import_batches WHERE budget_id=target_budget AND account_id=target_account) INTO batch_ids;
  SELECT ARRAY(SELECT id FROM public.bank_transactions WHERE budget_id=target_budget AND account_id=target_account) INTO bank_transaction_ids;

  -- All collections share the budget guard. Lock each affected set in stable order,
  -- and refuse version exhaustion before any mutation or dependent FK action.
  FOR target_set IN SELECT * FROM (VALUES
    ('flows',affected_flows),('occurrence_changes',change_ids),('history',history_ids),('transactions',transaction_ids),
    ('receipts',receipt_ids),('receipt_postings',posting_ids),('import_batches',batch_ids),('bank_transactions',bank_transaction_ids)
  ) sets(table_name,ids) LOOP
    EXECUTE format('SELECT id FROM public.%I WHERE budget_id=$1 AND id=ANY($2) ORDER BY id FOR UPDATE',target_set.table_name)
      USING target_budget,target_set.ids;
    EXECUTE format('SELECT EXISTS(SELECT 1 FROM public.%I WHERE budget_id=$1 AND id=ANY($2) AND version=9007199254740991)',target_set.table_name)
      INTO exhausted USING target_budget,target_set.ids;
    IF exhausted THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003'; END IF;
  END LOOP;
  PERFORM 1 FROM public.accounts WHERE budget_id=target_budget AND (id=target_account OR id=replacement) ORDER BY id FOR UPDATE;

  IF replacement IS NOT NULL THEN
    -- Only live, applied, unarchived payments acquire a different future reversal
    -- account. Move their stored financial contribution, not the opening balance
    -- or immutable archived history. Detached and unapplied rows remain inert here.
    FOR payment IN SELECT t.flow_id,t.live_schedule_id,t.position,sum(t.amount::numeric) AS magnitude
      FROM public.transactions t JOIN public.schedules s ON s.budget_id=t.budget_id AND s.flow_id=t.flow_id AND s.id=t.live_schedule_id
      WHERE t.budget_id=target_budget AND t.flow_id=ANY(affected_flows) AND t.history_id IS NULL AND t.balance_state='applied'
      GROUP BY t.flow_id,t.live_schedule_id,t.position ORDER BY t.flow_id,t.live_schedule_id,t.position LOOP
      IF payment.magnitude>9007199254740991 THEN RAISE EXCEPTION 'EB_AMOUNT_OVERFLOW' USING ERRCODE='22003'; END IF;
      context:=eb_private.fn_open_occurrence_context(target_budget,payment.flow_id,payment.live_schedule_id,payment.position);
      IF context->>'accountId'=target_account::text THEN
        replacement_delta:=replacement_delta+CASE WHEN context->>'direction'='income' THEN payment.magnitude ELSE -payment.magnitude END;
      ELSIF context->>'transferToAccountId'=target_account::text THEN
        replacement_delta:=replacement_delta+payment.magnitude;
      END IF;
    END LOOP;
  END IF;

  SELECT COALESCE(jsonb_agg(item ORDER BY kind,id),'[]'::jsonb) INTO changes FROM (
    SELECT 'flow' AS kind,id,jsonb_build_object('kind','flow','id',id,'version',version+1,'operation',CASE WHEN replacement IS NULL THEN 'delete' ELSE 'upsert' END) AS item
      FROM public.flows WHERE budget_id=target_budget AND id=ANY(affected_flows)
    UNION ALL SELECT 'occurrence-change',id,jsonb_build_object('kind','occurrence-change','id',id,'version',version+1,'operation',CASE WHEN replacement IS NULL THEN 'delete' ELSE 'upsert' END)
      FROM public.occurrence_changes WHERE budget_id=target_budget AND id=ANY(change_ids)
    UNION ALL SELECT 'history',id,jsonb_build_object('kind','history','id',id,'version',version+1,'operation','upsert')
      FROM public.history WHERE budget_id=target_budget AND id=ANY(history_ids)
    UNION ALL SELECT 'transaction',id,jsonb_build_object('kind','transaction','id',id,'version',version+1,'operation','upsert')
      FROM public.transactions WHERE budget_id=target_budget AND id=ANY(transaction_ids)
  ) affected;

  changes:=changes||eb_private.fn_archive_removed_payments(target_budget,transaction_ids,written_at);
  UPDATE public.history SET
    account_id=CASE WHEN account_id=target_account THEN NULL ELSE account_id END,
    transfer_to_account_id=CASE WHEN transfer_to_account_id=target_account THEN NULL ELSE transfer_to_account_id END,
    flow_id=CASE WHEN replacement IS NULL AND flow_id=ANY(affected_flows) THEN NULL ELSE flow_id END,
    live_schedule_id=CASE WHEN replacement IS NULL AND live_schedule_id=ANY(affected_schedules) THEN NULL ELSE live_schedule_id END,
    change_id=CASE WHEN replacement IS NULL AND change_id=ANY(change_ids) THEN NULL ELSE change_id END,
    version=version+1,updated_at=written_at WHERE budget_id=target_budget AND id=ANY(history_ids);
  UPDATE public.transactions SET
    flow_id=CASE WHEN flow_id=ANY(affected_flows) THEN NULL ELSE flow_id END,
    live_schedule_id=CASE WHEN live_schedule_id=ANY(affected_schedules) THEN NULL ELSE live_schedule_id END,
    version=version+1,updated_at=written_at WHERE budget_id=target_budget AND id=ANY(transaction_ids);
  UPDATE public.receipts SET
    paid_from_account_id=CASE WHEN paid_from_account_id=target_account THEN NULL ELSE paid_from_account_id END,
    live_schedule_id=CASE WHEN replacement IS NULL AND live_schedule_id=ANY(affected_schedules) THEN NULL ELSE live_schedule_id END,
    version=version+1,updated_at=written_at WHERE budget_id=target_budget AND id=ANY(receipt_ids);
  UPDATE public.receipt_postings SET
    flow_id=CASE WHEN flow_id=ANY(affected_flows) THEN NULL ELSE flow_id END,
    live_schedule_id=CASE WHEN live_schedule_id=ANY(affected_schedules) THEN NULL ELSE live_schedule_id END,
    version=version+1,updated_at=written_at WHERE budget_id=target_budget AND id=ANY(posting_ids);
  UPDATE public.import_batches SET account_id=NULL,
    state=CASE WHEN state IN ('pending','review','committing') THEN 'cancelled' ELSE state END,
    version=version+1,updated_at=written_at WHERE budget_id=target_budget AND id=ANY(batch_ids);
  UPDATE public.bank_transactions SET account_id=NULL,version=version+1,updated_at=written_at
    WHERE budget_id=target_budget AND id=ANY(bank_transaction_ids);
  UPDATE public.source_identities SET account_id=NULL WHERE budget_id=target_budget AND account_id=target_account;

  IF replacement IS NULL THEN
    DELETE FROM public.schedule_positions WHERE budget_id=target_budget AND schedule_id=ANY(affected_schedules);
    DELETE FROM public.occurrence_changes WHERE budget_id=target_budget AND id=ANY(change_ids);
    DELETE FROM public.product_mappings WHERE budget_id=target_budget AND flow_id=ANY(affected_flows);
    DELETE FROM public.receipt_sync_rules WHERE budget_id=target_budget AND flow_id=ANY(affected_flows);
    DELETE FROM public.schedules WHERE budget_id=target_budget AND id=ANY(affected_schedules);
    DELETE FROM public.flows WHERE budget_id=target_budget AND id=ANY(affected_flows);
  ELSE
    UPDATE public.occurrence_changes SET patch=patch
      || CASE WHEN patch->>'accountId'=target_account::text THEN jsonb_build_object('accountId',replacement) ELSE '{}'::jsonb END
      || CASE WHEN patch->>'transferToAccountId'=target_account::text THEN jsonb_build_object('transferToAccountId',replacement) ELSE '{}'::jsonb END,
      version=version+1,updated_at=written_at WHERE budget_id=target_budget AND id=ANY(change_ids);
    UPDATE public.flows SET account_id=CASE WHEN account_id=target_account THEN replacement ELSE account_id END,
      transfer_to_account_id=CASE WHEN transfer_to_account_id=target_account THEN replacement ELSE transfer_to_account_id END,
      version=version+1,updated_at=written_at WHERE budget_id=target_budget AND id=ANY(affected_flows);
  END IF;
  DELETE FROM public.accounts WHERE budget_id=target_budget AND id=target_account;
  IF replacement IS NOT NULL THEN
    entities:=eb_private.fn_apply_account_deltas(target_budget,jsonb_build_array(jsonb_build_object('accountId',replacement,'delta',replacement_delta)),actor,written_at);
  ELSE PERFORM eb_private.fn_account_totals(target_budget); END IF;

  changes:=changes || jsonb_build_array(
    jsonb_build_object('kind','account','id',target_account,'version',current_account.version+1,'operation','delete'),
    -- One scope invalidation covers bank/receipt/source/mapping consumers as well as
    -- complete financial entry, including dependencies without independent versions.
    jsonb_build_object('kind','budget','id',target_budget,'version',(SELECT version FROM public.budgets WHERE id=target_budget),'operation','invalidate')
  ) || COALESCE((SELECT jsonb_agg(jsonb_build_object('kind','account','id',entry#>'{entity,id}','version',entry#>'{entity,version}','operation','upsert'))
    FROM jsonb_array_elements(entities) entry),'[]'::jsonb);
  revision:=eb_private.fn_record_budget_entity_changes(target_budget,changes,request_id);
  result:=jsonb_build_object('requestId',request_id,'scopeRevision',revision,'entities',entities,'deleted',jsonb_build_array(
    jsonb_build_object('kind','account','id',target_account,'budgetId',target_budget,'version',current_account.version+1,'bankAccountId',current_account.bank_account_id)));
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,request_id,'budget',target_budget,'account.delete',encode(sha256(convert_to(request::text,'UTF8')),'hex'),result,revision,written_at);
  RETURN result;
END $function$;

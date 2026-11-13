-- Explicit History removal preserves financial effects and closed ordinals.
CREATE FUNCTION eb_private.fn_history_delete_input(request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $function$
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['command','requestId','budgetId','historyId','expectedVersion','expectedScopeRevision'])
    OR request->>'command' IS DISTINCT FROM 'history.delete'
    OR NOT eb_private.fn_json_uuid_valid(request->'requestId')
    OR NOT eb_private.fn_json_uuid_valid(request->'budgetId')
    OR NOT eb_private.fn_json_uuid_valid(request->'historyId')
    OR NOT eb_private.fn_json_integer_valid(request->'expectedVersion',1,9007199254740990)
    OR NOT eb_private.fn_json_integer_valid(request->'expectedScopeRevision',0,9007199254740990) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  RETURN request || jsonb_build_object('expectedVersion',(request->>'expectedVersion')::numeric::bigint,
    'expectedScopeRevision',(request->>'expectedScopeRevision')::numeric::bigint);
END $function$;

CREATE FUNCTION public.fn_history_delete(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid; normalized jsonb; target_budget uuid; target_history uuid; mutation_request_id uuid;
  fingerprint text; prior public.mutation_receipts%ROWTYPE; archived public.history%ROWTYPE;
  current_schedule public.schedules%ROWTYPE; current_flow public.flows%ROWTYPE;
  transaction_ids uuid[]; changes jsonb:='[]'::jsonb; revision bigint; result jsonb; written_at timestamptz;
BEGIN
  actor:=eb_private.fn_require_mutation_actor(); normalized:=eb_private.fn_history_delete_input(request);
  target_budget:=(normalized->>'budgetId')::uuid; target_history:=(normalized->>'historyId')::uuid;
  mutation_request_id:=(normalized->>'requestId')::uuid;
  IF NOT EXISTS(SELECT 1 FROM public.budget_access WHERE budget_id=target_budget AND user_id=actor AND role IN ('edit','owner')) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  PERFORM eb_private.fn_lock_budget(target_budget);
  IF NOT EXISTS(SELECT 1 FROM public.budget_access WHERE budget_id=target_budget AND user_id=actor AND role IN ('edit','owner')) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  fingerprint:=encode(sha256(convert_to(normalized::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.mutation_receipts r WHERE r.actor_id=actor AND r.request_id=mutation_request_id;
  IF FOUND THEN
    IF prior.command<>'history.delete' OR prior.input_sha256<>fingerprint THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023'; END IF;
    RETURN prior.result;
  END IF;
  SELECT * INTO archived FROM public.history WHERE budget_id=target_budget AND id=target_history FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_HISTORY_NOT_FOUND' USING ERRCODE='23503'; END IF;
  IF archived.version<>(normalized->>'expectedVersion')::bigint
    OR COALESCE((SELECT s.revision FROM public.scope_revisions s WHERE s.kind='budget' AND s.id=target_budget),0)
      <>(normalized->>'expectedScopeRevision')::bigint THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001'; END IF;

  -- Use the stable original schedule even when a timing reset detached its live link.
  SELECT * INTO current_schedule FROM public.schedules WHERE budget_id=target_budget AND id=archived.schedule_id FOR UPDATE;
  IF FOUND THEN
    SELECT * INTO current_flow FROM public.flows WHERE budget_id=target_budget AND id=current_schedule.flow_id FOR UPDATE;
    IF current_schedule.version=9007199254740991 OR current_flow.version=9007199254740991 THEN
      RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003'; END IF;
  END IF;
  PERFORM 1 FROM public.transactions WHERE budget_id=target_budget AND history_id=target_history ORDER BY id FOR UPDATE;
  SELECT COALESCE(array_agg(id ORDER BY id),'{}'::uuid[]) INTO transaction_ids
    FROM public.transactions WHERE budget_id=target_budget AND history_id=target_history;
  IF EXISTS(SELECT 1 FROM public.transactions t WHERE t.budget_id=target_budget AND t.id=ANY(transaction_ids)
      AND (t.source<>'manual' OR t.balance_state<>'applied' OR t.source_identity IS NOT NULL OR t.receipt_id IS NOT NULL
        OR t.flow_id IS DISTINCT FROM archived.flow_id OR t.live_schedule_id IS DISTINCT FROM archived.live_schedule_id
        OR t.schedule_id<>archived.schedule_id OR t.position<>archived.position))
    OR EXISTS(SELECT 1 FROM public.transactions t WHERE t.budget_id=target_budget AND t.schedule_id=archived.schedule_id AND t.position=archived.position
      AND t.history_id IS DISTINCT FROM target_history AND (t.flow_id IS NOT NULL OR t.live_schedule_id IS NOT NULL))
    OR EXISTS(SELECT 1 FROM public.receipts r WHERE r.budget_id=target_budget AND (r.history_id=target_history
      OR (r.schedule_id=archived.schedule_id AND r.position=archived.position)))
    OR EXISTS(SELECT 1 FROM public.receipt_postings p WHERE p.budget_id=target_budget AND (p.transaction_id=ANY(transaction_ids)
      OR (p.schedule_id=archived.schedule_id AND p.position=archived.position)))
    OR EXISTS(SELECT 1 FROM public.source_identities s WHERE s.budget_id=target_budget AND s.transaction_id=ANY(transaction_ids))
    OR EXISTS(SELECT 1 FROM public.bank_transactions b WHERE b.budget_id=target_budget AND b.matched_transaction_id=ANY(transaction_ids))
    OR EXISTS(SELECT 1 FROM public.schedule_positions p WHERE p.budget_id=target_budget AND p.schedule_id=archived.schedule_id AND p.position=archived.position
      AND (p.history_id IS DISTINCT FROM target_history OR p.state<>archived.status)) THEN
    RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE='23503'; END IF;
  IF EXISTS(SELECT 1 FROM public.transactions WHERE budget_id=target_budget AND id=ANY(transaction_ids) AND version=9007199254740991) THEN
    RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003'; END IF;

  written_at:=date_trunc('milliseconds',clock_timestamp());
  -- Clear every live/archive owner so later reference cleanup cannot re-open or
  -- re-archive the preserved actual payments. Their stable occurrence keys remain.
  UPDATE public.transactions SET flow_id=NULL,live_schedule_id=NULL,history_id=NULL,version=version+1,updated_at=written_at
    WHERE budget_id=target_budget AND id=ANY(transaction_ids);
  -- Replace the owned marker within this transaction. Removing its old FK before
  -- History and inserting its closed replacement afterward also works when the
  -- caller has made deferred constraints immediate. No open state is committed.
  DELETE FROM public.schedule_positions WHERE budget_id=target_budget AND history_id=target_history;
  DELETE FROM public.history WHERE budget_id=target_budget AND id=target_history;
  IF current_schedule.id IS NOT NULL THEN
    INSERT INTO public.schedule_positions(budget_id,schedule_id,position,state,history_id)
      VALUES(target_budget,archived.schedule_id,archived.position,archived.status,NULL);
    UPDATE public.schedules SET version=version+1,updated_at=written_at WHERE budget_id=target_budget AND id=current_schedule.id;
    UPDATE public.flows SET version=version+1,updated_at=written_at WHERE budget_id=target_budget AND id=current_flow.id;
    changes:=jsonb_build_array(jsonb_build_object('kind','flow','id',current_flow.id,'version',current_flow.version+1,'operation','upsert'));
  END IF;
  SELECT changes||COALESCE(jsonb_agg(jsonb_build_object('kind','transaction','id',t.id,'version',t.version,'operation','upsert') ORDER BY t.id),'[]'::jsonb)
    INTO changes FROM public.transactions t WHERE t.budget_id=target_budget AND t.id=ANY(transaction_ids);
  changes:=changes||jsonb_build_array(
    jsonb_build_object('kind','history','id',target_history,'version',archived.version+1,'operation','delete'),
    jsonb_build_object('kind','budget','id',target_budget,'version',(SELECT version FROM public.budgets WHERE id=target_budget),'operation','invalidate'));
  revision:=eb_private.fn_record_budget_entity_changes(target_budget,changes,mutation_request_id);
  result:=jsonb_build_object('requestId',mutation_request_id,'scopeRevision',revision,'entities','[]'::jsonb,
    'deleted',jsonb_build_array(jsonb_build_object('kind','history','id',target_history,'budgetId',target_budget,'version',archived.version+1)));
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,mutation_request_id,'budget',target_budget,'history.delete',fingerprint,result,revision,written_at);
  RETURN result;
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_history_delete_input(jsonb),public.fn_history_delete(jsonb) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_history_delete_input(jsonb),public.fn_history_delete(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM eb_private.installation WHERE mode='local') THEN GRANT EXECUTE ON FUNCTION public.fn_history_delete(jsonb) TO eb_local_app;
  ELSE GRANT EXECUTE ON FUNCTION public.fn_history_delete(jsonb) TO authenticated;END IF;
END $privileges$;

-- Shared admission for later definition changes. Unknown detached payments do
-- not become trustworthy merely because their old History is absent.
CREATE FUNCTION eb_private.fn_removed_history_payment(target_budget uuid,target_transaction uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $function$
  SELECT EXISTS(SELECT 1 FROM public.transactions t JOIN public.schedule_positions p
    ON p.budget_id=t.budget_id AND p.schedule_id=t.schedule_id AND p.position=t.position
    WHERE t.budget_id=target_budget AND t.id=target_transaction AND p.history_id IS NULL
      AND t.flow_id IS NULL AND t.live_schedule_id IS NULL AND t.history_id IS NULL
      AND t.source='manual' AND t.balance_state='applied' AND t.source_identity IS NULL AND t.receipt_id IS NULL)
$function$;
REVOKE ALL ON FUNCTION eb_private.fn_removed_history_payment(uuid,uuid) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_removed_history_payment(uuid,uuid) FROM %I',role_name);
  END LOOP;
END $privileges$;

CREATE OR REPLACE FUNCTION eb_private.fn_flow_schedule_timing(target_budget uuid,target_flow uuid,review jsonb,definitions jsonb,written_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog
AS $function$
DECLARE entry jsonb;target_schedule uuid;stored public.schedules%ROWTYPE;definition jsonb;proposed jsonb;
  timing_change jsonb;unaffected_through bigint;change_ids uuid[];history_ids uuid[];transaction_ids uuid[];
  receipt_ids uuid[];posting_ids uuid[];target_set record;exhausted boolean;changes jsonb:='[]'::jsonb;affected_changes jsonb;
BEGIN
  IF COALESCE((SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id=target_budget),0)
    <>(review->>'expectedScopeRevision')::bigint THEN RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
  FOR entry IN SELECT value FROM jsonb_array_elements(review->'schedules') ORDER BY value->>'scheduleId' LOOP
    target_schedule:=(entry->>'scheduleId')::uuid;
    SELECT * INTO stored FROM public.schedules WHERE budget_id=target_budget AND flow_id=target_flow AND id=target_schedule FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_SCHEDULE_NOT_FOUND' USING ERRCODE='23503';END IF;
    IF stored.version<>(entry->>'expectedVersion')::bigint THEN RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
    IF stored.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
    definition:=eb_private.fn_schedule_definition(target_budget,target_schedule);
    SELECT value INTO proposed FROM jsonb_array_elements(definitions) WHERE value->>'id'=target_schedule::text;
    IF proposed->'timing' IS DISTINCT FROM entry->'timing' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    IF definition->'timing'=entry->'timing' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    -- The public writer checks amount and timing eligibility independently before cleanup.
    timing_change:=eb_private.fn_schedule_timing_change(definition->'timing',entry->'timing');
    unaffected_through:=CASE timing_change->>'kind' WHEN 'reset' THEN 0
      WHEN 'truncate' THEN (timing_change->>'lastKeptPosition')::bigint ELSE 9007199254740991 END;
    -- Legacy detached payments without an archive have no trustworthy old context.
    -- Keep their existing refusal rather than fabricating a historical snapshot.
    IF EXISTS(SELECT 1 FROM public.transactions t WHERE t.budget_id=target_budget AND t.schedule_id=target_schedule
      AND (t.live_schedule_id IS NULL OR t.flow_id IS DISTINCT FROM target_flow)
      AND NOT EXISTS(SELECT 1 FROM public.history h WHERE h.budget_id=t.budget_id AND h.schedule_id=t.schedule_id AND h.position=t.position)
      AND NOT eb_private.fn_removed_history_payment(t.budget_id,t.id)) THEN
      RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE='23503';END IF;
    SELECT ARRAY(SELECT id FROM public.occurrence_changes WHERE budget_id=target_budget AND schedule_id=target_schedule AND position>unaffected_through) INTO change_ids;
    SELECT ARRAY(SELECT id FROM public.history WHERE budget_id=target_budget AND schedule_id=target_schedule
      AND position>unaffected_through AND (live_schedule_id IS NOT NULL OR change_id=ANY(change_ids))) INTO history_ids;
    SELECT ARRAY(SELECT id FROM public.transactions WHERE budget_id=target_budget AND live_schedule_id=target_schedule AND position>unaffected_through) INTO transaction_ids;
    SELECT ARRAY(SELECT id FROM public.receipts WHERE budget_id=target_budget AND live_schedule_id=target_schedule AND position>unaffected_through) INTO receipt_ids;
    SELECT ARRAY(SELECT id FROM public.receipt_postings WHERE budget_id=target_budget AND live_schedule_id=target_schedule AND position>unaffected_through) INTO posting_ids;
    FOR target_set IN SELECT * FROM (VALUES
      ('occurrence_changes',change_ids),('history',history_ids),('transactions',transaction_ids),
      ('receipts',receipt_ids),('receipt_postings',posting_ids)
    ) sets(table_name,ids) LOOP
      EXECUTE format('SELECT id FROM public.%I WHERE budget_id=$1 AND id=ANY($2) ORDER BY id FOR UPDATE',target_set.table_name)
        USING target_budget,target_set.ids;
      EXECUTE format('SELECT EXISTS(SELECT 1 FROM public.%I WHERE budget_id=$1 AND id=ANY($2) AND version=9007199254740991)',target_set.table_name)
        INTO exhausted USING target_budget,target_set.ids;
      IF exhausted THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
    END LOOP;
    SELECT COALESCE(jsonb_agg(jsonb_build_object('kind',kind,'id',id,'version',version+1,'operation',operation) ORDER BY kind,id),'[]'::jsonb)
      INTO affected_changes FROM (
        SELECT 'occurrence-change' AS kind,id,version,'delete' AS operation FROM public.occurrence_changes WHERE budget_id=target_budget AND id=ANY(change_ids)
        UNION ALL SELECT 'history',id,version,'upsert' FROM public.history WHERE budget_id=target_budget AND id=ANY(history_ids)
        UNION ALL SELECT 'transaction',id,version,'upsert' FROM public.transactions WHERE budget_id=target_budget AND id=ANY(transaction_ids)
      ) affected;
    changes:=changes||affected_changes||eb_private.fn_archive_removed_payments(target_budget,transaction_ids,written_at);
    UPDATE public.history SET live_schedule_id=NULL,
      change_id=CASE WHEN change_id=ANY(change_ids) THEN NULL ELSE change_id END,
      version=version+1,updated_at=written_at WHERE budget_id=target_budget AND id=ANY(history_ids);
    UPDATE public.transactions SET live_schedule_id=NULL,version=version+1,updated_at=written_at
      WHERE budget_id=target_budget AND id=ANY(transaction_ids);
    UPDATE public.receipts SET live_schedule_id=NULL,version=version+1,updated_at=written_at
      WHERE budget_id=target_budget AND id=ANY(receipt_ids);
    UPDATE public.receipt_postings SET live_schedule_id=NULL,version=version+1,updated_at=written_at
      WHERE budget_id=target_budget AND id=ANY(posting_ids);
    DELETE FROM public.occurrence_changes WHERE budget_id=target_budget AND id=ANY(change_ids);
    -- Retain existing guards and close every historical key, even on safe extension.
    -- A previously detached occurrence never becomes actionable or gains undo again.
    INSERT INTO public.schedule_positions(budget_id,schedule_id,position,state,history_id)
      SELECT h.budget_id,h.schedule_id,h.position,h.status,h.id FROM public.history h
      WHERE h.budget_id=target_budget AND h.schedule_id=target_schedule
        AND NOT EXISTS(SELECT 1 FROM public.schedule_positions p WHERE p.budget_id=h.budget_id AND p.schedule_id=h.schedule_id AND p.position=h.position);
  END LOOP;
  RETURN changes;
END $function$;

CREATE OR REPLACE FUNCTION eb_private.fn_flow_schedule_amount(target_budget uuid,target_flow uuid,review jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog
AS $function$
DECLARE entry jsonb;target_schedule uuid;stored public.schedules%ROWTYPE;
BEGIN
  IF COALESCE((SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id=target_budget),0)
    <>(review->>'expectedScopeRevision')::bigint THEN RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
  FOR entry IN SELECT value FROM jsonb_array_elements(review->'schedules') ORDER BY value->>'scheduleId' LOOP
    target_schedule:=(entry->>'scheduleId')::uuid;
    SELECT * INTO stored FROM public.schedules WHERE budget_id=target_budget AND flow_id=target_flow AND id=target_schedule FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_SCHEDULE_NOT_FOUND' USING ERRCODE='23503';END IF;
    IF stored.version<>(entry->>'expectedVersion')::bigint THEN RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001';END IF;
    IF stored.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003';END IF;
    IF stored.amount=(entry->>'amount')::bigint THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023';END IF;
    IF EXISTS(SELECT 1 FROM public.transactions t WHERE t.budget_id=target_budget AND t.schedule_id=target_schedule
      AND (t.live_schedule_id IS NULL OR t.flow_id IS DISTINCT FROM target_flow)
      AND NOT EXISTS(SELECT 1 FROM public.history h WHERE h.budget_id=t.budget_id AND h.schedule_id=t.schedule_id AND h.position=t.position)
      AND NOT eb_private.fn_removed_history_payment(t.budget_id,t.id)) THEN
      RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE='23503';END IF;
    -- Existing historical values and all closed keys survive a new planned amount.
    INSERT INTO public.schedule_positions(budget_id,schedule_id,position,state,history_id)
      SELECT h.budget_id,h.schedule_id,h.position,h.status,h.id FROM public.history h
      WHERE h.budget_id=target_budget AND h.schedule_id=target_schedule
        AND NOT EXISTS(SELECT 1 FROM public.schedule_positions p WHERE p.budget_id=h.budget_id AND p.schedule_id=h.schedule_id AND p.position=h.position);
  END LOOP;
END $function$;

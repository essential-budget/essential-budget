-- Move live base-account references and their applied contributions atomically.
CREATE FUNCTION eb_private.fn_flow_account_replacement_input(request jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $function$
BEGIN
  IF NOT eb_private.fn_json_object_shape(request,ARRAY['command','requestId','budgetId','expectedScopeRevision','oldAccountId','newAccountId'])
    OR request->>'command' IS DISTINCT FROM 'flow.replaceAccount'
    OR NOT eb_private.fn_json_uuid_valid(request->'requestId')
    OR NOT eb_private.fn_json_uuid_valid(request->'budgetId')
    OR NOT eb_private.fn_json_uuid_valid(request->'oldAccountId')
    OR NOT eb_private.fn_json_uuid_valid(request->'newAccountId')
    OR request->>'oldAccountId'=request->>'newAccountId'
    OR NOT eb_private.fn_json_integer_valid(request->'expectedScopeRevision',0,9007199254740990) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  RETURN request || jsonb_build_object('expectedScopeRevision',(request->>'expectedScopeRevision')::numeric::bigint);
END $function$;

CREATE FUNCTION public.fn_flow_account_replace(request jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE actor uuid; normalized jsonb; target_budget uuid; source_account uuid; destination_account uuid;
  mutation_request_id uuid; fingerprint text; prior public.mutation_receipts%ROWTYPE;
  flow_ids uuid[]; revision bigint; occurrence record; old_context jsonb; new_context jsonb;
  work jsonb:='[]'::jsonb; item jsonb; magnitude numeric; deltas jsonb:='[]'::jsonb;
  entities jsonb; account_entities jsonb; changes jsonb; result jsonb; written_at timestamptz;
BEGIN
  actor:=eb_private.fn_require_mutation_actor(); normalized:=eb_private.fn_flow_account_replacement_input(request);
  target_budget:=(normalized->>'budgetId')::uuid; source_account:=(normalized->>'oldAccountId')::uuid;
  destination_account:=(normalized->>'newAccountId')::uuid; mutation_request_id:=(normalized->>'requestId')::uuid;
  IF NOT EXISTS(SELECT 1 FROM public.budget_access WHERE budget_id=target_budget AND user_id=actor AND role IN ('edit','owner')) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  PERFORM eb_private.fn_lock_budget(target_budget);
  IF NOT EXISTS(SELECT 1 FROM public.budget_access WHERE budget_id=target_budget AND user_id=actor AND role IN ('edit','owner')) THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  fingerprint:=encode(sha256(convert_to(normalized::text,'UTF8')),'hex');
  SELECT * INTO prior FROM public.mutation_receipts r WHERE r.actor_id=actor AND r.request_id=mutation_request_id;
  IF FOUND THEN
    IF prior.command<>'flow.replaceAccount' OR prior.input_sha256<>fingerprint THEN
      RAISE EXCEPTION 'EB_DUPLICATE_REQUEST_MISMATCH' USING ERRCODE='22023'; END IF;
    RETURN prior.result;
  END IF;
  IF COALESCE((SELECT s.revision FROM public.scope_revisions s WHERE s.kind='budget' AND s.id=target_budget),0)
    <>(normalized->>'expectedScopeRevision')::bigint THEN
    RAISE EXCEPTION 'EB_VERSION_CONFLICT' USING ERRCODE='P0001'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.accounts WHERE budget_id=target_budget AND id=destination_account) THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  PERFORM 1 FROM public.flows WHERE budget_id=target_budget AND (account_id=source_account OR transfer_to_account_id=source_account) ORDER BY id FOR UPDATE;
  SELECT COALESCE(array_agg(id ORDER BY id),'{}'::uuid[]) INTO flow_ids FROM public.flows
    WHERE budget_id=target_budget AND (account_id=source_account OR transfer_to_account_id=source_account);
  IF EXISTS(SELECT 1 FROM public.flows WHERE budget_id=target_budget AND id=ANY(flow_ids) AND version=9007199254740991) THEN
    RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE='22003'; END IF;

  -- Preserve explicit overrides. Reject collisions in the base and every open override,
  -- including occurrences without payments. Frozen closed rows keep their own context.
  IF EXISTS(SELECT 1 FROM public.flows f WHERE f.budget_id=target_budget AND f.id=ANY(flow_ids)
    AND (CASE WHEN f.account_id=source_account THEN destination_account ELSE f.account_id END)=
      (CASE WHEN f.transfer_to_account_id=source_account THEN destination_account ELSE f.transfer_to_account_id END))
    OR EXISTS(SELECT 1 FROM public.occurrence_changes c JOIN public.flows f ON f.budget_id=c.budget_id AND f.id=c.flow_id
      WHERE c.budget_id=target_budget AND f.id=ANY(flow_ids)
        AND NOT EXISTS(SELECT 1 FROM public.schedule_positions p WHERE p.budget_id=target_budget AND p.schedule_id=c.schedule_id AND p.position=c.position)
        AND NOT EXISTS(SELECT 1 FROM public.history h WHERE h.budget_id=target_budget AND h.schedule_id=c.schedule_id AND h.position=c.position)
        AND COALESCE((c.patch->>'accountId')::uuid,CASE WHEN f.account_id=source_account THEN destination_account ELSE f.account_id END)=
          CASE WHEN c.patch ? 'transferToAccountId' THEN (c.patch->>'transferToAccountId')::uuid
            WHEN f.transfer_to_account_id=source_account THEN destination_account ELSE f.transfer_to_account_id END) THEN
    RAISE EXCEPTION 'EB_TRANSFER_ACCOUNT' USING ERRCODE='23514'; END IF;

  -- Capture complete live posting contexts before changing any base references.
  FOR occurrence IN
    SELECT DISTINCT s.flow_id,s.id AS schedule_id,ordinal.position FROM public.schedules s
    JOIN (
      SELECT schedule_id,position FROM public.transactions WHERE budget_id=target_budget
      UNION SELECT schedule_id,position FROM public.receipts WHERE budget_id=target_budget AND schedule_id IS NOT NULL
      UNION SELECT schedule_id,position FROM public.receipt_postings WHERE budget_id=target_budget
    ) ordinal ON ordinal.schedule_id=s.id
    WHERE s.budget_id=target_budget AND s.flow_id=ANY(flow_ids)
      AND NOT EXISTS(SELECT 1 FROM public.schedule_positions p WHERE p.budget_id=target_budget AND p.schedule_id=s.id AND p.position=ordinal.position)
      AND NOT EXISTS(SELECT 1 FROM public.history h WHERE h.budget_id=target_budget AND h.schedule_id=s.id AND h.position=ordinal.position)
    ORDER BY s.flow_id,s.id,ordinal.position
  LOOP
    old_context:=eb_private.fn_open_occurrence_context(target_budget,occurrence.flow_id,occurrence.schedule_id,occurrence.position);
    SELECT COALESCE(sum(t.amount::numeric) FILTER(WHERE t.balance_state='applied'),0) INTO magnitude
      FROM public.transactions t WHERE t.budget_id=target_budget AND t.schedule_id=occurrence.schedule_id AND t.position=occurrence.position;
    work:=work||jsonb_build_array(jsonb_build_object('flowId',occurrence.flow_id,'scheduleId',occurrence.schedule_id,
      'position',occurrence.position,'context',old_context,'magnitude',magnitude));
  END LOOP;
  written_at:=date_trunc('milliseconds',clock_timestamp());
  UPDATE public.flows SET account_id=CASE WHEN account_id=source_account THEN destination_account ELSE account_id END,
    transfer_to_account_id=CASE WHEN transfer_to_account_id=source_account THEN destination_account ELSE transfer_to_account_id END,
    version=version+1,updated_at=written_at WHERE budget_id=target_budget AND id=ANY(flow_ids);
  FOR item IN SELECT jsonb_array_elements(work) LOOP
    old_context:=item->'context';
    new_context:=eb_private.fn_open_occurrence_context(target_budget,(item->>'flowId')::uuid,(item->>'scheduleId')::uuid,(item->>'position')::bigint);
    IF old_context->'accountId'=new_context->'accountId' AND old_context->'transferToAccountId'=new_context->'transferToAccountId' THEN CONTINUE; END IF;
    -- The same protected posting boundary applies to ordinary occurrence Save.
    IF EXISTS(SELECT 1 FROM public.transactions t WHERE t.budget_id=target_budget AND t.schedule_id=(item->>'scheduleId')::uuid AND t.position=(item->>'position')::bigint
      AND (t.source<>'manual' OR t.balance_state<>'applied' OR t.source_identity IS NOT NULL OR t.receipt_id IS NOT NULL OR t.history_id IS NOT NULL
        OR t.flow_id IS DISTINCT FROM (item->>'flowId')::uuid OR t.live_schedule_id IS DISTINCT FROM (item->>'scheduleId')::uuid
        OR EXISTS(SELECT 1 FROM public.receipt_postings p WHERE p.budget_id=target_budget AND p.transaction_id=t.id)
        OR EXISTS(SELECT 1 FROM public.source_identities si WHERE si.budget_id=target_budget AND si.transaction_id=t.id)))
      OR EXISTS(SELECT 1 FROM public.receipts WHERE budget_id=target_budget AND schedule_id=(item->>'scheduleId')::uuid AND position=(item->>'position')::bigint)
      OR EXISTS(SELECT 1 FROM public.receipt_postings WHERE budget_id=target_budget AND schedule_id=(item->>'scheduleId')::uuid AND position=(item->>'position')::bigint) THEN
      RAISE EXCEPTION 'EB_DEPENDENCY_CONFLICT' USING ERRCODE='23503'; END IF;
    magnitude:=(item->>'magnitude')::numeric;
    IF magnitude>9007199254740991 THEN RAISE EXCEPTION 'EB_AMOUNT_OVERFLOW' USING ERRCODE='22003'; END IF;
    deltas:=deltas||jsonb_build_array(
      jsonb_build_object('accountId',old_context->'accountId','delta',CASE WHEN old_context->>'direction'='income' THEN -magnitude ELSE magnitude END),
      jsonb_build_object('accountId',new_context->'accountId','delta',CASE WHEN new_context->>'direction'='income' THEN magnitude ELSE -magnitude END));
    IF old_context->>'transferToAccountId' IS NOT NULL THEN deltas:=deltas||jsonb_build_array(jsonb_build_object('accountId',old_context->'transferToAccountId','delta',-magnitude)); END IF;
    IF new_context->>'transferToAccountId' IS NOT NULL THEN deltas:=deltas||jsonb_build_array(jsonb_build_object('accountId',new_context->'transferToAccountId','delta',magnitude)); END IF;
  END LOOP;
  account_entities:=eb_private.fn_apply_account_deltas(target_budget,deltas,actor,written_at);
  SELECT COALESCE(jsonb_agg(jsonb_build_object('kind','flow','entity',eb_private.fn_flow_json(target_budget,f.id)) ORDER BY f.id),'[]'::jsonb)
    INTO entities FROM public.flows f WHERE f.budget_id=target_budget AND f.id=ANY(flow_ids);
  entities:=entities||account_entities;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('kind',entry->'kind','id',entry#>'{entity,id}',
    'version',entry#>'{entity,version}','operation','upsert') ORDER BY ordinality),'[]'::jsonb)
    INTO changes FROM jsonb_array_elements(entities) WITH ORDINALITY AS entries(entry,ordinality);
  changes:=changes||jsonb_build_array(jsonb_build_object('kind','budget','id',target_budget,
    'version',(SELECT version FROM public.budgets WHERE id=target_budget),'operation','invalidate'));
  revision:=eb_private.fn_record_budget_entity_changes(target_budget,changes,mutation_request_id);
  result:=jsonb_build_object('requestId',mutation_request_id,'scopeRevision',revision,
    'updatedCount',cardinality(flow_ids),'entities',entities,'deleted','[]'::jsonb);
  IF octet_length(result::text)>8388608 THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  INSERT INTO public.mutation_receipts(actor_id,request_id,scope_kind,scope_id,command,input_sha256,result,committed_revision,created_at)
    VALUES(actor,mutation_request_id,'budget',target_budget,'flow.replaceAccount',fingerprint,result,revision,written_at);
  RETURN result;
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_flow_account_replacement_input(jsonb),public.fn_flow_account_replace(jsonb) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_flow_account_replacement_input(jsonb),public.fn_flow_account_replace(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM eb_private.installation WHERE mode='local') THEN GRANT EXECUTE ON FUNCTION public.fn_flow_account_replace(jsonb) TO eb_local_app;
  ELSE GRANT EXECUTE ON FUNCTION public.fn_flow_account_replace(jsonb) TO authenticated;END IF;
END $privileges$;

-- Actual native trigger trial: all writes are rolled back inside the function.
-- Personal settings/inbox publication and verified image bytes remain separate gates.
-- This result is not a publication receipt; a later commit must revalidate.
CREATE FUNCTION eb_private.fn_portable_restore_trial_order() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $function$
  SELECT $order$["file-object","icon-set","user-theme","budget","icon-set-item","attribution","bank-connection","budget-guard","category","merchant-alias","product-name","product-record","user-icon-override","access-history","bank-account","bank-sync-checkpoint","package-read","product-pairing","receipt-batch","receipt-sync-proposal","recipe","shopping-list","account","recipe-image","recipe-ingredient","flow","import-batch","source-identity","bank-transaction","product-mapping","receipt-sync-rule","schedule","occurrence-change","history","receipt","schedule-position","receipt-image","receipt-line","receipt-match-dismissal","shopping-item","transaction","receipt-posting","receipt-posting-line"]$order$::jsonb;
$function$;

CREATE FUNCTION eb_private.fn_portable_restore_validate_financial(target uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $function$
DECLARE chosen uuid[];selected_id uuid;native_result jsonb;trial_name text;kind text;definition jsonb;
  columns text;projection text;key_match text;actual_values text;changed boolean;
  item record;budget_id_value uuid;written bigint;total bigint:=0;budgets bigint:=0;
  result jsonb;completed boolean:=false;
BEGIN
  chosen:=eb_private.fn_portable_restore_selection(target);
  native_result:=eb_private.fn_portable_restore_validate_projected_selection(target);
  IF EXISTS(SELECT 1 FROM eb_private.portable_restore_rows r WHERE r.stage_id=ANY(chosen) AND r.entity='file-object'
    AND (r.projected_payload->>'kind'<>'image' OR r.projected_payload->>'state'<>'confirmed')) THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  IF EXISTS(SELECT 1 FROM jsonb_object_keys(eb_private.fn_portable_row_profile()) p(name)
    WHERE NOT eb_private.fn_portable_restore_trial_order() ? p.name AND p.name NOT IN
     ('user-settings','user-budget-sort','notification','notification-preferences','notification-kind-preferences')) THEN
    RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
  BEGIN
    trial_name:='portable_trial_'||replace(public.fn_uuid_v7()::text,'-','');
    EXECUTE format('CREATE TEMP TABLE pg_temp.%I(kind text NOT NULL,record_key jsonb NOT NULL,payload jsonb NOT NULL,PRIMARY KEY(kind,record_key)) ON COMMIT DROP',trial_name);
    FOREACH selected_id IN ARRAY chosen LOOP
      EXECUTE format('INSERT INTO pg_temp.%I SELECT r.value->>''kind'',r.value->''recordKey'',r.value->''payload''
        FROM eb_private.fn_portable_restore_projected_rows($1) r(value) WHERE eb_private.fn_portable_restore_trial_order() ? (r.value->>''kind'')',trial_name) USING selected_id;
    END LOOP;
    -- Only these known nullable cycles are detached temporarily, then restored.
    -- Source/transaction paired foreign keys stay deferred until the complete graph.
    SET CONSTRAINTS public.fk_source_identities_transaction,public.fk_transactions_source_pair DEFERRED;
    FOR kind IN SELECT jsonb_array_elements_text(eb_private.fn_portable_restore_trial_order()) LOOP
      definition:=eb_private.fn_portable_row_profile()->kind;
      IF kind='budget-guard' THEN
        EXECUTE format('UPDATE eb_private.budget_guards d SET currency_locked=(s.payload->>''currency_locked'')::boolean
          FROM pg_temp.%I s WHERE s.kind=''budget-guard'' AND d.budget_id=(s.payload->>''budget_id'')::uuid',trial_name);
        GET DIAGNOSTICS written=ROW_COUNT;total:=total+written;CONTINUE;
      END IF;
      SELECT string_agg(format('%I',key),',' ORDER BY key),
        string_agg(CASE WHEN kind='receipt' AND key IN ('duplicate_of_id','adjusts_receipt_id') THEN 'NULL::uuid'
          WHEN kind='bank-transaction' AND key='matched_transaction_id' THEN 'NULL::uuid'
          WHEN value#>>'{}' IN ('jsonb','jsonb?') THEN format('(s.payload->>%L)::jsonb',key)
          ELSE format('r.%I',key) END,',' ORDER BY key)
        INTO columns,projection FROM jsonb_each(definition->'columns');
      EXECUTE format('INSERT INTO %I.%I (%s) SELECT %s FROM pg_temp.%I s
        CROSS JOIN LATERAL jsonb_populate_record(NULL::%I.%I,s.payload) r WHERE s.kind=$1
        ORDER BY CASE WHEN $1=''category'' AND s.payload->>''parent_id'' IS NOT NULL THEN 1 ELSE 0 END,s.record_key',
        definition->>'schema',definition->>'table',columns,projection,trial_name,definition->>'schema',definition->>'table') USING kind;
      GET DIAGNOSTICS written=ROW_COUNT;total:=total+written;
    END LOOP;
    EXECUTE format('UPDATE public.receipts d SET duplicate_of_id=(s.payload->>''duplicate_of_id'')::uuid,
      adjusts_receipt_id=(s.payload->>''adjusts_receipt_id'')::uuid FROM pg_temp.%I s
      WHERE s.kind=''receipt'' AND d.id=(s.payload->>''id'')::uuid
       AND (s.payload->>''duplicate_of_id'' IS NOT NULL OR s.payload->>''adjusts_receipt_id'' IS NOT NULL)',trial_name);
    EXECUTE format('UPDATE public.bank_transactions d SET matched_transaction_id=(s.payload->>''matched_transaction_id'')::uuid
      FROM pg_temp.%I s WHERE s.kind=''bank-transaction'' AND d.id=(s.payload->>''id'')::uuid
       AND s.payload->>''matched_transaction_id'' IS NOT NULL',trial_name);
    SET CONSTRAINTS ALL IMMEDIATE;
    FOR budget_id_value IN EXECUTE format('SELECT (payload->>''id'')::uuid FROM pg_temp.%I WHERE kind=''budget''',trial_name) LOOP
      PERFORM eb_private.fn_account_totals(budget_id_value);budgets:=budgets+1;
      FOR item IN SELECT id FROM public.schedules WHERE budget_id=budget_id_value LOOP
        PERFORM eb_private.fn_schedule_timing_input(eb_private.fn_schedule_definition(budget_id_value,item.id)->'timing');
      END LOOP;
      FOR item IN SELECT flow_id,schedule_id,position FROM public.occurrence_changes WHERE budget_id=budget_id_value
        UNION SELECT flow_id,schedule_id,position FROM public.transactions WHERE budget_id=budget_id_value AND live_schedule_id IS NOT NULL LOOP
        IF NOT EXISTS(SELECT 1 FROM public.history WHERE budget_id=budget_id_value AND schedule_id=item.schedule_id AND position=item.position)
          AND NOT EXISTS(SELECT 1 FROM public.schedule_positions WHERE budget_id=budget_id_value AND schedule_id=item.schedule_id AND position=item.position) THEN
          PERFORM eb_private.fn_open_occurrence_context(budget_id_value,item.flow_id,item.schedule_id,item.position);
        END IF;
      END LOOP;
      -- Use the existing exact monetary parser for per-occurrence safe aggregate bounds.
      FOR item IN SELECT sum(amount::numeric) AS amount FROM public.transactions
        WHERE budget_id=budget_id_value AND balance_state<>'inert' GROUP BY schedule_id,position LOOP
        PERFORM eb_private.fn_json_minor_units(to_jsonb(item.amount));
      END LOOP;
    END LOOP;
    -- Compare every retained native value after triggers and cycle completion.
    -- Search documents are regenerated by actual native triggers from retained inputs.
    FOR kind IN SELECT jsonb_array_elements_text(eb_private.fn_portable_restore_trial_order()) LOOP
      definition:=eb_private.fn_portable_row_profile()->kind;
      SELECT string_agg(CASE WHEN definition->'columns'->>name='int8' THEN format('d.%I IS NOT DISTINCT FROM (s.payload->>%L)::bigint',name,name)
        ELSE format('to_jsonb(d.%I) IS NOT DISTINCT FROM s.payload->%L',name,name) END,' AND ')
        INTO key_match FROM jsonb_array_elements_text(definition->'key') k(name);
      SELECT string_agg(CASE rtrim(value#>>'{}','?')
        WHEN 'jsonb' THEN format('d.%I IS NOT DISTINCT FROM (s.payload->>%L)::jsonb',key,key)
        WHEN 'numeric' THEN format('d.%I IS NOT DISTINCT FROM (s.payload->>%L)::numeric',key,key)
        WHEN 'int8' THEN format('d.%I IS NOT DISTINCT FROM (s.payload->>%L)::bigint',key,key)
        WHEN 'date' THEN format('d.%I IS NOT DISTINCT FROM (s.payload->>%L)::date',key,key)
        WHEN 'timestamptz' THEN format('d.%I IS NOT DISTINCT FROM (s.payload->>%L)::timestamptz',key,key)
        ELSE format('COALESCE(to_jsonb(d.%I),''null''::jsonb) IS NOT DISTINCT FROM s.payload->%L',key,key) END,' AND ')
        INTO actual_values FROM jsonb_each(definition->'columns') WHERE key NOT IN ('search_text','search_language');
      EXECUTE format('SELECT EXISTS(SELECT 1 FROM pg_temp.%I s WHERE s.kind=$1 AND NOT EXISTS(
        SELECT 1 FROM %I.%I d WHERE %s AND %s))',trial_name,definition->>'schema',definition->>'table',key_match,actual_values)
        INTO changed USING kind;
      IF changed THEN RAISE EXCEPTION 'EB_RECOVERY_INVALID' USING ERRCODE='22023';END IF;
    END LOOP;
    FOREACH selected_id IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(selected_id);END LOOP;
    result:=jsonb_build_object('stageId',target,'selectedStages',cardinality(chosen),'sourceRows',native_result->'sourceRows',
      'trialRows',total,'budgets',budgets,'state','native-validated');
    completed:=true;
    RAISE EXCEPTION 'EB_RESTORE_TRIAL_ROLLBACK' USING ERRCODE='PZ001';
  EXCEPTION WHEN SQLSTATE 'PZ001' THEN
    IF NOT completed THEN RAISE;END IF;
  END;
  FOREACH selected_id IN ARRAY chosen LOOP PERFORM eb_private.fn_portable_restore_require(selected_id);END LOOP;
  RETURN result;
END $function$;
REVOKE ALL ON FUNCTION eb_private.fn_portable_restore_trial_order(),eb_private.fn_portable_restore_validate_financial(uuid)
  FROM PUBLIC,anon,authenticated,service_role;

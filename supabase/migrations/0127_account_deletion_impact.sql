-- A complete current snapshot includes flows reached only through occurrence overrides.
CREATE FUNCTION eb_private.fn_account_affected_flows(target_budget uuid,target_account uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SET search_path=pg_catalog
AS $function$
  SELECT f.id FROM public.flows f WHERE f.budget_id=target_budget AND (
    f.account_id=target_account OR f.transfer_to_account_id=target_account OR EXISTS (
      SELECT 1 FROM public.occurrence_changes c WHERE c.budget_id=target_budget AND c.flow_id=f.id
        AND (c.patch->>'accountId'=target_account::text OR c.patch->>'transferToAccountId'=target_account::text)
    )
  ) ORDER BY f.id
$function$;

CREATE FUNCTION public.fn_account_deletion_read(request jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $function$
DECLARE context jsonb; target_budget uuid; target_account uuid; account_row public.accounts%ROWTYPE; affected_flows uuid[];
BEGIN
  IF eb_private.fn_json_object_shape(request,ARRAY['budgetId','accountId']) IS NOT TRUE
    OR eb_private.fn_json_uuid_valid(request->'accountId') IS NOT TRUE THEN
    RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE='22023'; END IF;
  context:=eb_private.fn_budget_contents_context(request-'accountId');
  target_budget:=(context->>'budgetId')::uuid;target_account:=(request->>'accountId')::uuid;
  IF context->>'permission' NOT IN ('owner','edit') THEN RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501';END IF;
  SELECT * INTO account_row FROM public.accounts WHERE budget_id=target_budget AND id=target_account;
  IF NOT FOUND OR (account_row.bank_account_id IS NOT NULL AND context->>'permission'<>'owner') THEN
    RAISE EXCEPTION 'EB_DENIED' USING ERRCODE='42501'; END IF;
  SELECT ARRAY(SELECT eb_private.fn_account_affected_flows(target_budget,target_account)) INTO affected_flows;
  RETURN context || jsonb_build_object(
    'account',eb_private.fn_account_json(target_budget,target_account),
    'affected',jsonb_build_object(
      'flows',cardinality(affected_flows),
      'schedules',(SELECT count(*) FROM public.schedules WHERE budget_id=target_budget AND flow_id=ANY(affected_flows)),
      'occurrenceChanges',(SELECT count(*) FROM public.occurrence_changes WHERE budget_id=target_budget AND flow_id=ANY(affected_flows)),
      'transactions',(SELECT count(*) FROM public.transactions WHERE budget_id=target_budget AND
        (flow_id=ANY(affected_flows) OR live_schedule_id IN (SELECT id FROM public.schedules WHERE budget_id=target_budget AND flow_id=ANY(affected_flows)))),
      'history',(SELECT count(*) FROM public.history WHERE budget_id=target_budget AND
        (flow_id=ANY(affected_flows) OR account_id=target_account OR transfer_to_account_id=target_account
          OR live_schedule_id IN (SELECT id FROM public.schedules WHERE budget_id=target_budget AND flow_id=ANY(affected_flows))))
    ),
    'replacements',COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'account',eb_private.fn_account_json(target_budget,a.id),
      'blockedByTransfer',EXISTS (
        -- Check both defaults and complete effective occurrence contexts. Explicit null
        -- destinations clear inheritance and must not be treated as missing overrides.
        SELECT 1 FROM (
          SELECT f.account_id AS source,f.transfer_to_account_id AS destination
            FROM public.flows f WHERE f.budget_id=target_budget AND f.id=ANY(affected_flows)
          UNION ALL
          SELECT COALESCE((c.patch->>'accountId')::uuid,f.account_id),
            CASE WHEN c.patch ? 'transferToAccountId' THEN (c.patch->>'transferToAccountId')::uuid ELSE f.transfer_to_account_id END
            FROM public.occurrence_changes c JOIN public.flows f ON f.budget_id=c.budget_id AND f.id=c.flow_id
            WHERE c.budget_id=target_budget AND c.flow_id=ANY(affected_flows)
        ) contexts WHERE
          (CASE WHEN source=target_account THEN a.id ELSE source END)=
          (CASE WHEN destination=target_account THEN a.id ELSE destination END)
      )
    ) ORDER BY a.sort_order,a.id) FROM public.accounts a WHERE a.budget_id=target_budget AND a.id<>target_account),'[]'::jsonb)
  );
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_account_affected_flows(uuid,uuid),public.fn_account_deletion_read(jsonb) FROM PUBLIC;
DO $privileges$ DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_account_affected_flows(uuid,uuid),public.fn_account_deletion_read(jsonb) FROM %I',role_name);
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.fn_account_deletion_read(jsonb) TO authenticated;
  END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='eb_local_app') THEN
    GRANT EXECUTE ON FUNCTION public.fn_account_deletion_read(jsonb) TO eb_local_app;
  END IF;
END $privileges$;

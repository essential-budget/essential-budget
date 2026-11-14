-- Return the locked pre-write balance only in the existing authorized committed receipt.
-- Identifier-only change delivery and existing private function grants remain unchanged.
CREATE OR REPLACE FUNCTION eb_private.fn_apply_account_deltas(target_budget uuid,changes jsonb,actor uuid,written_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog
AS $function$
DECLARE item jsonb; current_account record; next_balance numeric; entities jsonb := '[]'::jsonb;
BEGIN
  IF actor IS NULL OR written_at IS NULL OR jsonb_typeof(changes) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
  FOR item IN SELECT jsonb_array_elements(changes) LOOP
    IF NOT eb_private.fn_json_object_shape(item,ARRAY['accountId','delta']) OR NOT eb_private.fn_json_uuid_valid(item->'accountId')
      OR jsonb_typeof(item->'delta') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'EB_INVALID_INPUT' USING ERRCODE = '22023'; END IF;
    IF (item->>'delta')::numeric<>trunc((item->>'delta')::numeric) THEN RAISE EXCEPTION 'EB_FRACTIONAL_MINOR_UNITS' USING ERRCODE = '22023'; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.accounts WHERE budget_id=target_budget AND id=(item->>'accountId')::uuid) THEN
      RAISE EXCEPTION 'EB_ACCOUNT_NOT_FOUND' USING ERRCODE = '23503'; END IF;
  END LOOP;
  FOR current_account IN
    SELECT a.id,a.balance,a.version,d.delta FROM public.accounts a JOIN
      (SELECT (entry->>'accountId')::uuid AS id,sum((entry->>'delta')::numeric) AS delta FROM jsonb_array_elements(changes) AS entries(entry) GROUP BY (entry->>'accountId')::uuid) d ON d.id=a.id
    WHERE a.budget_id=target_budget AND d.delta<>0 ORDER BY a.id FOR UPDATE OF a
  LOOP
    next_balance := current_account.balance::numeric+current_account.delta;
    IF next_balance NOT BETWEEN -9007199254740991 AND 9007199254740991 THEN RAISE EXCEPTION 'EB_AMOUNT_OVERFLOW' USING ERRCODE = '22003'; END IF;
    IF current_account.version=9007199254740991 THEN RAISE EXCEPTION 'EB_VERSION_OVERFLOW' USING ERRCODE = '22003'; END IF;
    UPDATE public.accounts SET balance=next_balance::bigint,version=version+1,updated_at=written_at,last_modified_by=actor WHERE id=current_account.id;
    entities := entities || jsonb_build_array(jsonb_build_object('kind','account','entity',eb_private.fn_account_json(target_budget,current_account.id),'balanceBefore',current_account.balance));
  END LOOP;
  PERFORM eb_private.fn_account_totals(target_budget);
  RETURN entities;
END $function$;

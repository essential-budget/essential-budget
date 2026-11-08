-- Parse JSON numbers before assigning integer/scale-limited storage types.
CREATE FUNCTION eb_private.fn_json_minor_units(input jsonb) RETURNS bigint
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog
AS $function$
DECLARE amount numeric;
BEGIN
  IF jsonb_typeof(input) IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'EB_INVALID_MONEY' USING ERRCODE = '22023'; END IF;
  amount := input::text::numeric;
  IF amount <> trunc(amount) THEN RAISE EXCEPTION 'EB_FRACTIONAL_MINOR_UNITS' USING ERRCODE = '22023'; END IF;
  IF amount < -9007199254740991 OR amount > 9007199254740991 THEN
    RAISE EXCEPTION 'EB_AMOUNT_OVERFLOW' USING ERRCODE = '22003';
  END IF;
  RETURN amount::bigint;
END $function$;

CREATE FUNCTION eb_private.fn_json_quantity(input jsonb) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog
AS $function$
DECLARE quantity numeric;
BEGIN
  IF jsonb_typeof(input) IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'EB_INVALID_QUANTITY' USING ERRCODE = '22023'; END IF;
  quantity := input::text::numeric;
  IF quantity <= 0 OR quantity > 9007199254740991 THEN RAISE EXCEPTION 'EB_INVALID_QUANTITY' USING ERRCODE = '22023'; END IF;
  IF quantity * 100000000 <> trunc(quantity * 100000000) THEN
    RAISE EXCEPTION 'EB_QUANTITY_PRECISION' USING ERRCODE = '22023';
  END IF;
  RETURN quantity;
END $function$;

-- Keep the currency decision after deletion of the last financial row. Complete
-- recovery must retain this control metadata along with the budget's rows.
ALTER TABLE eb_private.budget_guards ADD COLUMN currency_locked boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION eb_private.fn_lock_budget(target_budget_id uuid) RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE next_revision bigint;
BEGIN
  -- Parent key first: a currency update/delete must not hold it while waiting
  -- for a guard held by an insert waiting on that same foreign-key parent.
  PERFORM 1 FROM public.budgets WHERE id = target_budget_id FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_BUDGET_NOT_FOUND' USING ERRCODE = '23503'; END IF;
  UPDATE eb_private.budget_guards SET lock_revision = lock_revision + 1
    WHERE budget_id = target_budget_id RETURNING lock_revision INTO next_revision;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_BUDGET_NOT_FOUND' USING ERRCODE = '23503'; END IF;
  RETURN next_revision;
END $function$;

CREATE FUNCTION eb_private.fn_mark_financial_currency() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
BEGIN
  IF TG_TABLE_NAME = 'shopping_items' THEN
    IF NEW.manual_unit_price IS NULL AND NEW.actual_unit_price IS NULL AND NEW.planned_unit_price IS NULL THEN RETURN NEW; END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM eb_private.budget_guards WHERE budget_id = NEW.budget_id AND currency_locked) THEN
    PERFORM eb_private.fn_lock_budget(NEW.budget_id);
    UPDATE eb_private.budget_guards SET currency_locked = true WHERE budget_id = NEW.budget_id;
  END IF;
  RETURN NEW;
END $function$;

CREATE FUNCTION eb_private.fn_guard_budget_currency() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id THEN RAISE EXCEPTION 'EB_IMMUTABLE_IDENTITY' USING ERRCODE = '23514'; END IF;
  IF NEW.currency IS DISTINCT FROM OLD.currency THEN
    PERFORM eb_private.fn_lock_budget(OLD.id);
    IF EXISTS (SELECT 1 FROM eb_private.budget_guards WHERE budget_id = OLD.id AND currency_locked) THEN
      RAISE EXCEPTION 'EB_CURRENCY_LOCKED' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $function$;
CREATE TRIGGER tr_budgets_currency_guard BEFORE UPDATE OF id, currency ON public.budgets
  FOR EACH ROW EXECUTE FUNCTION eb_private.fn_guard_budget_currency();

DO $financial_triggers$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['accounts', 'schedules', 'occurrence_changes', 'history', 'transactions', 'source_identities',
    'bank_accounts', 'bank_transactions', 'import_batches', 'receipts', 'receipt_lines', 'receipt_postings', 'receipt_posting_lines', 'shopping_items'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION eb_private.fn_mark_financial_currency()', 'tr_' || table_name || '_financial_currency', table_name);
  END LOOP;
END $financial_triggers$;

REVOKE ALL ON FUNCTION eb_private.fn_json_minor_units(jsonb), eb_private.fn_json_quantity(jsonb), eb_private.fn_mark_financial_currency(), eb_private.fn_guard_budget_currency() FROM PUBLIC;
DO $private_privileges$
DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role', 'eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_json_minor_units(jsonb), eb_private.fn_json_quantity(jsonb), eb_private.fn_mark_financial_currency(), eb_private.fn_guard_budget_currency() FROM %I', role_name);
  END LOOP;
END $private_privileges$;

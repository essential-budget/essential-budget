CREATE FUNCTION eb_private.fn_guard_receipt_links() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE link_kind text; root_id uuid; cyclic boolean;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.id IS DISTINCT FROM OLD.id OR NEW.budget_id IS DISTINCT FROM OLD.budget_id) THEN
    RAISE EXCEPTION 'EB_IMMUTABLE_IDENTITY' USING ERRCODE = '23514';
  END IF;
  IF NEW.duplicate_of_id IS NULL AND NEW.adjusts_receipt_id IS NULL THEN RETURN NEW; END IF;
  -- A whole-budget cascade can detach remaining references while deleting all
  -- receipts. No surviving graph or guard exists in that transaction.
  IF NOT EXISTS (SELECT 1 FROM public.budgets WHERE id = NEW.budget_id) THEN RETURN NEW; END IF;
  PERFORM eb_private.fn_lock_budget(NEW.budget_id);
  FOR link_kind, root_id IN
    SELECT * FROM (VALUES ('duplicate', NEW.duplicate_of_id), ('adjustment', NEW.adjusts_receipt_id)) AS links(kind, id)
  LOOP
    IF root_id IS NULL THEN CONTINUE; END IF;
    -- UNION also terminates if privileged recovery staging contains an existing
    -- cycle. Each relation has its own ancestry; neither authorizes posting.
    WITH RECURSIVE ancestors(id) AS (
      SELECT root_id
      UNION
      SELECT CASE link_kind WHEN 'duplicate' THEN r.duplicate_of_id ELSE r.adjusts_receipt_id END
        FROM public.receipts r JOIN ancestors a ON r.id = a.id
        WHERE r.budget_id = NEW.budget_id
    ) SELECT EXISTS (SELECT 1 FROM ancestors WHERE id = NEW.id) INTO cyclic;
    IF cyclic THEN RAISE EXCEPTION 'EB_RECEIPT_LINK_CYCLE' USING ERRCODE = '23514'; END IF;
  END LOOP;
  RETURN NEW;
END $function$;
CREATE TRIGGER tr_receipts_links BEFORE INSERT OR UPDATE OF id, budget_id, duplicate_of_id, adjusts_receipt_id ON public.receipts
  FOR EACH ROW EXECUTE FUNCTION eb_private.fn_guard_receipt_links();
CREATE INDEX idx_receipts_duplicate ON public.receipts(budget_id, duplicate_of_id) WHERE duplicate_of_id IS NOT NULL;
CREATE INDEX idx_receipts_adjustment ON public.receipts(budget_id, adjusts_receipt_id) WHERE adjusts_receipt_id IS NOT NULL;

REVOKE ALL ON FUNCTION eb_private.fn_guard_receipt_links() FROM PUBLIC;
DO $private_privileges$
DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role', 'eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_guard_receipt_links() FROM %I', role_name);
  END LOOP;
END $private_privileges$;

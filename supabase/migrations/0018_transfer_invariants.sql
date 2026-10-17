-- Copy the category type under a key lock, then enforce both directions with a
-- composite foreign key. This internal field is never authoritative input.
ALTER TABLE public.flows
  ADD COLUMN category_type text NOT NULL,
  ADD CONSTRAINT ck_flows_category_kind CHECK ((category_type = 'transfer') = (transfer_to_account_id IS NOT NULL)),
  ADD CONSTRAINT fk_flows_category_kind FOREIGN KEY (budget_id, category_type, category_id)
    REFERENCES public.categories(budget_id, type, id) ON UPDATE CASCADE ON DELETE RESTRICT,
  DROP CONSTRAINT fk_flows_category;

CREATE FUNCTION eb_private.fn_guard_flow_structure() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.id IS DISTINCT FROM OLD.id OR NEW.budget_id IS DISTINCT FROM OLD.budget_id) THEN
    RAISE EXCEPTION 'EB_IMMUTABLE_IDENTITY' USING ERRCODE = '23514';
  END IF;
  SELECT type INTO NEW.category_type FROM public.categories
    WHERE budget_id = NEW.budget_id AND id = NEW.category_id FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_CATEGORY_NOT_FOUND' USING ERRCODE = '23503'; END IF;
  RETURN NEW;
END $function$;
CREATE TRIGGER tr_flows_structure BEFORE INSERT OR UPDATE OF id, budget_id, category_id, category_type ON public.flows
  FOR EACH ROW EXECUTE FUNCTION eb_private.fn_guard_flow_structure();

REVOKE ALL ON FUNCTION eb_private.fn_guard_flow_structure() FROM PUBLIC;
DO $private_privileges$
DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role', 'eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_guard_flow_structure() FROM %I', role_name);
  END LOOP;
END $private_privileges$;

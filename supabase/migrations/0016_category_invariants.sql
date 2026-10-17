-- Structural mutations serialize per budget without changing its public version.
CREATE TABLE eb_private.budget_guards (
  budget_id uuid PRIMARY KEY REFERENCES public.budgets(id) ON DELETE CASCADE,
  lock_revision public.nonnegative_integer NOT NULL DEFAULT 0
);
REVOKE ALL ON eb_private.budget_guards FROM PUBLIC;

CREATE FUNCTION eb_private.fn_initialize_budget_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
BEGIN
  INSERT INTO eb_private.budget_guards (budget_id) VALUES (NEW.id);
  RETURN NEW;
END $function$;
CREATE TRIGGER tr_budgets_initialize_guard AFTER INSERT ON public.budgets
  FOR EACH ROW EXECUTE FUNCTION eb_private.fn_initialize_budget_guard();

CREATE FUNCTION eb_private.fn_lock_budget(target_budget_id uuid) RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE next_revision bigint;
BEGIN
  UPDATE eb_private.budget_guards SET lock_revision = lock_revision + 1
    WHERE budget_id = target_budget_id RETURNING lock_revision INTO next_revision;
  IF NOT FOUND THEN RAISE EXCEPTION 'EB_BUDGET_NOT_FOUND' USING ERRCODE = '23503'; END IF;
  RETURN next_revision;
END $function$;

CREATE FUNCTION eb_private.fn_guard_category_tree() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE parent_parent uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM public.budgets WHERE id = OLD.budget_id) THEN
      PERFORM eb_private.fn_lock_budget(OLD.budget_id);
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.id IS DISTINCT FROM OLD.id OR NEW.budget_id IS DISTINCT FROM OLD.budget_id) THEN
    RAISE EXCEPTION 'EB_IMMUTABLE_IDENTITY' USING ERRCODE = '23514';
  END IF;
  PERFORM eb_private.fn_lock_budget(NEW.budget_id);
  IF NEW.parent_id IS NOT NULL THEN
    IF NEW.parent_id = NEW.id THEN RAISE EXCEPTION 'EB_CATEGORY_CYCLE' USING ERRCODE = '23514'; END IF;
    SELECT parent_id INTO parent_parent FROM public.categories WHERE budget_id = NEW.budget_id AND id = NEW.parent_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'EB_CATEGORY_PARENT_NOT_FOUND' USING ERRCODE = '23503'; END IF;
    IF parent_parent IS NOT NULL OR EXISTS (SELECT 1 FROM public.categories WHERE budget_id = NEW.budget_id AND parent_id = NEW.id) THEN
      RAISE EXCEPTION 'EB_CATEGORY_DEPTH' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $function$;
CREATE TRIGGER tr_categories_tree BEFORE INSERT OR UPDATE OF id, budget_id, parent_id, type OR DELETE ON public.categories
  FOR EACH ROW EXECUTE FUNCTION eb_private.fn_guard_category_tree();

REVOKE ALL ON FUNCTION eb_private.fn_initialize_budget_guard(), eb_private.fn_lock_budget(uuid), eb_private.fn_guard_category_tree() FROM PUBLIC;
DO $private_privileges$
DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role', 'eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON eb_private.budget_guards FROM %I', role_name);
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_initialize_budget_guard(), eb_private.fn_lock_budget(uuid), eb_private.fn_guard_category_tree() FROM %I', role_name);
  END LOOP;
END $private_privileges$;

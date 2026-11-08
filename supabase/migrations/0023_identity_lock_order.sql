-- Take the shared authorization lock before row locks, including cascades.
-- Row-level guards retain their checks and stale-snapshot protection.
CREATE FUNCTION eb_private.fn_lock_identity_statement() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
BEGIN
  PERFORM eb_private.fn_lock_identity();
  RETURN NULL;
END $function$;
CREATE TRIGGER tr_budget_access_00_lock BEFORE INSERT OR UPDATE OR DELETE ON public.budget_access
  FOR EACH STATEMENT EXECUTE FUNCTION eb_private.fn_lock_identity_statement();
CREATE TRIGGER tr_instance_members_00_lock BEFORE INSERT OR UPDATE OR DELETE ON public.instance_members
  FOR EACH STATEMENT EXECUTE FUNCTION eb_private.fn_lock_identity_statement();
CREATE TRIGGER tr_users_00_lock BEFORE UPDATE OF disabled_at OR DELETE ON public.users
  FOR EACH STATEMENT EXECUTE FUNCTION eb_private.fn_lock_identity_statement();
CREATE TRIGGER tr_budgets_00_lock BEFORE DELETE ON public.budgets
  FOR EACH STATEMENT EXECUTE FUNCTION eb_private.fn_lock_identity_statement();

REVOKE ALL ON FUNCTION eb_private.fn_lock_identity_statement() FROM PUBLIC;
DO $private_privileges$
DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role', 'eb_local_app') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION eb_private.fn_lock_identity_statement() FROM %I', role_name);
  END LOOP;
END $private_privileges$;

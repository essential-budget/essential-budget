-- Schema ownership and object creation are never application capabilities.
REVOKE CREATE ON SCHEMA public, extensions FROM PUBLIC;
REVOKE ALL ON SCHEMA eb_private FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA public, eb_private FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public, eb_private FROM PUBLIC;
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA eb_private REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA eb_private REVOKE ALL ON TABLES FROM PUBLIC;

DO $application_privileges$
DECLARE role_name text;
BEGIN
  EXECUTE format('REVOKE CREATE ON DATABASE %I FROM PUBLIC', current_database());
  FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles
    WHERE rolname IN ('anon', 'authenticated', 'service_role', 'eb_local_app') LOOP
    EXECUTE format('REVOKE CREATE ON DATABASE %I FROM %I', current_database(), role_name);
    EXECUTE format('REVOKE CREATE ON SCHEMA public, extensions FROM %I', role_name);
    EXECUTE format('REVOKE ALL ON SCHEMA eb_private FROM %I', role_name);
    EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public, eb_private FROM %I', role_name);
    EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public, eb_private FROM %I', role_name);
    EXECUTE format('ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM %I', role_name);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM %I', role_name);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA eb_private REVOKE EXECUTE ON FUNCTIONS FROM %I', role_name);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', role_name);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA eb_private REVOKE ALL ON TABLES FROM %I', role_name);
  END LOOP;
  IF EXISTS (SELECT 1 FROM eb_private.installation WHERE mode = 'local') THEN
    GRANT USAGE ON SCHEMA public TO eb_local_app;
    GRANT EXECUTE ON FUNCTION public.fn_initialize_local_identity(), public.fn_session_bootstrap() TO eb_local_app;
  ELSE
    GRANT USAGE ON SCHEMA public TO authenticated, service_role;
    GRANT EXECUTE ON FUNCTION public.fn_session_bootstrap() TO authenticated;
    GRANT EXECUTE ON FUNCTION public.fn_provision_first_owner(uuid) TO service_role;
  END IF;
END $application_privileges$;

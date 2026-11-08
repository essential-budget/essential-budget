CREATE FUNCTION pg_temp.fn_finish_local_installation(physical_id uuid, application_password text) RETURNS text
LANGUAGE plpgsql SET search_path = pg_catalog AS $body$
DECLARE existing_id uuid;
BEGIN
  IF session_user <> 'eb_supervisor' OR current_user <> 'eb_supervisor'
    OR NOT EXISTS (SELECT FROM eb_private.installation WHERE mode = 'local')
    OR physical_id IS NULL OR physical_id = '00000000-0000-0000-0000-000000000000'::uuid
    OR application_password IS NULL OR application_password !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'EB_INVALID_NATIVE_INSTALLATION';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(736298104171::bigint);
  CREATE TABLE IF NOT EXISTS eb_private.native_installation (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    installation_id uuid NOT NULL UNIQUE
  );
  REVOKE ALL ON eb_private.native_installation FROM PUBLIC;
  SELECT installation_id INTO existing_id FROM eb_private.native_installation WHERE singleton;
  IF FOUND THEN
    IF existing_id <> physical_id THEN RAISE EXCEPTION 'EB_NATIVE_INSTALLATION_MISMATCH'; END IF;
  ELSE
    IF EXISTS (SELECT FROM public.users) OR EXISTS (SELECT FROM eb_private.identity_state WHERE local_user_id IS NOT NULL) THEN
      RAISE EXCEPTION 'EB_NATIVE_IDENTITY_ALREADY_PRESENT';
    END IF;
    IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'eb_local_login') THEN
      RAISE EXCEPTION 'EB_UNSAFE_LOCAL_LOGIN';
    END IF;
    CREATE ROLE eb_local_login LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
    EXECUTE format('ALTER ROLE eb_local_login PASSWORD %L', application_password);
    GRANT eb_local_app TO eb_local_login;
    REVOKE ALL ON DATABASE postgres FROM PUBLIC;
    GRANT CONNECT ON DATABASE postgres TO eb_local_login;
    INSERT INTO eb_private.native_installation (installation_id) VALUES (physical_id);
  END IF;
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'eb_local_login'
      AND rolcanlogin AND NOT rolinherit AND NOT rolsuper AND NOT rolcreatedb
      AND NOT rolcreaterole AND NOT rolreplication AND NOT rolbypassrls)
    OR (SELECT count(*) FROM pg_catalog.pg_auth_members WHERE member = 'eb_local_login'::regrole) <> 1
    OR NOT EXISTS (SELECT FROM pg_catalog.pg_auth_members WHERE member = 'eb_local_login'::regrole
      AND roleid = 'eb_local_app'::regrole AND NOT admin_option AND set_option AND NOT inherit_option) THEN
    RAISE EXCEPTION 'EB_UNSAFE_LOCAL_LOGIN';
  END IF;
  PERFORM public.fn_initialize_local_identity();
  RETURN 'initialized';
END;
$body$;
REVOKE ALL ON FUNCTION pg_temp.fn_finish_local_installation(uuid, text) FROM PUBLIC;

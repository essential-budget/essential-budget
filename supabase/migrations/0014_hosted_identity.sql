-- Apply only to a fresh hosted installation with managed Auth already present.
DO $auth_prerequisites$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM eb_private.installation WHERE mode = 'hosted')
    OR to_regclass('auth.users') IS NULL OR to_regclass('auth.sessions') IS NULL
    OR to_regprocedure('auth.uid()') IS NULL
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role') THEN
    RAISE EXCEPTION 'EB_HOSTED_AUTH_REQUIRED' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM auth.users) THEN
    RAISE EXCEPTION 'EB_AUTH_RECONCILIATION_REQUIRED' USING ERRCODE = '55000';
  END IF;
END $auth_prerequisites$;

ALTER TABLE public.users ADD CONSTRAINT fk_users_auth
  FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;

CREATE FUNCTION eb_private.fn_sync_auth_user() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.users (id, email) VALUES (NEW.id, NULLIF(NEW.email, ''));
    INSERT INTO public.user_settings (user_id) VALUES (NEW.id);
    INSERT INTO public.notification_preferences (user_id) VALUES (NEW.id);
    INSERT INTO public.scope_revisions (kind, id) VALUES ('personal', NEW.id);
    -- User metadata is editable by the account holder. It confers no role.
  ELSE
    UPDATE public.users SET email = CASE WHEN NEW.deleted_at IS NULL THEN NULLIF(NEW.email, '') ELSE NULL END, version = version + 1,
      updated_at = date_trunc('milliseconds', CURRENT_TIMESTAMP)
      WHERE id = NEW.id AND email IS DISTINCT FROM CASE WHEN NEW.deleted_at IS NULL THEN NULLIF(NEW.email, '') ELSE NULL END;
  END IF;
  RETURN NEW;
END $function$;
CREATE TRIGGER tr_auth_user_sync AFTER INSERT OR UPDATE OF email, deleted_at ON auth.users
  FOR EACH ROW EXECUTE FUNCTION eb_private.fn_sync_auth_user();

CREATE OR REPLACE FUNCTION eb_private.fn_identity_active(target_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.users u JOIN auth.users a ON a.id = u.id
    WHERE u.id = target_user_id AND u.disabled_at IS NULL AND a.deleted_at IS NULL
      AND (a.banned_until IS NULL OR a.banned_until <= statement_timestamp()));
$function$;

CREATE FUNCTION eb_private.fn_guard_auth_lifecycle() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
BEGIN
  IF NEW.banned_until > statement_timestamp() OR NEW.deleted_at IS NOT NULL THEN
    PERFORM eb_private.fn_lock_identity();
    PERFORM eb_private.fn_assert_identity_removal(OLD.id);
  END IF;
  RETURN NEW;
END $function$;
CREATE TRIGGER tr_auth_lifecycle_guard BEFORE UPDATE OF banned_until, deleted_at ON auth.users
  FOR EACH ROW EXECUTE FUNCTION eb_private.fn_guard_auth_lifecycle();

-- The gateway validates token signatures/expiry and supplies the request claims.
-- A live session check additionally rejects a signed token after sign-out.
CREATE OR REPLACE FUNCTION eb_private.fn_current_actor() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE claims jsonb; actor uuid; session uuid;
BEGIN
  BEGIN
    claims := NULLIF(current_setting('request.jwt.claims', true), '')::jsonb;
    IF claims->>'role' IS DISTINCT FROM 'authenticated' THEN RETURN NULL; END IF;
    actor := auth.uid();
    session := (claims->>'session_id')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN RETURN NULL;
  END;
  RETURN (SELECT u.id FROM public.users u JOIN auth.users a ON a.id = u.id
    JOIN auth.sessions s ON s.user_id = u.id AND s.id = session
    WHERE u.id = actor AND u.disabled_at IS NULL AND a.deleted_at IS NULL
      AND (a.banned_until IS NULL OR a.banned_until <= statement_timestamp())
      AND (s.not_after IS NULL OR s.not_after > statement_timestamp()));
END $function$;

REVOKE ALL ON FUNCTION eb_private.fn_sync_auth_user(), eb_private.fn_guard_auth_lifecycle(), eb_private.fn_identity_active(uuid), eb_private.fn_current_actor() FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA public TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_session_bootstrap() TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_provision_first_owner(uuid) TO service_role;

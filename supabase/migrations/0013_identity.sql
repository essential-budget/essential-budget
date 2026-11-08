CREATE TABLE eb_private.identity_state (
  singleton boolean DEFAULT true CONSTRAINT idx_identity_state_pk PRIMARY KEY CONSTRAINT ck_identity_state_singleton CHECK (singleton),
  instance_id uuid NOT NULL DEFAULT public.fn_uuid_v7() CONSTRAINT idx_identity_state_instance UNIQUE,
  local_user_id uuid CONSTRAINT fk_identity_state_local_user REFERENCES public.users(id) ON DELETE RESTRICT,
  first_owner_id uuid,
  provisioned_at timestamptz,
  lock_revision public.nonnegative_integer NOT NULL DEFAULT 0,
  CONSTRAINT ck_identity_state_provisioned CHECK ((first_owner_id IS NULL) = (provisioned_at IS NULL))
);
INSERT INTO eb_private.identity_state DEFAULT VALUES;
REVOKE ALL ON eb_private.identity_state FROM PUBLIC;

-- A real row update also rejects a stale Repeatable Read snapshot. A lock alone
-- would not make its later owner-count read observe another committed removal.
CREATE FUNCTION eb_private.fn_lock_identity() RETURNS bigint
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
  UPDATE eb_private.identity_state SET lock_revision = lock_revision + 1 WHERE singleton RETURNING lock_revision;
$function$;

-- Hosted selection adds managed Auth bans to this active-identity predicate.
CREATE FUNCTION eb_private.fn_identity_active(target_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.users WHERE id = target_user_id AND disabled_at IS NULL);
$function$;

CREATE FUNCTION eb_private.fn_guard_instance_members() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
BEGIN
  PERFORM eb_private.fn_lock_identity();
  IF TG_OP = 'UPDATE' AND NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'EB_IMMUTABLE_IDENTITY' USING ERRCODE = '23514';
  END IF;
  IF TG_OP <> 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = NEW.user_id AND eb_private.fn_identity_active(id)) THEN
      RAISE EXCEPTION 'EB_INACTIVE_MEMBER' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    IF OLD.role = 'administrator' AND (TG_OP = 'DELETE' OR NEW.role <> 'administrator')
      AND NOT EXISTS (SELECT 1 FROM public.instance_members m JOIN public.users u ON u.id = m.user_id
        WHERE m.role = 'administrator' AND m.user_id <> OLD.user_id AND eb_private.fn_identity_active(u.id)) THEN
      RAISE EXCEPTION 'EB_LAST_INSTANCE_ADMINISTRATOR' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $function$;
CREATE TRIGGER tr_instance_members_guard BEFORE INSERT OR UPDATE OR DELETE ON public.instance_members
  FOR EACH ROW EXECUTE FUNCTION eb_private.fn_guard_instance_members();

CREATE FUNCTION eb_private.fn_guard_budget_members() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
BEGIN
  PERFORM eb_private.fn_lock_identity();
  IF TG_OP = 'UPDATE' AND (NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.budget_id IS DISTINCT FROM OLD.budget_id) THEN
    RAISE EXCEPTION 'EB_IMMUTABLE_IDENTITY' USING ERRCODE = '23514';
  END IF;
  IF TG_OP <> 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = NEW.user_id AND eb_private.fn_identity_active(id)) THEN
      RAISE EXCEPTION 'EB_INACTIVE_MEMBER' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    -- An explicit parent-budget deletion may cascade its access rows. Removing
    -- membership itself never deletes the budget.
    IF OLD.role = 'owner' AND (TG_OP = 'DELETE' OR NEW.role <> 'owner')
      AND EXISTS (SELECT 1 FROM public.budgets WHERE id = OLD.budget_id)
      AND NOT EXISTS (SELECT 1 FROM public.budget_access a JOIN public.users u ON u.id = a.user_id
        WHERE a.budget_id = OLD.budget_id AND a.role = 'owner' AND a.user_id <> OLD.user_id AND eb_private.fn_identity_active(u.id)) THEN
      RAISE EXCEPTION 'EB_LAST_BUDGET_OWNER' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $function$;
CREATE TRIGGER tr_budget_access_guard BEFORE INSERT OR UPDATE OR DELETE ON public.budget_access
  FOR EACH ROW EXECUTE FUNCTION eb_private.fn_guard_budget_members();

-- Caller holds the identity serialization row before checking removal or a ban.
CREATE FUNCTION eb_private.fn_assert_identity_removal(target_user_id uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
BEGIN
  IF EXISTS (SELECT 1 FROM eb_private.identity_state WHERE local_user_id = target_user_id) THEN
    RAISE EXCEPTION 'EB_LOCAL_IDENTITY_REQUIRES_ERASE' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM public.instance_members WHERE user_id = target_user_id AND role = 'administrator')
    AND NOT EXISTS (SELECT 1 FROM public.instance_members m JOIN public.users u ON u.id = m.user_id
      WHERE m.user_id <> target_user_id AND m.role = 'administrator' AND eb_private.fn_identity_active(u.id)) THEN
    RAISE EXCEPTION 'EB_LAST_INSTANCE_ADMINISTRATOR' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM public.budget_access mine WHERE mine.user_id = target_user_id AND mine.role = 'owner'
    AND NOT EXISTS (SELECT 1 FROM public.budget_access other JOIN public.users u ON u.id = other.user_id
      WHERE other.budget_id = mine.budget_id AND other.user_id <> target_user_id AND other.role = 'owner' AND eb_private.fn_identity_active(u.id))) THEN
    RAISE EXCEPTION 'EB_LAST_BUDGET_OWNER' USING ERRCODE = '23514';
  END IF;
  RETURN true;
END $function$;

CREATE FUNCTION eb_private.fn_guard_user_lifecycle() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id THEN RAISE EXCEPTION 'EB_IMMUTABLE_IDENTITY' USING ERRCODE = '23514'; END IF;
    IF NEW.disabled_at IS NULL THEN RETURN NEW; END IF;
  END IF;
  PERFORM eb_private.fn_lock_identity();
  PERFORM eb_private.fn_assert_identity_removal(OLD.id);
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $function$;
CREATE TRIGGER tr_users_lifecycle BEFORE UPDATE OF id, disabled_at OR DELETE ON public.users
  FOR EACH ROW EXECUTE FUNCTION eb_private.fn_guard_user_lifecycle();

-- Hosted selection replaces this function with the Auth session boundary.
CREATE FUNCTION eb_private.fn_current_actor() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
  SELECT u.id FROM eb_private.installation i
  JOIN eb_private.identity_state s ON s.singleton = i.singleton
  JOIN public.users u ON u.id = s.local_user_id AND u.disabled_at IS NULL
  WHERE i.mode = 'local';
$function$;

CREATE FUNCTION public.fn_initialize_local_identity() RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM eb_private.installation WHERE mode = 'local') THEN
    RAISE EXCEPTION 'EB_WRONG_IDENTITY_MODE' USING ERRCODE = '42501';
  END IF;
  PERFORM eb_private.fn_lock_identity();
  SELECT local_user_id INTO actor FROM eb_private.identity_state WHERE singleton;
  IF actor IS NOT NULL THEN RETURN actor; END IF;
  IF EXISTS (SELECT 1 FROM public.users) THEN
    RAISE EXCEPTION 'EB_IDENTITY_ALREADY_PRESENT' USING ERRCODE = '23514';
  END IF;
  actor := public.fn_uuid_v7();
  INSERT INTO public.users (id) VALUES (actor);
  INSERT INTO public.instance_members (user_id, role) VALUES (actor, 'administrator');
  INSERT INTO public.user_settings (user_id) VALUES (actor);
  INSERT INTO public.notification_preferences (user_id) VALUES (actor);
  INSERT INTO public.scope_revisions (kind, id) VALUES ('personal', actor);
  INSERT INTO public.scope_revisions (kind, id) SELECT 'instance', instance_id FROM eb_private.identity_state;
  UPDATE eb_private.identity_state SET local_user_id = actor, first_owner_id = actor, provisioned_at = date_trunc('milliseconds', CURRENT_TIMESTAMP) WHERE singleton;
  RETURN actor;
END $function$;

-- Execution is granted only to the hosted provisioning authority, in the hosted
-- migration. The coordinator must verify disabled signup before creating Auth users.
CREATE FUNCTION public.fn_provision_first_owner(target_user_id uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE existing_owner uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM eb_private.installation WHERE mode = 'hosted') THEN
    RAISE EXCEPTION 'EB_WRONG_IDENTITY_MODE' USING ERRCODE = '42501';
  END IF;
  PERFORM eb_private.fn_lock_identity();
  SELECT first_owner_id INTO existing_owner FROM eb_private.identity_state WHERE singleton;
  IF existing_owner IS NOT NULL THEN
    IF existing_owner = target_user_id THEN RETURN existing_owner; END IF;
    RAISE EXCEPTION 'EB_OWNER_ALREADY_PROVISIONED' USING ERRCODE = '23514';
  END IF;
  IF target_user_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.users WHERE id = target_user_id AND disabled_at IS NULL)
    OR EXISTS (SELECT 1 FROM public.instance_members WHERE role = 'administrator') THEN
    RAISE EXCEPTION 'EB_INVALID_FIRST_OWNER' USING ERRCODE = '23514';
  END IF;
  INSERT INTO public.instance_members (user_id, role) VALUES (target_user_id, 'administrator')
    ON CONFLICT (user_id) DO UPDATE SET role = 'administrator', version = public.instance_members.version + 1;
  INSERT INTO public.scope_revisions (kind, id) SELECT 'instance', instance_id FROM eb_private.identity_state ON CONFLICT DO NOTHING;
  UPDATE eb_private.identity_state SET first_owner_id = target_user_id, provisioned_at = date_trunc('milliseconds', CURRENT_TIMESTAMP) WHERE singleton;
  RETURN target_user_id;
END $function$;

CREATE FUNCTION public.fn_session_bootstrap() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $function$
DECLARE actor uuid; instance uuid; runtime_mode text; member_role text; result jsonb;
BEGIN
  SELECT s.instance_id, i.mode INTO instance, runtime_mode
    FROM eb_private.identity_state s JOIN eb_private.installation i USING (singleton);
  actor := eb_private.fn_current_actor();
  IF actor IS NULL THEN
    IF runtime_mode = 'local' AND NOT EXISTS (SELECT 1 FROM eb_private.identity_state WHERE local_user_id IS NOT NULL) THEN
      RETURN jsonb_build_object('state', 'setup-required', 'mode', runtime_mode, 'instanceId', instance);
    END IF;
    RAISE EXCEPTION 'EB_UNAUTHENTICATED' USING ERRCODE = '42501';
  END IF;
  SELECT role INTO member_role FROM public.instance_members WHERE user_id = actor;
  IF member_role IS NULL THEN
    RETURN jsonb_build_object('state', 'membership-required', 'mode', runtime_mode, 'instanceId', instance, 'userId', actor);
  END IF;
  SELECT jsonb_build_object(
    'state', 'ready', 'mode', runtime_mode, 'instanceId', instance,
    'user', jsonb_build_object('id', u.id, 'email', u.email),
    'instanceRole', member_role,
    'preferences', jsonb_build_object('language', s.interface_language, 'formatLocale', s.format_locale, 'appearance', s.appearance),
    'timezone', s.timezone, 'selectedBudgetId', s.last_selected_budget_id,
    'localRecoveryRequired', runtime_mode = 'local',
    'scopeRevision', COALESCE((SELECT revision FROM public.scope_revisions WHERE kind = 'personal' AND id = actor), 0),
    'budgets', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'currency', b.currency,
        'permission', a.role, 'version', b.version) ORDER BY COALESCE(o.sort_order, 0), b.id)
      FROM public.budget_access a JOIN public.budgets b ON b.id = a.budget_id
      LEFT JOIN public.user_budget_sort o ON o.budget_id = b.id AND o.user_id = actor
      WHERE a.user_id = actor), '[]'::jsonb)) INTO result
    FROM public.users u JOIN public.user_settings s ON s.user_id = u.id WHERE u.id = actor;
  IF result IS NULL THEN RAISE EXCEPTION 'EB_IDENTITY_INCOMPLETE' USING ERRCODE = '23514'; END IF;
  RETURN result;
END $function$;

-- Schema-specific PUBLIC defaults survive a global default revocation.
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA eb_private FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_initialize_local_identity(), public.fn_provision_first_owner(uuid), public.fn_session_bootstrap() FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA eb_private REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

DO $identity_privileges$
DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') LOOP
    EXECUTE format('REVOKE ALL ON eb_private.identity_state FROM %I', role_name);
    EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA eb_private FROM %I', role_name);
    EXECUTE format('REVOKE ALL ON FUNCTION public.fn_initialize_local_identity(), public.fn_provision_first_owner(uuid), public.fn_session_bootstrap() FROM %I', role_name);
    EXECUTE format('ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM %I', role_name);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA eb_private REVOKE EXECUTE ON FUNCTIONS FROM %I', role_name);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA eb_private REVOKE ALL ON TABLES FROM %I', role_name);
  END LOOP;
END $identity_privileges$;

DO $local_role$
BEGIN
  IF EXISTS (SELECT 1 FROM eb_private.installation WHERE mode = 'local') THEN
    -- A pre-existing cluster role may own objects or hold indirect/default grants.
    -- Fresh installation must not adopt it; ledger replay skips this creation.
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'eb_local_app') THEN
      RAISE EXCEPTION 'EB_UNSAFE_LOCAL_ROLE' USING ERRCODE = '42501';
    END IF;
    CREATE ROLE eb_local_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
    GRANT USAGE ON SCHEMA public TO eb_local_app;
    GRANT EXECUTE ON FUNCTION public.fn_initialize_local_identity(), public.fn_session_bootstrap() TO eb_local_app;
  END IF;
END $local_role$;

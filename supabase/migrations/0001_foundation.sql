-- Shared PostgreSQL 17 primitives. Application roles receive no access here.
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;
DO $extension$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_extension e
    JOIN pg_catalog.pg_namespace n ON n.oid = e.extnamespace
    WHERE e.extname = 'pg_trgm' AND n.nspname = 'extensions'
  ) THEN RAISE EXCEPTION 'EB_EXTENSION_SCHEMA_MISMATCH'; END IF;
END $extension$;

REVOKE CREATE ON SCHEMA public FROM PUBLIC;
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

CREATE DOMAIN public.minor_units AS bigint
  CONSTRAINT ck_minor_units_safe CHECK (VALUE BETWEEN -9007199254740991 AND 9007199254740991);
CREATE DOMAIN public.positive_integer AS bigint
  CONSTRAINT ck_positive_integer_safe CHECK (VALUE BETWEEN 1 AND 9007199254740991);
CREATE DOMAIN public.nonnegative_integer AS bigint
  CONSTRAINT ck_nonnegative_integer_safe CHECK (VALUE BETWEEN 0 AND 9007199254740991);
CREATE DOMAIN public.date_only AS date
  CONSTRAINT ck_date_only_supported CHECK (VALUE BETWEEN DATE '0001-01-01' AND DATE '9999-12-31');
CREATE DOMAIN public.sort_rank AS numeric(24, 8)
  CONSTRAINT ck_sort_rank_finite CHECK (VALUE > '-Infinity'::numeric AND VALUE < 'Infinity'::numeric);

-- RFC 9562 layout: 48 timestamp bits, version 7, 12 random bits, variant, 62 random bits.
-- This helper accepts explicit entropy/time for independent conformance vectors.
CREATE FUNCTION eb_private.fn_uuid_v7_parts(milliseconds bigint, entropy uuid)
RETURNS uuid
LANGUAGE plpgsql IMMUTABLE STRICT
SET search_path = pg_catalog
AS $uuid$
DECLARE random_hex text;
BEGIN
  IF milliseconds < 0 OR milliseconds > 281474976710655 THEN
    RAISE EXCEPTION 'EB_INVALID_UUID_TIMESTAMP' USING ERRCODE = '22023';
  END IF;
  random_hex := encode(uuid_send(entropy), 'hex');
  IF substring(random_hex FROM 17 FOR 1) NOT IN ('8', '9', 'a', 'b') THEN
    RAISE EXCEPTION 'EB_INVALID_UUID_ENTROPY' USING ERRCODE = '22023';
  END IF;
  RETURN (lpad(to_hex(milliseconds), 12, '0') || '7' ||
    substring(random_hex FROM 14 FOR 3) || substring(random_hex FROM 17 FOR 16))::uuid;
END $uuid$;

CREATE FUNCTION public.fn_uuid_v7()
RETURNS uuid
LANGUAGE sql VOLATILE
SET search_path = pg_catalog
AS $uuid$
  SELECT eb_private.fn_uuid_v7_parts(
    floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    gen_random_uuid()
  );
$uuid$;

CREATE TABLE public.users (
  id uuid CONSTRAINT idx_users_pk PRIMARY KEY,
  email text,
  disabled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1
);

CREATE TABLE public.instance_members (
  user_id uuid CONSTRAINT idx_instance_members_pk PRIMARY KEY
    CONSTRAINT fk_instance_members_user REFERENCES public.users(id) ON DELETE CASCADE,
  role text NOT NULL CONSTRAINT ck_instance_members_role CHECK (role IN ('member', 'administrator')),
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1
);

CREATE TABLE public.user_settings (
  user_id uuid CONSTRAINT idx_user_settings_pk PRIMARY KEY
    CONSTRAINT fk_user_settings_user REFERENCES public.users(id) ON DELETE CASCADE,
  interface_language text NOT NULL DEFAULT 'en' CONSTRAINT ck_user_settings_language CHECK (interface_language IN ('en', 'es')),
  format_locale text NOT NULL DEFAULT 'en-US',
  timezone text NOT NULL DEFAULT 'UTC',
  appearance text NOT NULL DEFAULT 'device' CONSTRAINT ck_user_settings_appearance CHECK (appearance IN ('device', 'light', 'dark')),
  search_language text NOT NULL DEFAULT 'english',
  last_selected_budget_id uuid,
  date_format text NOT NULL DEFAULT 'locale',
  font_size text NOT NULL DEFAULT 'medium' CONSTRAINT ck_user_settings_font_size CHECK (font_size IN ('small', 'medium', 'large')),
  single_tap_edit boolean NOT NULL DEFAULT false,
  theme_id uuid,
  icon_set_id uuid,
  planner_preferences jsonb NOT NULL DEFAULT '{}' CONSTRAINT ck_user_settings_planner CHECK (jsonb_typeof(planner_preferences) = 'object'),
  chart_preferences jsonb NOT NULL DEFAULT '{}' CONSTRAINT ck_user_settings_chart CHECK (jsonb_typeof(chart_preferences) = 'object'),
  provider_preferences jsonb NOT NULL DEFAULT '{}' CONSTRAINT ck_user_settings_providers CHECK (jsonb_typeof(provider_preferences) = 'object'),
  planner_header_type text NOT NULL DEFAULT 'month' CONSTRAINT ck_user_settings_header CHECK (planner_header_type IN ('month', 'week')),
  max_events_per_day integer NOT NULL DEFAULT 5 CONSTRAINT ck_user_settings_event_count CHECK (max_events_per_day BETWEEN 1 AND 100),
  ai_enabled boolean NOT NULL DEFAULT false,
  ai_reasoning_level text NOT NULL DEFAULT 'medium' CONSTRAINT ck_user_settings_reasoning CHECK (ai_reasoning_level IN ('low', 'medium', 'high')),
  welcome_complete boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1
);

CREATE TABLE public.currencies (
  code text CONSTRAINT idx_currencies_pk PRIMARY KEY CONSTRAINT ck_currency_code CHECK (code ~ '^[A-Z]{3}$'),
  minor_digits integer NOT NULL CONSTRAINT ck_currency_minor_digits CHECK (minor_digits BETWEEN 0 AND 4)
);

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.instance_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.currencies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.users, public.instance_members, public.user_settings, public.currencies FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_uuid_v7(), eb_private.fn_uuid_v7_parts(bigint, uuid) FROM PUBLIC;

-- Hosted projects may have explicit role defaults in addition to PUBLIC grants.
DO $privileges$
DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') LOOP
    EXECUTE format('REVOKE ALL ON public.users, public.instance_members, public.user_settings, public.currencies FROM %I', role_name);
    EXECUTE format('REVOKE ALL ON FUNCTION public.fn_uuid_v7(), eb_private.fn_uuid_v7_parts(bigint, uuid) FROM %I', role_name);
    EXECUTE format('REVOKE ALL ON SCHEMA eb_private FROM %I', role_name);
    EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA eb_private FROM %I', role_name);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', role_name);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM %I', role_name);
  END LOOP;
END $privileges$;

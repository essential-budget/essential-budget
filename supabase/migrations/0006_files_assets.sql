-- Immutable object ownership outlives live owners so pinned recovery files cannot cascade away.
-- Confirmation must validate a live owner and actual bytes before making an object readable.
CREATE TABLE public.file_objects (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_file_objects_pk PRIMARY KEY,
  owner_user_id uuid,
  budget_id uuid,
  kind text NOT NULL CONSTRAINT ck_file_objects_kind CHECK (kind IN ('image', 'document', 'archive-part', 'encrypted-key')),
  state text NOT NULL DEFAULT 'pending' CONSTRAINT ck_file_objects_state CHECK (state IN ('pending', 'confirmed', 'deleting')),
  mime_type text NOT NULL CONSTRAINT ck_file_objects_mime CHECK (mime_type ~ '^[a-z]+/[a-z0-9.+-]+$'),
  sha256 text NOT NULL CONSTRAINT ck_file_objects_digest CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  byte_size public.positive_integer NOT NULL,
  width integer,
  height integer,
  confirmed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  CONSTRAINT ck_file_objects_owner CHECK (num_nonnulls(owner_user_id, budget_id) = 1),
  CONSTRAINT ck_file_objects_image CHECK (
    (kind = 'image' AND mime_type IN ('image/png', 'image/jpeg', 'image/webp')
      AND byte_size <= 2097152 AND width IS NOT NULL AND width > 0 AND height IS NOT NULL AND height > 0)
    OR (kind <> 'image' AND mime_type NOT LIKE 'image/%' AND width IS NULL AND height IS NULL)
  ),
  CONSTRAINT ck_file_objects_confirmation CHECK (state <> 'confirmed' OR confirmed_at IS NOT NULL),
  CONSTRAINT idx_file_objects_personal UNIQUE (owner_user_id, id),
  CONSTRAINT idx_file_objects_budget UNIQUE (budget_id, id)
);
CREATE INDEX idx_file_objects_budget_hash ON public.file_objects(budget_id, sha256);
CREATE INDEX idx_file_objects_personal_hash ON public.file_objects(owner_user_id, sha256);

CREATE TABLE public.upload_staging (
  object_id uuid CONSTRAINT idx_upload_staging_pk PRIMARY KEY
    CONSTRAINT fk_upload_staging_object REFERENCES public.file_objects(id) ON DELETE RESTRICT,
  actor_id uuid NOT NULL CONSTRAINT fk_upload_staging_actor REFERENCES public.users(id) ON DELETE RESTRICT,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  CONSTRAINT ck_upload_staging_expiry CHECK (expires_at > created_at)
);
CREATE INDEX idx_upload_staging_expiry ON public.upload_staging(expires_at);

CREATE TABLE public.pending_object_deletions (
  object_id uuid CONSTRAINT idx_pending_object_deletions_pk PRIMARY KEY
    CONSTRAINT fk_pending_object_deletions_object REFERENCES public.file_objects(id) ON DELETE RESTRICT,
  attempts public.nonnegative_integer NOT NULL DEFAULT 0,
  last_error_code text,
  next_attempt_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP)
);
CREATE INDEX idx_pending_object_deletions_due ON public.pending_object_deletions(next_attempt_at);

CREATE TABLE public.backup_generations (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_backup_generations_pk PRIMARY KEY,
  owner_user_id uuid NOT NULL,
  budget_id uuid,
  scope text NOT NULL CONSTRAINT ck_backup_generations_scope CHECK (scope IN ('local-instance', 'budget', 'personal-assets')),
  scope_id uuid GENERATED ALWAYS AS (COALESCE(budget_id, owner_user_id)) STORED,
  parent_id uuid,
  kind text NOT NULL CONSTRAINT ck_backup_generations_kind CHECK (kind IN ('full', 'incremental', 'logical')),
  state text NOT NULL DEFAULT 'pending' CONSTRAINT ck_backup_generations_state CHECK (state IN ('pending', 'verified', 'published', 'retired')),
  format_version public.positive_integer NOT NULL,
  schema_checksum text NOT NULL CONSTRAINT ck_backup_generations_schema CHECK (schema_checksum ~ '^[a-f0-9]{64}$'),
  key_fingerprint text NOT NULL CONSTRAINT ck_backup_generations_key CHECK (key_fingerprint ~ '^[a-f0-9]{64}$'),
  manifest_object_id uuid,
  manifest_owner_user_id uuid GENERATED ALWAYS AS (CASE WHEN budget_id IS NULL THEN owner_user_id ELSE NULL END) STORED,
  manifest_sha256 text CONSTRAINT ck_backup_generations_digest CHECK (manifest_sha256 ~ '^[a-f0-9]{64}$'),
  verified_at timestamptz,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT ck_backup_generations_owner CHECK ((scope = 'budget') = (budget_id IS NOT NULL)),
  CONSTRAINT ck_backup_generations_parent CHECK ((kind = 'incremental') = (parent_id IS NOT NULL) AND parent_id IS DISTINCT FROM id),
  CONSTRAINT ck_backup_generations_verification CHECK (state = 'pending' OR (verified_at IS NOT NULL AND manifest_object_id IS NOT NULL AND manifest_sha256 IS NOT NULL)),
  CONSTRAINT ck_backup_generations_publication CHECK (state <> 'published' OR published_at IS NOT NULL),
  CONSTRAINT idx_backup_generations_scope UNIQUE (scope, scope_id, id),
  CONSTRAINT fk_backup_generations_manifest_personal FOREIGN KEY (manifest_owner_user_id, manifest_object_id) REFERENCES public.file_objects(owner_user_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_backup_generations_manifest_budget FOREIGN KEY (budget_id, manifest_object_id) REFERENCES public.file_objects(budget_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_backup_generations_parent FOREIGN KEY (scope, scope_id, parent_id)
    REFERENCES public.backup_generations(scope, scope_id, id) ON DELETE RESTRICT
);
CREATE INDEX idx_backup_generations_retention ON public.backup_generations(owner_user_id, scope, scope_id, created_at DESC);

CREATE TABLE public.backup_current (
  scope text NOT NULL,
  scope_id uuid NOT NULL,
  generation_id uuid NOT NULL,
  CONSTRAINT idx_backup_current_pk PRIMARY KEY (scope, scope_id),
  CONSTRAINT fk_backup_current_generation FOREIGN KEY (scope, scope_id, generation_id)
    REFERENCES public.backup_generations(scope, scope_id, id) ON DELETE RESTRICT
);

CREATE TABLE public.object_pins (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_object_pins_pk PRIMARY KEY,
  object_id uuid NOT NULL CONSTRAINT fk_object_pins_object REFERENCES public.file_objects(id) ON DELETE RESTRICT,
  kind text NOT NULL CONSTRAINT ck_object_pins_kind CHECK (kind IN ('backup', 'download', 'job')),
  generation_id uuid CONSTRAINT fk_object_pins_generation REFERENCES public.backup_generations(id) ON DELETE CASCADE,
  download_id uuid,
  job_id uuid,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  CONSTRAINT ck_object_pins_purpose CHECK (
    (kind = 'backup' AND generation_id IS NOT NULL AND download_id IS NULL AND job_id IS NULL AND expires_at IS NULL)
    OR (kind = 'download' AND generation_id IS NULL AND download_id IS NOT NULL AND job_id IS NULL AND expires_at IS NOT NULL)
    OR (kind = 'job' AND generation_id IS NULL AND download_id IS NULL AND job_id IS NOT NULL AND expires_at IS NOT NULL)
  ),
  CONSTRAINT ck_object_pins_expiry CHECK (expires_at IS NULL OR expires_at > created_at),
  CONSTRAINT idx_object_pins_owner UNIQUE NULLS NOT DISTINCT (object_id, kind, generation_id, download_id, job_id)
);
CREATE INDEX idx_object_pins_expiry ON public.object_pins(expires_at) WHERE expires_at IS NOT NULL;

CREATE TABLE public.user_themes (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_user_themes_pk PRIMARY KEY,
  owner_user_id uuid NOT NULL CONSTRAINT fk_user_themes_owner REFERENCES public.users(id) ON DELETE CASCADE,
  name text NOT NULL CONSTRAINT ck_user_themes_name CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  description text,
  theme_data jsonb NOT NULL CONSTRAINT ck_user_themes_data CHECK (jsonb_typeof(theme_data) = 'object'),
  prompts jsonb,
  style_preset text,
  is_ai_generated boolean NOT NULL DEFAULT false,
  search_language text NOT NULL DEFAULT 'english',
  search_vector tsvector,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_user_themes_owner UNIQUE (owner_user_id, id)
);
CREATE INDEX idx_user_themes_search ON public.user_themes USING gin(search_vector);

CREATE TABLE public.icon_sets (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_icon_sets_pk PRIMARY KEY,
  owner_user_id uuid NOT NULL CONSTRAINT fk_icon_sets_owner REFERENCES public.users(id) ON DELETE CASCADE,
  name text NOT NULL CONSTRAINT ck_icon_sets_name CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  description text,
  icon_style text,
  line_thickness text NOT NULL DEFAULT 'thick' CONSTRAINT ck_icon_sets_thickness CHECK (line_thickness IN ('thin', 'medium', 'thick')),
  corner_smoothing integer NOT NULL DEFAULT 77 CONSTRAINT ck_icon_sets_smoothing CHECK (corner_smoothing BETWEEN 0 AND 100),
  use_defaults boolean NOT NULL DEFAULT false,
  search_language text NOT NULL DEFAULT 'english',
  search_vector tsvector,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_icon_sets_owner UNIQUE (owner_user_id, id)
);
CREATE INDEX idx_icon_sets_search ON public.icon_sets USING gin(search_vector);

CREATE TABLE public.icon_set_items (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_icon_set_items_pk PRIMARY KEY,
  owner_user_id uuid NOT NULL,
  icon_set_id uuid NOT NULL,
  key text NOT NULL CONSTRAINT ck_icon_set_items_key CHECK (length(key) BETWEEN 1 AND 200),
  name text NOT NULL,
  description text NOT NULL DEFAULT '' CONSTRAINT ck_icon_set_items_description CHECK (length(description) <= 300),
  object_id uuid,
  status text NOT NULL DEFAULT 'pending' CONSTRAINT ck_icon_set_items_status CHECK (status IN ('pending', 'generating', 'generated', 'failed')),
  error_code text,
  category text,
  tags text[] NOT NULL DEFAULT '{}',
  expanded_description text,
  corner_smoothing integer CONSTRAINT ck_icon_set_items_smoothing CHECK (corner_smoothing BETWEEN 0 AND 100),
  generated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_icon_set_items_key UNIQUE (icon_set_id, key),
  CONSTRAINT idx_icon_set_items_scope UNIQUE (owner_user_id, icon_set_id, id),
  CONSTRAINT ck_icon_set_items_generated CHECK (status <> 'generated' OR (object_id IS NOT NULL AND generated_at IS NOT NULL)),
  CONSTRAINT fk_icon_set_items_set FOREIGN KEY (owner_user_id, icon_set_id) REFERENCES public.icon_sets(owner_user_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_icon_set_items_object FOREIGN KEY (owner_user_id, object_id) REFERENCES public.file_objects(owner_user_id, id) ON DELETE RESTRICT
);

CREATE TABLE public.user_icon_overrides (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_user_icon_overrides_pk PRIMARY KEY,
  owner_user_id uuid NOT NULL,
  icon_set_id uuid NOT NULL,
  base_icon_id uuid,
  key text NOT NULL,
  name text,
  description text CONSTRAINT ck_user_icon_overrides_description CHECK (length(description) <= 300),
  object_id uuid,
  is_hidden boolean NOT NULL DEFAULT false,
  is_addition boolean NOT NULL DEFAULT false,
  category text,
  tags text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_user_icon_overrides_key UNIQUE (owner_user_id, icon_set_id, key),
  CONSTRAINT fk_user_icon_overrides_set FOREIGN KEY (owner_user_id, icon_set_id) REFERENCES public.icon_sets(owner_user_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_user_icon_overrides_base FOREIGN KEY (owner_user_id, icon_set_id, base_icon_id) REFERENCES public.icon_set_items(owner_user_id, icon_set_id, id) ON DELETE SET NULL (base_icon_id),
  CONSTRAINT fk_user_icon_overrides_object FOREIGN KEY (owner_user_id, object_id) REFERENCES public.file_objects(owner_user_id, id) ON DELETE RESTRICT
);

CREATE TABLE public.asset_revisions (
  owner_user_id uuid NOT NULL CONSTRAINT fk_asset_revisions_owner REFERENCES public.users(id) ON DELETE CASCADE,
  kind text NOT NULL CONSTRAINT ck_asset_revisions_kind CHECK (kind IN ('theme-list', 'icon-list', 'icon-overrides')),
  asset_id uuid,
  revision public.nonnegative_integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  CONSTRAINT idx_asset_revisions_scope UNIQUE NULLS NOT DISTINCT (owner_user_id, kind, asset_id),
  CONSTRAINT ck_asset_revisions_scope CHECK ((kind = 'icon-overrides') = (asset_id IS NOT NULL)),
  CONSTRAINT fk_asset_revisions_set FOREIGN KEY (owner_user_id, asset_id) REFERENCES public.icon_sets(owner_user_id, id) ON DELETE CASCADE
);

ALTER TABLE public.budgets
  ADD CONSTRAINT fk_budgets_theme FOREIGN KEY (theme_id) REFERENCES public.user_themes(id) ON DELETE SET NULL,
  ADD CONSTRAINT fk_budgets_icons FOREIGN KEY (icon_set_id) REFERENCES public.icon_sets(id) ON DELETE SET NULL;
ALTER TABLE public.user_settings
  ADD CONSTRAINT fk_user_settings_theme FOREIGN KEY (user_id, theme_id) REFERENCES public.user_themes(owner_user_id, id) ON DELETE SET NULL (theme_id),
  ADD CONSTRAINT fk_user_settings_icons FOREIGN KEY (user_id, icon_set_id) REFERENCES public.icon_sets(owner_user_id, id) ON DELETE SET NULL (icon_set_id);

DO $privileges$
DECLARE table_name text; role_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['file_objects', 'upload_staging', 'pending_object_deletions', 'backup_generations', 'backup_current', 'object_pins', 'user_themes', 'icon_sets', 'icon_set_items', 'user_icon_overrides', 'asset_revisions'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', table_name);
    FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM %I', table_name, role_name);
    END LOOP;
  END LOOP;
END $privileges$;

CREATE DOMAIN public.positive_quantity AS numeric(24,8)
  CONSTRAINT ck_positive_quantity CHECK (VALUE > 0 AND VALUE <= 9007199254740991);

-- GS1 General Specifications 7.9.1: alternating weights from the rightmost data digit.
-- Shape is checked before casts; checksum validity does not attest physical decoding.
CREATE FUNCTION eb_private.fn_valid_gtin14(value text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog
AS $function$
  SELECT CASE WHEN value !~ '^[0-9]{14}$' OR value = '00000000000000' THEN false
    ELSE (SELECT sum(substr(value, position, 1)::integer * CASE WHEN position % 2 = 1 THEN 3 ELSE 1 END) % 10 = 0
      FROM generate_series(1, 14) AS digits(position)) END;
$function$;
CREATE DOMAIN public.gtin14 AS text CONSTRAINT ck_gtin14 CHECK (eb_private.fn_valid_gtin14(VALUE));
CREATE DOMAIN public.package_unit AS text
  CONSTRAINT ck_package_unit CHECK (VALUE IN ('oz', 'lb', 'g', 'kg', 'floz', 'pt', 'qt', 'gal', 'ml', 'l'));

CREATE TABLE public.product_records (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_product_records_pk PRIMARY KEY,
  owner_user_id uuid CONSTRAINT fk_product_records_user REFERENCES public.users(id) ON DELETE CASCADE,
  budget_id uuid CONSTRAINT fk_product_records_budget REFERENCES public.budgets(id) ON DELETE CASCADE,
  gtin public.gtin14 NOT NULL,
  gtin_provenance text NOT NULL CONSTRAINT ck_product_records_gtin_provenance CHECK (gtin_provenance IN ('decoder_verified', 'typed', 'remembered')),
  name text CONSTRAINT ck_product_records_name CHECK (length(btrim(name)) > 0),
  name_provenance text CONSTRAINT ck_product_records_name_provenance CHECK (name_provenance IN ('camera_read', 'typed', 'remembered', 'model_guessed')),
  size_quantity public.positive_quantity,
  size_unit public.package_unit,
  pack_count public.positive_integer CONSTRAINT ck_product_records_pack CHECK (pack_count > 1),
  size_provenance text CONSTRAINT ck_product_records_size_provenance CHECK (size_provenance IN ('camera_read', 'typed', 'remembered', 'model_guessed')),
  photo_id uuid,
  photo_provenance text CONSTRAINT ck_product_records_photo_provenance CHECK (photo_provenance IN ('camera_read', 'remembered')),
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT ck_product_records_owner CHECK (num_nonnulls(owner_user_id, budget_id) = 1),
  CONSTRAINT ck_product_records_name_pair CHECK ((name IS NULL) = (name_provenance IS NULL)),
  CONSTRAINT ck_product_records_size_pair CHECK ((size_quantity IS NULL) = (size_unit IS NULL)
    AND (size_provenance IS NOT NULL) = (size_quantity IS NOT NULL OR pack_count IS NOT NULL)),
  CONSTRAINT ck_product_records_photo_pair CHECK ((photo_id IS NULL) = (photo_provenance IS NULL)),
  CONSTRAINT idx_product_records_user_gtin UNIQUE (owner_user_id, gtin),
  CONSTRAINT idx_product_records_budget_gtin UNIQUE (budget_id, gtin),
  CONSTRAINT idx_product_records_user_id UNIQUE (owner_user_id, id),
  CONSTRAINT idx_product_records_budget_id UNIQUE (budget_id, id),
  CONSTRAINT fk_product_records_personal_photo FOREIGN KEY (owner_user_id, photo_id) REFERENCES public.file_objects(owner_user_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_product_records_budget_photo FOREIGN KEY (budget_id, photo_id) REFERENCES public.file_objects(budget_id, id) ON DELETE RESTRICT
);

CREATE TABLE public.product_pairings (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_product_pairings_pk PRIMARY KEY,
  owner_user_id uuid,
  budget_id uuid,
  merchant_key text NOT NULL CONSTRAINT ck_product_pairings_merchant CHECK (length(btrim(merchant_key)) > 0),
  abbreviation text NOT NULL CONSTRAINT ck_product_pairings_abbreviation CHECK (length(btrim(abbreviation)) > 0),
  gtin public.gtin14 NOT NULL,
  provenance text NOT NULL CONSTRAINT ck_product_pairings_provenance CHECK (provenance IN ('decoder_verified', 'typed', 'remembered')),
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT ck_product_pairings_owner CHECK (num_nonnulls(owner_user_id, budget_id) = 1),
  CONSTRAINT idx_product_pairings_key UNIQUE NULLS NOT DISTINCT (owner_user_id, budget_id, merchant_key, abbreviation),
  CONSTRAINT fk_product_pairings_personal FOREIGN KEY (owner_user_id, gtin) REFERENCES public.product_records(owner_user_id, gtin) ON DELETE CASCADE,
  CONSTRAINT fk_product_pairings_budget FOREIGN KEY (budget_id, gtin) REFERENCES public.product_records(budget_id, gtin) ON DELETE CASCADE
);

CREATE TABLE public.product_names (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_product_names_pk PRIMARY KEY,
  owner_user_id uuid CONSTRAINT fk_product_names_user REFERENCES public.users(id) ON DELETE CASCADE,
  budget_id uuid CONSTRAINT fk_product_names_budget REFERENCES public.budgets(id) ON DELETE CASCADE,
  gtin public.gtin14,
  merchant_key text CONSTRAINT ck_product_names_merchant CHECK (length(btrim(merchant_key)) > 0),
  abbreviation text CONSTRAINT ck_product_names_abbreviation CHECK (length(btrim(abbreviation)) > 0),
  name text NOT NULL CONSTRAINT ck_product_names_name CHECK (length(btrim(name)) > 0),
  provenance text NOT NULL CONSTRAINT ck_product_names_provenance CHECK (provenance IN ('camera_read', 'typed', 'remembered', 'model_guessed')),
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT ck_product_names_owner CHECK (num_nonnulls(owner_user_id, budget_id) = 1),
  CONSTRAINT ck_product_names_key CHECK ((merchant_key IS NULL) = (abbreviation IS NULL) AND (gtin IS NOT NULL OR abbreviation IS NOT NULL)),
  CONSTRAINT idx_product_names_user_gtin UNIQUE (owner_user_id, gtin),
  CONSTRAINT idx_product_names_budget_gtin UNIQUE (budget_id, gtin),
  CONSTRAINT idx_product_names_user_label UNIQUE (owner_user_id, merchant_key, abbreviation),
  CONSTRAINT idx_product_names_budget_label UNIQUE (budget_id, merchant_key, abbreviation)
);

-- Observations carry no authoritative GTIN/provenance field. Confirmation owns promotion.
CREATE TABLE public.package_reads (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_package_reads_pk PRIMARY KEY,
  actor_id uuid NOT NULL CONSTRAINT fk_package_reads_actor REFERENCES public.users(id) ON DELETE CASCADE,
  budget_id uuid NOT NULL CONSTRAINT fk_package_reads_budget REFERENCES public.budgets(id) ON DELETE CASCADE,
  photo_sha256 text NOT NULL CONSTRAINT ck_package_reads_hash CHECK (photo_sha256 ~ '^[a-f0-9]{64}$'),
  name text,
  size_quantity public.positive_quantity,
  size_unit public.package_unit,
  pack_count public.positive_integer CONSTRAINT ck_package_reads_pack CHECK (pack_count > 1),
  provider_model text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  CONSTRAINT ck_package_reads_size CHECK ((size_quantity IS NULL) = (size_unit IS NULL))
);
CREATE INDEX idx_package_reads_scope ON public.package_reads(budget_id, actor_id, created_at DESC, id);

DO $privileges$
DECLARE table_name text; role_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['product_records', 'product_pairings', 'product_names', 'package_reads'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', table_name);
    FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM %I', table_name, role_name);
    END LOOP;
  END LOOP;
END $privileges$;

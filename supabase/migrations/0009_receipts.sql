CREATE TABLE public.receipt_batches (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_receipt_batches_pk PRIMARY KEY,
  budget_id uuid NOT NULL CONSTRAINT fk_receipt_batches_budget REFERENCES public.budgets(id) ON DELETE CASCADE,
  requested_by uuid CONSTRAINT fk_receipt_batches_actor REFERENCES public.users(id) ON DELETE SET NULL,
  state text NOT NULL DEFAULT 'pending' CONSTRAINT ck_receipt_batches_state CHECK (state IN ('pending', 'running', 'complete', 'failed', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_receipt_batches_budget_id UNIQUE (budget_id, id)
);

CREATE TABLE public.receipts (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_receipts_pk PRIMARY KEY,
  budget_id uuid NOT NULL,
  date public.date_only,
  merchant_raw text,
  merchant_normalized text,
  store_address_raw text,
  store_city text,
  store_state text,
  store_postal text,
  store_country text CONSTRAINT ck_receipts_country CHECK (store_country ~ '^[A-Z]{2}$'),
  currency text NOT NULL,
  subtotal public.minor_units,
  tax public.minor_units,
  tip public.minor_units,
  total public.minor_units,
  parse_status text NOT NULL DEFAULT 'pending' CONSTRAINT ck_receipts_parse_status CHECK (parse_status IN ('pending', 'complete', 'failed', 'held')),
  parse_error_code text,
  reviewed boolean NOT NULL DEFAULT false,
  corrected boolean NOT NULL DEFAULT false,
  taxability_basis text NOT NULL DEFAULT 'corroborated' CONSTRAINT ck_receipts_taxability CHECK (taxability_basis IN ('unchecked', 'corroborated')),
  thumbnail_id uuid,
  source_document_id uuid,
  source text NOT NULL DEFAULT 'camera' CONSTRAINT ck_receipts_source CHECK (source IN ('camera', 'library', 'file', 'share')),
  batch_id uuid,
  duplicate_of_id uuid,
  adjusts_receipt_id uuid,
  fingerprint text,
  image_phash text,
  provider_model text,
  confidence numeric(3,2) CONSTRAINT ck_receipts_confidence CHECK (confidence >= 0 AND confidence <= 1),
  schedule_id uuid,
  live_schedule_id uuid,
  position public.positive_integer,
  history_id uuid,
  association_kind text CONSTRAINT ck_receipts_association_kind CHECK (association_kind IN ('additive', 'reconcile')),
  matched_bank_transaction_id uuid,
  paid_from_account_id uuid,
  created_by uuid CONSTRAINT fk_receipts_actor REFERENCES public.users(id) ON DELETE SET NULL,
  search_language text NOT NULL DEFAULT 'english',
  search_vector tsvector,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_receipts_budget_id UNIQUE (budget_id, id),
  CONSTRAINT ck_receipts_complete CHECK (parse_status <> 'complete' OR (date IS NOT NULL AND total IS NOT NULL AND fingerprint IS NOT NULL)),
  CONSTRAINT ck_receipts_occurrence CHECK ((schedule_id IS NULL) = (position IS NULL) AND (live_schedule_id IS NULL OR (schedule_id IS NOT NULL AND live_schedule_id = schedule_id))),
  CONSTRAINT ck_receipts_self CHECK (duplicate_of_id IS DISTINCT FROM id AND adjusts_receipt_id IS DISTINCT FROM id),
  CONSTRAINT fk_receipts_currency FOREIGN KEY (budget_id, currency) REFERENCES public.budgets(id, currency) ON DELETE CASCADE,
  CONSTRAINT fk_receipts_thumbnail FOREIGN KEY (budget_id, thumbnail_id) REFERENCES public.file_objects(budget_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_receipts_document FOREIGN KEY (budget_id, source_document_id) REFERENCES public.file_objects(budget_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_receipts_batch FOREIGN KEY (budget_id, batch_id) REFERENCES public.receipt_batches(budget_id, id) ON DELETE SET NULL (batch_id),
  CONSTRAINT fk_receipts_duplicate FOREIGN KEY (budget_id, duplicate_of_id) REFERENCES public.receipts(budget_id, id) ON DELETE SET NULL (duplicate_of_id),
  CONSTRAINT fk_receipts_adjustment FOREIGN KEY (budget_id, adjusts_receipt_id) REFERENCES public.receipts(budget_id, id) ON DELETE SET NULL (adjusts_receipt_id),
  CONSTRAINT fk_receipts_schedule FOREIGN KEY (budget_id, live_schedule_id) REFERENCES public.schedules(budget_id, id) ON DELETE SET NULL (live_schedule_id),
  CONSTRAINT fk_receipts_history FOREIGN KEY (budget_id, history_id) REFERENCES public.history(budget_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_receipts_bank_match FOREIGN KEY (budget_id, matched_bank_transaction_id) REFERENCES public.bank_transactions(budget_id, id) ON DELETE SET NULL (matched_bank_transaction_id),
  CONSTRAINT fk_receipts_account FOREIGN KEY (budget_id, paid_from_account_id) REFERENCES public.accounts(budget_id, id) ON DELETE SET NULL (paid_from_account_id)
);
CREATE INDEX idx_receipts_date ON public.receipts(budget_id, date DESC, id);
CREATE INDEX idx_receipts_parse ON public.receipts(budget_id, parse_status, created_at, id);
CREATE INDEX idx_receipts_merchant ON public.receipts(budget_id, merchant_normalized, date DESC, id);
CREATE INDEX idx_receipts_search ON public.receipts USING gin(search_vector);
CREATE INDEX idx_receipts_partial ON public.receipts USING gin(merchant_normalized extensions.gin_trgm_ops);
ALTER TABLE public.transactions ADD CONSTRAINT fk_transactions_receipt FOREIGN KEY (budget_id, receipt_id) REFERENCES public.receipts(budget_id, id) ON DELETE RESTRICT;

CREATE TABLE public.receipt_images (
  receipt_id uuid NOT NULL,
  budget_id uuid NOT NULL,
  object_id uuid NOT NULL,
  position public.positive_integer NOT NULL,
  CONSTRAINT idx_receipt_images_pk PRIMARY KEY (receipt_id, position),
  CONSTRAINT idx_receipt_images_object UNIQUE (receipt_id, object_id),
  CONSTRAINT fk_receipt_images_receipt FOREIGN KEY (budget_id, receipt_id) REFERENCES public.receipts(budget_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_receipt_images_object FOREIGN KEY (budget_id, object_id) REFERENCES public.file_objects(budget_id, id) ON DELETE RESTRICT
);

CREATE TABLE public.receipt_lines (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_receipt_lines_pk PRIMARY KEY,
  budget_id uuid NOT NULL,
  receipt_id uuid NOT NULL,
  line_number public.positive_integer NOT NULL,
  raw_text text NOT NULL,
  name text,
  brand text,
  product_key text,
  taxonomy_version public.positive_integer NOT NULL DEFAULT 1,
  printed_product_code text,
  quantity public.positive_quantity,
  unit text,
  unit_price public.minor_units,
  total_price public.minor_units NOT NULL,
  discount boolean NOT NULL DEFAULT false,
  taxable boolean,
  tax_deductible boolean NOT NULL DEFAULT false,
  category_hint text,
  size_provenance text NOT NULL DEFAULT 'model_guessed' CONSTRAINT ck_receipt_lines_provenance CHECK (size_provenance IN ('camera_read', 'typed', 'remembered', 'model_guessed')),
  search_language text NOT NULL DEFAULT 'english',
  search_vector tsvector,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  CONSTRAINT idx_receipt_lines_order UNIQUE (receipt_id, line_number),
  CONSTRAINT idx_receipt_lines_receipt_id UNIQUE (budget_id, receipt_id, id),
  CONSTRAINT fk_receipt_lines_receipt FOREIGN KEY (budget_id, receipt_id) REFERENCES public.receipts(budget_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_receipt_lines_product ON public.receipt_lines(budget_id, product_key, taxonomy_version, receipt_id);
CREATE INDEX idx_receipt_lines_search ON public.receipt_lines USING gin(search_vector);

CREATE TABLE public.receipt_postings (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_receipt_postings_pk PRIMARY KEY,
  budget_id uuid NOT NULL,
  receipt_id uuid NOT NULL,
  flow_id uuid,
  schedule_id uuid,
  live_schedule_id uuid,
  position public.positive_integer,
  transaction_id uuid,
  amount public.minor_units NOT NULL,
  state text NOT NULL CONSTRAINT ck_receipt_postings_state CHECK (state IN ('inert', 'deferred', 'applied')),
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_receipt_postings_scope UNIQUE (budget_id, receipt_id, id),
  CONSTRAINT idx_receipt_postings_transaction UNIQUE (transaction_id),
  CONSTRAINT ck_receipt_postings_occurrence CHECK ((schedule_id IS NULL) = (position IS NULL) AND (live_schedule_id IS NULL OR (schedule_id IS NOT NULL AND live_schedule_id = schedule_id))),
  CONSTRAINT fk_receipt_postings_receipt FOREIGN KEY (budget_id, receipt_id) REFERENCES public.receipts(budget_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_receipt_postings_flow FOREIGN KEY (budget_id, flow_id) REFERENCES public.flows(budget_id, id) ON DELETE SET NULL (flow_id),
  CONSTRAINT fk_receipt_postings_schedule FOREIGN KEY (budget_id, live_schedule_id) REFERENCES public.schedules(budget_id, id) ON DELETE SET NULL (live_schedule_id),
  CONSTRAINT fk_receipt_postings_transaction FOREIGN KEY (budget_id, transaction_id) REFERENCES public.transactions(budget_id, id) ON DELETE RESTRICT
);

CREATE TABLE public.receipt_posting_lines (
  posting_id uuid NOT NULL,
  budget_id uuid NOT NULL,
  receipt_id uuid NOT NULL,
  line_id uuid NOT NULL,
  amount public.minor_units NOT NULL,
  CONSTRAINT idx_receipt_posting_lines_pk PRIMARY KEY (posting_id, line_id),
  CONSTRAINT fk_receipt_posting_lines_posting FOREIGN KEY (budget_id, receipt_id, posting_id) REFERENCES public.receipt_postings(budget_id, receipt_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_receipt_posting_lines_line FOREIGN KEY (budget_id, receipt_id, line_id) REFERENCES public.receipt_lines(budget_id, receipt_id, id) ON DELETE RESTRICT
);

CREATE TABLE public.receipt_match_dismissals (
  receipt_id uuid NOT NULL,
  budget_id uuid NOT NULL,
  source_identity_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  CONSTRAINT idx_receipt_match_dismissals_pk PRIMARY KEY (receipt_id, source_identity_id),
  CONSTRAINT fk_receipt_match_dismissals_receipt FOREIGN KEY (budget_id, receipt_id) REFERENCES public.receipts(budget_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_receipt_match_dismissals_source FOREIGN KEY (budget_id, source_identity_id) REFERENCES public.source_identities(budget_id, id) ON DELETE RESTRICT
);

CREATE TABLE public.merchant_aliases (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_merchant_aliases_pk PRIMARY KEY,
  budget_id uuid NOT NULL CONSTRAINT fk_merchant_aliases_budget REFERENCES public.budgets(id) ON DELETE CASCADE,
  receipt_merchant text NOT NULL,
  bank_descriptor text NOT NULL,
  confirmed_count public.positive_integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_merchant_aliases_pair UNIQUE (budget_id, receipt_merchant, bank_descriptor)
);

CREATE TABLE public.product_mappings (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_product_mappings_pk PRIMARY KEY,
  budget_id uuid NOT NULL,
  product_key text NOT NULL,
  taxonomy_version public.positive_integer NOT NULL DEFAULT 1,
  flow_id uuid NOT NULL,
  source text NOT NULL DEFAULT 'manual' CONSTRAINT ck_product_mappings_source CHECK (source IN ('manual', 'suggested')),
  created_by uuid CONSTRAINT fk_product_mappings_actor REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_product_mappings_key UNIQUE (budget_id, product_key, taxonomy_version),
  CONSTRAINT fk_product_mappings_flow FOREIGN KEY (budget_id, flow_id) REFERENCES public.flows(budget_id, id) ON DELETE CASCADE
);

CREATE TABLE public.receipt_sync_rules (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_receipt_sync_rules_pk PRIMARY KEY,
  budget_id uuid NOT NULL CONSTRAINT fk_receipt_sync_rules_budget REFERENCES public.budgets(id) ON DELETE CASCADE,
  kind text NOT NULL CONSTRAINT ck_receipt_sync_rules_kind CHECK (kind IN ('merchant', 'product-exclusion')),
  rule_key text NOT NULL,
  taxonomy_version public.nonnegative_integer NOT NULL DEFAULT 0,
  flow_id uuid,
  source text NOT NULL DEFAULT 'manual' CONSTRAINT ck_receipt_sync_rules_source CHECK (source IN ('manual', 'suggested')),
  created_by uuid CONSTRAINT fk_receipt_sync_rules_actor REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_receipt_sync_rules_key UNIQUE (budget_id, kind, rule_key, taxonomy_version),
  CONSTRAINT ck_receipt_sync_rules_shape CHECK ((kind = 'merchant' AND taxonomy_version = 0)
    OR (kind = 'product-exclusion' AND flow_id IS NULL AND taxonomy_version > 0)),
  CONSTRAINT fk_receipt_sync_rules_flow FOREIGN KEY (budget_id, flow_id) REFERENCES public.flows(budget_id, id) ON DELETE CASCADE
);

CREATE TABLE public.receipt_sync_proposals (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_receipt_sync_proposals_pk PRIMARY KEY,
  budget_id uuid NOT NULL,
  requested_by uuid NOT NULL CONSTRAINT fk_receipt_sync_proposals_actor REFERENCES public.users(id) ON DELETE CASCADE,
  input_revision public.nonnegative_integer NOT NULL,
  input_sha256 text NOT NULL CONSTRAINT ck_receipt_sync_proposals_input CHECK (input_sha256 ~ '^[a-f0-9]{64}$'),
  schema_version public.positive_integer NOT NULL,
  taxonomy_version public.positive_integer NOT NULL,
  currency text NOT NULL,
  provider_model text NOT NULL,
  proposal jsonb NOT NULL CONSTRAINT ck_receipt_sync_proposals_shape CHECK (jsonb_typeof(proposal) = 'object'),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  CONSTRAINT ck_receipt_sync_proposals_expiry CHECK (expires_at > created_at),
  CONSTRAINT idx_receipt_sync_proposals_key UNIQUE (budget_id, requested_by, input_revision, input_sha256, schema_version, taxonomy_version, currency, provider_model),
  CONSTRAINT fk_receipt_sync_proposals_currency FOREIGN KEY (budget_id, currency) REFERENCES public.budgets(id, currency) ON DELETE CASCADE
);
CREATE INDEX idx_receipt_sync_proposals_expiry ON public.receipt_sync_proposals(expires_at);

DO $privileges$
DECLARE table_name text; role_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['receipt_batches', 'receipts', 'receipt_images', 'receipt_lines', 'receipt_postings', 'receipt_posting_lines', 'receipt_match_dismissals', 'merchant_aliases', 'product_mappings', 'receipt_sync_rules', 'receipt_sync_proposals'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', table_name);
    FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM %I', table_name, role_name);
    END LOOP;
  END LOOP;
END $privileges$;

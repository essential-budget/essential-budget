ALTER TABLE public.budgets ADD CONSTRAINT idx_budgets_currency UNIQUE (id, currency);

CREATE TABLE public.bank_connections (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_bank_connections_pk PRIMARY KEY,
  budget_id uuid NOT NULL CONSTRAINT fk_bank_connections_budget REFERENCES public.budgets(id) ON DELETE CASCADE,
  owner_user_id uuid CONSTRAINT fk_bank_connections_owner REFERENCES public.users(id) ON DELETE SET NULL,
  provider text NOT NULL DEFAULT 'simplefin' CONSTRAINT ck_bank_connections_provider CHECK (provider = 'simplefin'),
  secret_ref uuid,
  state text NOT NULL DEFAULT 'needs-auth' CONSTRAINT ck_bank_connections_state CHECK (state IN ('ready', 'needs-auth', 'error', 'disabled')),
  protocol_version text,
  institution_name text,
  institution_domain text,
  last_error_code text,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_bank_connections_budget_id UNIQUE (budget_id, id),
  CONSTRAINT ck_bank_connections_owner CHECK (owner_user_id IS NOT NULL OR (state = 'disabled' AND secret_ref IS NULL)),
  CONSTRAINT ck_bank_connections_ready CHECK (state <> 'ready' OR secret_ref IS NOT NULL)
);
CREATE INDEX idx_bank_connections_owner ON public.bank_connections(owner_user_id, budget_id);

CREATE TABLE public.bank_accounts (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_bank_accounts_pk PRIMARY KEY,
  budget_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  external_id text NOT NULL CONSTRAINT ck_bank_accounts_external_id CHECK (length(external_id) > 0),
  name text NOT NULL,
  currency text NOT NULL,
  balance public.minor_units,
  available_balance public.minor_units,
  balance_at timestamptz,
  hidden boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_bank_accounts_budget_id UNIQUE (budget_id, id),
  CONSTRAINT idx_bank_accounts_external_id UNIQUE (connection_id, external_id),
  CONSTRAINT fk_bank_accounts_connection FOREIGN KEY (budget_id, connection_id) REFERENCES public.bank_connections(budget_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_bank_accounts_currency FOREIGN KEY (budget_id, currency) REFERENCES public.budgets(id, currency) ON DELETE CASCADE
);
ALTER TABLE public.accounts
  ADD CONSTRAINT fk_accounts_bank FOREIGN KEY (budget_id, bank_account_id) REFERENCES public.bank_accounts(budget_id, id) ON DELETE RESTRICT,
  ADD CONSTRAINT idx_accounts_bank UNIQUE (bank_account_id);

CREATE TABLE public.import_batches (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_import_batches_pk PRIMARY KEY,
  budget_id uuid NOT NULL,
  account_id uuid,
  source_account_key text NOT NULL,
  source_kind text NOT NULL CONSTRAINT ck_import_batches_kind CHECK (source_kind IN ('manual', 'file', 'simplefin')),
  source_format text CONSTRAINT ck_import_batches_format CHECK (source_format IN ('csv', 'ofx', 'qfx')),
  file_sha256 text CONSTRAINT ck_import_batches_digest CHECK (file_sha256 ~ '^[a-f0-9]{64}$'),
  currency text NOT NULL,
  options jsonb NOT NULL DEFAULT '{}' CONSTRAINT ck_import_batches_options CHECK (jsonb_typeof(options) = 'object'),
  state text NOT NULL DEFAULT 'pending' CONSTRAINT ck_import_batches_state CHECK (state IN ('pending', 'review', 'committing', 'complete', 'failed', 'cancelled')),
  row_count public.nonnegative_integer NOT NULL DEFAULT 0,
  error_count public.nonnegative_integer NOT NULL DEFAULT 0,
  committed_count public.nonnegative_integer NOT NULL DEFAULT 0,
  requested_by uuid CONSTRAINT fk_import_batches_actor REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_import_batches_budget_id UNIQUE (budget_id, id),
  CONSTRAINT ck_import_batches_counts CHECK (error_count <= row_count AND committed_count <= row_count),
  CONSTRAINT ck_import_batches_file CHECK ((source_kind = 'file') = (source_format IS NOT NULL)),
  CONSTRAINT fk_import_batches_account FOREIGN KEY (budget_id, account_id) REFERENCES public.accounts(budget_id, id) ON DELETE SET NULL (account_id),
  CONSTRAINT fk_import_batches_currency FOREIGN KEY (budget_id, currency) REFERENCES public.budgets(id, currency) ON DELETE CASCADE
);
CREATE INDEX idx_import_batches_status ON public.import_batches(budget_id, state, created_at DESC, id);

-- Durable source namespace survives deletion/replacement of a live account.
ALTER TABLE public.source_identities
  DROP CONSTRAINT idx_source_identities_key,
  DROP CONSTRAINT fk_source_identities_account,
  ADD COLUMN source_account_key text NOT NULL,
  ADD COLUMN hash_version integer NOT NULL DEFAULT 1 CONSTRAINT ck_source_identities_hash_version CHECK (hash_version > 0),
  ADD COLUMN canonical_content jsonb NOT NULL DEFAULT '{}' CONSTRAINT ck_source_identities_content CHECK (jsonb_typeof(canonical_content) = 'object'),
  ADD CONSTRAINT idx_source_identities_key UNIQUE (budget_id, source, source_account_key, source_key),
  ADD CONSTRAINT fk_source_identities_account FOREIGN KEY (budget_id, account_id) REFERENCES public.accounts(budget_id, id) ON DELETE SET NULL (account_id);

CREATE TABLE public.bank_transactions (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_bank_transactions_pk PRIMARY KEY,
  budget_id uuid NOT NULL,
  bank_account_id uuid,
  account_id uuid,
  batch_id uuid,
  source_identity_id uuid NOT NULL,
  source_kind text NOT NULL CONSTRAINT ck_bank_transactions_kind CHECK (source_kind IN ('manual', 'file', 'simplefin')),
  source_revision text,
  pending_source_key text,
  posted_date public.date_only NOT NULL,
  occurred_at timestamptz,
  description text NOT NULL,
  amount public.minor_units NOT NULL,
  currency text NOT NULL,
  pending boolean NOT NULL DEFAULT false,
  payee_name text,
  merchant_name text,
  merchant_id text,
  reference text,
  balance_evidence public.minor_units,
  matched_transaction_id uuid,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_bank_transactions_budget_id UNIQUE (budget_id, id),
  CONSTRAINT idx_bank_transactions_identity UNIQUE (source_identity_id),
  CONSTRAINT fk_bank_transactions_bank_account FOREIGN KEY (budget_id, bank_account_id) REFERENCES public.bank_accounts(budget_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_bank_transactions_account FOREIGN KEY (budget_id, account_id) REFERENCES public.accounts(budget_id, id) ON DELETE SET NULL (account_id),
  CONSTRAINT fk_bank_transactions_batch FOREIGN KEY (budget_id, batch_id) REFERENCES public.import_batches(budget_id, id) ON DELETE SET NULL (batch_id),
  CONSTRAINT fk_bank_transactions_identity FOREIGN KEY (budget_id, source_identity_id) REFERENCES public.source_identities(budget_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_bank_transactions_match FOREIGN KEY (budget_id, matched_transaction_id) REFERENCES public.transactions(budget_id, id) ON DELETE SET NULL (matched_transaction_id),
  CONSTRAINT fk_bank_transactions_currency FOREIGN KEY (budget_id, currency) REFERENCES public.budgets(id, currency) ON DELETE CASCADE
);
CREATE INDEX idx_bank_transactions_review ON public.bank_transactions(budget_id, pending, posted_date DESC, id);
CREATE INDEX idx_bank_transactions_account_date ON public.bank_transactions(budget_id, bank_account_id, posted_date DESC, id);

CREATE TABLE public.bank_sync_checkpoints (
  connection_id uuid CONSTRAINT idx_bank_sync_checkpoints_pk PRIMARY KEY,
  budget_id uuid NOT NULL,
  synced_through public.date_only,
  last_success_at timestamptz,
  last_attempt_at timestamptz,
  next_attempt_at timestamptz,
  source_revision text,
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT fk_bank_sync_checkpoints_connection FOREIGN KEY (budget_id, connection_id) REFERENCES public.bank_connections(budget_id, id) ON DELETE CASCADE
);

DO $privileges$
DECLARE table_name text; role_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['bank_connections', 'bank_accounts', 'import_batches', 'bank_transactions', 'bank_sync_checkpoints'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', table_name);
    FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM %I', table_name, role_name);
    END LOOP;
  END LOOP;
END $privileges$;

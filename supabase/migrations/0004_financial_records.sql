-- Ordinary tables retain occurrence identities and immutable historical snapshots.
CREATE TABLE public.occurrence_changes (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_occurrence_changes_pk PRIMARY KEY,
  budget_id uuid NOT NULL CONSTRAINT fk_occurrence_changes_budget REFERENCES public.budgets(id) ON DELETE CASCADE,
  flow_id uuid NOT NULL,
  schedule_id uuid NOT NULL,
  position public.positive_integer NOT NULL,
  patch jsonb NOT NULL DEFAULT '{}' CONSTRAINT ck_occurrence_changes_patch CHECK (jsonb_typeof(patch) = 'object'),
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_occurrence_changes_budget_id UNIQUE (budget_id, id),
  CONSTRAINT idx_occurrence_changes_position UNIQUE (schedule_id, position),
  CONSTRAINT fk_occurrence_changes_schedule FOREIGN KEY (budget_id, flow_id, schedule_id) REFERENCES public.schedules(budget_id, flow_id, id) ON DELETE CASCADE
);

CREATE TABLE public.history (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_history_pk PRIMARY KEY,
  budget_id uuid NOT NULL CONSTRAINT fk_history_budget REFERENCES public.budgets(id) ON DELETE CASCADE,
  flow_id uuid,
  schedule_id uuid NOT NULL,
  live_schedule_id uuid,
  position public.positive_integer NOT NULL,
  status text NOT NULL CONSTRAINT ck_history_status CHECK (status IN ('resolved', 'deleted')),
  due_date public.date_only NOT NULL,
  pay_on_date public.date_only NOT NULL,
  paid_date public.date_only,
  name text NOT NULL,
  description text,
  amount public.minor_units NOT NULL,
  budgeted_amount public.minor_units,
  account_id uuid,
  category_id uuid,
  transfer_to_account_id uuid,
  account_snapshot jsonb NOT NULL CONSTRAINT ck_history_account_snapshot CHECK (jsonb_typeof(account_snapshot) = 'object'),
  category_snapshot jsonb NOT NULL CONSTRAINT ck_history_category_snapshot CHECK (jsonb_typeof(category_snapshot) = 'object'),
  transfer_snapshot jsonb CONSTRAINT ck_history_transfer_snapshot CHECK (jsonb_typeof(transfer_snapshot) = 'object'),
  schedule_snapshot jsonb NOT NULL CONSTRAINT ck_history_schedule_snapshot CHECK (jsonb_typeof(schedule_snapshot) = 'object'),
  change_id uuid,
  track_actuals boolean NOT NULL DEFAULT false,
  search_text text NOT NULL DEFAULT '',
  search_language text NOT NULL DEFAULT 'english',
  search_vector tsvector,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_history_budget_id UNIQUE (budget_id, id),
  CONSTRAINT idx_history_occurrence UNIQUE (schedule_id, position),
  CONSTRAINT ck_history_schedule_identity CHECK (live_schedule_id IS NULL OR live_schedule_id = schedule_id),
  CONSTRAINT fk_history_flow FOREIGN KEY (budget_id, flow_id) REFERENCES public.flows(budget_id, id) ON DELETE SET NULL (flow_id),
  CONSTRAINT fk_history_schedule FOREIGN KEY (budget_id, live_schedule_id) REFERENCES public.schedules(budget_id, id) ON DELETE SET NULL (live_schedule_id),
  CONSTRAINT fk_history_account FOREIGN KEY (budget_id, account_id) REFERENCES public.accounts(budget_id, id) ON DELETE SET NULL (account_id),
  CONSTRAINT fk_history_category FOREIGN KEY (budget_id, category_id) REFERENCES public.categories(budget_id, id) ON DELETE SET NULL (category_id),
  CONSTRAINT fk_history_transfer FOREIGN KEY (budget_id, transfer_to_account_id) REFERENCES public.accounts(budget_id, id) ON DELETE SET NULL (transfer_to_account_id),
  CONSTRAINT fk_history_change FOREIGN KEY (budget_id, change_id) REFERENCES public.occurrence_changes(budget_id, id) ON DELETE SET NULL (change_id)
);
CREATE INDEX idx_history_date ON public.history(budget_id, due_date DESC, id);
CREATE INDEX idx_history_status_date ON public.history(budget_id, status, paid_date DESC, id);
CREATE INDEX idx_history_search ON public.history USING gin(search_vector);
CREATE INDEX idx_history_partial ON public.history USING gin(search_text extensions.gin_trgm_ops);

CREATE TABLE public.schedule_positions (
  budget_id uuid NOT NULL CONSTRAINT fk_schedule_positions_budget REFERENCES public.budgets(id) ON DELETE CASCADE,
  schedule_id uuid NOT NULL,
  position public.positive_integer NOT NULL,
  state text NOT NULL CONSTRAINT ck_schedule_positions_state CHECK (state IN ('resolved', 'deleted')),
  history_id uuid NOT NULL,
  CONSTRAINT idx_schedule_positions_pk PRIMARY KEY (schedule_id, position),
  CONSTRAINT idx_schedule_positions_history UNIQUE (history_id),
  CONSTRAINT fk_schedule_positions_schedule FOREIGN KEY (budget_id, schedule_id) REFERENCES public.schedules(budget_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_schedule_positions_history FOREIGN KEY (budget_id, history_id) REFERENCES public.history(budget_id, id) ON DELETE RESTRICT
);

CREATE TABLE public.transactions (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_transactions_pk PRIMARY KEY,
  budget_id uuid NOT NULL CONSTRAINT fk_transactions_budget REFERENCES public.budgets(id) ON DELETE CASCADE,
  flow_id uuid,
  schedule_id uuid NOT NULL,
  live_schedule_id uuid,
  position public.positive_integer NOT NULL,
  date public.date_only NOT NULL,
  amount public.minor_units NOT NULL CONSTRAINT ck_transactions_amount CHECK (amount >= 0),
  description text,
  source text NOT NULL CONSTRAINT ck_transactions_source CHECK (source IN ('manual', 'bank-reconciled', 'receipt')),
  source_identity uuid,
  receipt_id uuid,
  history_id uuid,
  balance_state text NOT NULL CONSTRAINT ck_transactions_balance_state CHECK (balance_state IN ('inert', 'deferred', 'applied')),
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_transactions_budget_id UNIQUE (budget_id, id),
  CONSTRAINT ck_transactions_schedule_identity CHECK (live_schedule_id IS NULL OR live_schedule_id = schedule_id),
  CONSTRAINT fk_transactions_flow FOREIGN KEY (budget_id, flow_id) REFERENCES public.flows(budget_id, id) ON DELETE SET NULL (flow_id),
  CONSTRAINT fk_transactions_schedule FOREIGN KEY (budget_id, live_schedule_id) REFERENCES public.schedules(budget_id, id) ON DELETE SET NULL (live_schedule_id),
  CONSTRAINT fk_transactions_history FOREIGN KEY (budget_id, history_id) REFERENCES public.history(budget_id, id) ON DELETE RESTRICT
);
CREATE INDEX idx_transactions_occurrence ON public.transactions(budget_id, schedule_id, position, date, id);
CREATE INDEX idx_transactions_history ON public.transactions(budget_id, history_id) WHERE history_id IS NOT NULL;

CREATE TABLE public.source_identities (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_source_identities_pk PRIMARY KEY,
  budget_id uuid NOT NULL CONSTRAINT fk_source_identities_budget REFERENCES public.budgets(id) ON DELETE CASCADE,
  account_id uuid,
  source text NOT NULL,
  source_key text NOT NULL,
  transaction_id uuid,
  imported_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  CONSTRAINT idx_source_identities_budget_id UNIQUE (budget_id, id),
  CONSTRAINT idx_source_identities_key UNIQUE NULLS NOT DISTINCT (budget_id, account_id, source, source_key),
  CONSTRAINT fk_source_identities_account FOREIGN KEY (budget_id, account_id) REFERENCES public.accounts(budget_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_source_identities_transaction FOREIGN KEY (budget_id, transaction_id) REFERENCES public.transactions(budget_id, id) ON DELETE SET NULL (transaction_id)
);
ALTER TABLE public.transactions ADD CONSTRAINT fk_transactions_source_identity FOREIGN KEY (budget_id, source_identity) REFERENCES public.source_identities(budget_id, id) ON DELETE RESTRICT;

DO $privileges$
DECLARE table_name text; role_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['occurrence_changes', 'history', 'schedule_positions', 'transactions', 'source_identities'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', table_name);
    FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM %I', table_name, role_name);
    END LOOP;
  END LOOP;
END $privileges$;

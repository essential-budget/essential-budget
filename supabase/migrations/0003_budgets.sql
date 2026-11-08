CREATE TABLE public.budgets (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_budgets_pk PRIMARY KEY,
  name text NOT NULL CONSTRAINT ck_budgets_name CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  currency text NOT NULL CONSTRAINT fk_budgets_currency REFERENCES public.currencies(code),
  receipts_first boolean NOT NULL DEFAULT false,
  share_details_visible_to_all boolean NOT NULL DEFAULT false,
  is_ai_generated boolean NOT NULL DEFAULT false,
  theme_id uuid,
  icon_set_id uuid,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1
);

CREATE TABLE public.budget_access (
  budget_id uuid NOT NULL CONSTRAINT fk_budget_access_budget REFERENCES public.budgets(id) ON DELETE CASCADE,
  user_id uuid NOT NULL CONSTRAINT fk_budget_access_user REFERENCES public.users(id) ON DELETE CASCADE,
  role text NOT NULL CONSTRAINT ck_budget_access_role CHECK (role IN ('view', 'edit', 'owner')),
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_budget_access_pk PRIMARY KEY (budget_id, user_id)
);
CREATE INDEX idx_budget_access_user ON public.budget_access(user_id, budget_id);

CREATE TABLE public.user_budget_sort (
  user_id uuid NOT NULL,
  budget_id uuid NOT NULL,
  sort_order public.sort_rank NOT NULL DEFAULT 0,
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_user_budget_sort_pk PRIMARY KEY (user_id, budget_id),
  CONSTRAINT fk_user_budget_sort_access FOREIGN KEY (budget_id, user_id) REFERENCES public.budget_access(budget_id, user_id) ON DELETE CASCADE
);
ALTER TABLE public.user_settings ADD CONSTRAINT fk_user_settings_budget
  FOREIGN KEY (last_selected_budget_id, user_id) REFERENCES public.budget_access(budget_id, user_id) ON DELETE SET NULL (last_selected_budget_id);

CREATE TABLE public.invitations (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_invitations_pk PRIMARY KEY,
  token_digest text NOT NULL CONSTRAINT ck_invitations_digest CHECK (token_digest ~ '^[a-f0-9]{64}$'),
  budget_id uuid CONSTRAINT fk_invitations_budget REFERENCES public.budgets(id) ON DELETE CASCADE,
  budget_role text CONSTRAINT ck_invitations_role CHECK (budget_role IN ('view', 'edit', 'owner')),
  created_by uuid NOT NULL CONSTRAINT fk_invitations_creator REFERENCES public.users(id) ON DELETE RESTRICT,
  accepted_by uuid CONSTRAINT fk_invitations_recipient REFERENCES public.users(id) ON DELETE SET NULL,
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_invitations_digest UNIQUE (token_digest),
  CONSTRAINT ck_invitations_scope CHECK ((budget_id IS NULL) = (budget_role IS NULL)),
  CONSTRAINT ck_invitations_expiry CHECK (expires_at > created_at),
  CONSTRAINT ck_invitations_accepted CHECK (accepted_at IS NULL OR revoked_at IS NULL)
);

CREATE TABLE public.access_audit (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_access_audit_pk PRIMARY KEY,
  budget_id uuid CONSTRAINT fk_access_audit_budget REFERENCES public.budgets(id) ON DELETE CASCADE,
  actor_id uuid CONSTRAINT fk_access_audit_actor REFERENCES public.users(id) ON DELETE SET NULL,
  subject_id uuid CONSTRAINT fk_access_audit_subject REFERENCES public.users(id) ON DELETE SET NULL,
  action text NOT NULL CONSTRAINT ck_access_audit_action CHECK (action IN ('grant', 'change', 'revoke', 'invite', 'accept', 'administrator-change')),
  previous_role text,
  next_role text,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP)
);
CREATE INDEX idx_access_audit_budget_time ON public.access_audit(budget_id, created_at DESC, id);

CREATE TABLE public.accounts (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_accounts_pk PRIMARY KEY,
  budget_id uuid NOT NULL CONSTRAINT fk_accounts_budget REFERENCES public.budgets(id) ON DELETE CASCADE,
  name text NOT NULL CONSTRAINT ck_accounts_name CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  description text,
  balance public.minor_units NOT NULL DEFAULT 0,
  type text NOT NULL CONSTRAINT ck_accounts_type CHECK (type IN ('checking', 'savings')),
  icon_name text,
  sort_order public.sort_rank NOT NULL DEFAULT 0,
  bank_account_id uuid,
  last_modified_by uuid CONSTRAINT fk_accounts_actor REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_accounts_budget_id UNIQUE (budget_id, id)
);
CREATE INDEX idx_accounts_order ON public.accounts(budget_id, sort_order, id);

CREATE TABLE public.categories (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_categories_pk PRIMARY KEY,
  budget_id uuid NOT NULL CONSTRAINT fk_categories_budget REFERENCES public.budgets(id) ON DELETE CASCADE,
  parent_id uuid,
  type text NOT NULL CONSTRAINT ck_categories_type CHECK (type IN ('income', 'expense', 'transfer')),
  name text NOT NULL CONSTRAINT ck_categories_name CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  description text,
  icon_name text,
  sort_order public.sort_rank NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_categories_budget_id UNIQUE (budget_id, id),
  CONSTRAINT idx_categories_budget_type_id UNIQUE (budget_id, type, id),
  CONSTRAINT ck_categories_parent CHECK (parent_id IS DISTINCT FROM id),
  CONSTRAINT fk_categories_parent FOREIGN KEY (budget_id, type, parent_id) REFERENCES public.categories(budget_id, type, id) ON DELETE RESTRICT
);
CREATE INDEX idx_categories_order ON public.categories(budget_id, parent_id, sort_order, id);

CREATE TABLE public.flows (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_flows_pk PRIMARY KEY,
  budget_id uuid NOT NULL CONSTRAINT fk_flows_budget REFERENCES public.budgets(id) ON DELETE CASCADE,
  account_id uuid NOT NULL,
  category_id uuid NOT NULL,
  transfer_to_account_id uuid,
  name text NOT NULL CONSTRAINT ck_flows_name CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  description text,
  bank_description text,
  auto_pay boolean NOT NULL DEFAULT false,
  show_progress boolean NOT NULL DEFAULT false,
  spans_period boolean NOT NULL DEFAULT false,
  sort_order public.sort_rank NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_flows_budget_id UNIQUE (budget_id, id),
  CONSTRAINT ck_flows_transfer CHECK (account_id IS DISTINCT FROM transfer_to_account_id),
  CONSTRAINT fk_flows_account FOREIGN KEY (budget_id, account_id) REFERENCES public.accounts(budget_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_flows_category FOREIGN KEY (budget_id, category_id) REFERENCES public.categories(budget_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_flows_transfer FOREIGN KEY (budget_id, transfer_to_account_id) REFERENCES public.accounts(budget_id, id) ON DELETE RESTRICT
);
CREATE INDEX idx_flows_order ON public.flows(budget_id, sort_order, id);
CREATE INDEX idx_flows_account ON public.flows(budget_id, account_id);
CREATE INDEX idx_flows_category ON public.flows(budget_id, category_id);
CREATE INDEX idx_flows_transfer ON public.flows(budget_id, transfer_to_account_id) WHERE transfer_to_account_id IS NOT NULL;

CREATE FUNCTION eb_private.fn_schedule_days(days smallint[], maximum smallint)
RETURNS boolean LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog
AS $days$
  SELECT days = ARRAY(SELECT DISTINCT day FROM unnest(days) day ORDER BY day)
    AND array_position(days, NULL) IS NULL
    AND COALESCE(1 <= ALL(days) AND maximum >= ALL(days), false);
$days$;
REVOKE ALL ON FUNCTION eb_private.fn_schedule_days(smallint[], smallint) FROM PUBLIC;

CREATE TABLE public.schedules (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_schedules_pk PRIMARY KEY,
  budget_id uuid NOT NULL CONSTRAINT fk_schedules_budget REFERENCES public.budgets(id) ON DELETE CASCADE,
  flow_id uuid NOT NULL,
  amount public.minor_units NOT NULL CONSTRAINT ck_schedules_amount CHECK (amount >= 0),
  kind text NOT NULL CONSTRAINT ck_schedules_kind CHECK (kind IN ('one-time', 'weekly', 'monthly')),
  interval_every integer,
  one_time_date public.date_only,
  start_date public.date_only,
  end_date public.date_only,
  weekdays smallint[] NOT NULL DEFAULT '{}',
  month_days smallint[] NOT NULL DEFAULT '{}',
  starting_position public.positive_integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_schedules_budget_id UNIQUE (budget_id, id),
  CONSTRAINT idx_schedules_flow_id UNIQUE (budget_id, flow_id, id),
  CONSTRAINT fk_schedules_flow FOREIGN KEY (budget_id, flow_id) REFERENCES public.flows(budget_id, id) ON DELETE CASCADE,
  CONSTRAINT ck_schedules_weekdays CHECK (eb_private.fn_schedule_days(weekdays, 7::smallint)),
  CONSTRAINT ck_schedules_month_days CHECK (eb_private.fn_schedule_days(month_days, 32::smallint)),
  CONSTRAINT ck_schedules_dates CHECK (end_date IS NULL OR end_date >= COALESCE(one_time_date, start_date)),
  CONSTRAINT ck_schedules_timing CHECK (
    (kind = 'one-time' AND one_time_date IS NOT NULL AND start_date IS NULL AND interval_every IS NULL AND cardinality(weekdays) = 0 AND cardinality(month_days) = 0)
    OR (kind = 'weekly' AND one_time_date IS NULL AND start_date IS NOT NULL AND interval_every IS NOT NULL AND interval_every BETWEEN 1 AND 10000 AND cardinality(weekdays) BETWEEN 1 AND 7 AND weekdays <@ ARRAY[1,2,3,4,5,6,7]::smallint[] AND cardinality(month_days) = 0)
    OR (kind = 'monthly' AND one_time_date IS NULL AND start_date IS NOT NULL AND interval_every IS NOT NULL AND interval_every BETWEEN 1 AND 10000 AND cardinality(weekdays) = 0 AND cardinality(month_days) BETWEEN 1 AND 32 AND month_days <@ ARRAY[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32]::smallint[])
  )
);
CREATE INDEX idx_schedules_flow ON public.schedules(budget_id, flow_id, id);

-- Application permissions and commands are added only after their invariant tests.
DO $privileges$
DECLARE table_name text; role_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['budgets', 'budget_access', 'user_budget_sort', 'invitations', 'access_audit', 'accounts', 'categories', 'flows', 'schedules'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', table_name);
    FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM %I', table_name, role_name);
    END LOOP;
  END LOOP;
END $privileges$;

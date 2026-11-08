-- Scope keys are historical identities. Authorized creation/lifecycle commands own
-- their live-resource checks; deletion cannot erase a committed receipt by cascade.
CREATE TABLE public.scope_revisions (
  kind text NOT NULL CONSTRAINT ck_scope_revisions_kind CHECK (kind IN ('budget', 'personal', 'instance')),
  id uuid NOT NULL,
  revision public.nonnegative_integer NOT NULL DEFAULT 0,
  minimum_retained_revision public.nonnegative_integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  CONSTRAINT idx_scope_revisions_pk PRIMARY KEY (kind, id),
  CONSTRAINT ck_scope_revisions_retention CHECK (minimum_retained_revision <= revision)
);

CREATE TABLE public.mutation_receipts (
  actor_id uuid NOT NULL,
  request_id uuid NOT NULL,
  scope_kind text NOT NULL,
  scope_id uuid NOT NULL,
  command text NOT NULL CONSTRAINT ck_mutation_receipts_command CHECK (length(command) > 0),
  input_sha256 text NOT NULL CONSTRAINT ck_mutation_receipts_input CHECK (input_sha256 ~ '^[a-f0-9]{64}$'),
  result jsonb NOT NULL CONSTRAINT ck_mutation_receipts_result CHECK (jsonb_typeof(result) = 'object'),
  committed_revision public.positive_integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  CONSTRAINT idx_mutation_receipts_pk PRIMARY KEY (actor_id, request_id),
  CONSTRAINT fk_mutation_receipts_scope FOREIGN KEY (scope_kind, scope_id) REFERENCES public.scope_revisions(kind, id) ON DELETE RESTRICT
);
CREATE INDEX idx_mutation_receipts_scope ON public.mutation_receipts(scope_kind, scope_id, created_at, request_id);

-- A delete operation is the tombstone. No financial row or secret enters this log.
CREATE TABLE public.scope_changes (
  scope_kind text NOT NULL,
  scope_id uuid NOT NULL,
  revision public.positive_integer NOT NULL,
  ordinal public.positive_integer NOT NULL,
  entity_kind text NOT NULL CONSTRAINT ck_scope_changes_kind CHECK (length(entity_kind) > 0),
  entity_id uuid NOT NULL,
  entity_version public.positive_integer NOT NULL,
  operation text NOT NULL CONSTRAINT ck_scope_changes_operation CHECK (operation IN ('upsert', 'delete', 'invalidate')),
  request_id uuid,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  CONSTRAINT idx_scope_changes_pk PRIMARY KEY (scope_kind, scope_id, revision, ordinal),
  CONSTRAINT idx_scope_changes_entity_revision UNIQUE (scope_kind, scope_id, revision, entity_kind, entity_id),
  CONSTRAINT fk_scope_changes_scope FOREIGN KEY (scope_kind, scope_id) REFERENCES public.scope_revisions(kind, id) ON DELETE RESTRICT
);
CREATE INDEX idx_scope_changes_entity ON public.scope_changes(scope_kind, scope_id, entity_kind, entity_id, revision DESC);

CREATE TABLE public.change_delivery (
  scope_kind text NOT NULL,
  scope_id uuid NOT NULL,
  revision public.positive_integer NOT NULL,
  attempts public.nonnegative_integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  delivered_at timestamptz,
  last_error_code text,
  CONSTRAINT idx_change_delivery_pk PRIMARY KEY (scope_kind, scope_id, revision),
  CONSTRAINT fk_change_delivery_scope FOREIGN KEY (scope_kind, scope_id) REFERENCES public.scope_revisions(kind, id) ON DELETE RESTRICT
);
CREATE INDEX idx_change_delivery_due ON public.change_delivery(next_attempt_at) WHERE delivered_at IS NULL;

CREATE TABLE public.jobs (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_jobs_pk PRIMARY KEY,
  actor_id uuid NOT NULL,
  scope_kind text NOT NULL,
  scope_id uuid NOT NULL,
  kind text NOT NULL CONSTRAINT ck_jobs_kind CHECK (length(kind) > 0),
  idempotency_key text NOT NULL CONSTRAINT ck_jobs_key CHECK (length(idempotency_key) > 0),
  input_revision public.nonnegative_integer NOT NULL,
  parameters jsonb NOT NULL DEFAULT '{}' CONSTRAINT ck_jobs_parameters CHECK (jsonb_typeof(parameters) = 'object'),
  state text NOT NULL DEFAULT 'queued' CONSTRAINT ck_jobs_state CHECK (state IN ('queued', 'running', 'retry-wait', 'uncertain', 'succeeded', 'failed', 'cancelled')),
  priority integer NOT NULL DEFAULT 0,
  next_run_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  attempts public.nonnegative_integer NOT NULL DEFAULT 0,
  max_attempts public.positive_integer NOT NULL DEFAULT 5,
  fence public.nonnegative_integer NOT NULL DEFAULT 0,
  lease_token uuid,
  lease_expires_at timestamptz,
  heartbeat_at timestamptz,
  progress_done public.nonnegative_integer NOT NULL DEFAULT 0,
  progress_total public.nonnegative_integer,
  error_code text,
  cancel_requested_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_jobs_scope_id UNIQUE (scope_kind, scope_id, id),
  CONSTRAINT idx_jobs_request UNIQUE (actor_id, scope_kind, scope_id, kind, idempotency_key),
  CONSTRAINT ck_jobs_attempts CHECK (attempts <= max_attempts),
  CONSTRAINT ck_jobs_progress CHECK (progress_total IS NULL OR progress_done <= progress_total),
  CONSTRAINT ck_jobs_lease CHECK (
    (state = 'running' AND lease_token IS NOT NULL AND lease_expires_at IS NOT NULL AND heartbeat_at IS NOT NULL
      AND lease_expires_at > heartbeat_at AND attempts > 0 AND fence > 0)
    OR (state <> 'running' AND lease_token IS NULL AND lease_expires_at IS NULL AND heartbeat_at IS NULL)),
  CONSTRAINT ck_jobs_terminal CHECK ((state IN ('succeeded', 'failed', 'cancelled')) = (finished_at IS NOT NULL)),
  CONSTRAINT ck_jobs_cancelled CHECK (state <> 'cancelled' OR cancel_requested_at IS NOT NULL),
  CONSTRAINT fk_jobs_scope FOREIGN KEY (scope_kind, scope_id) REFERENCES public.scope_revisions(kind, id) ON DELETE RESTRICT
);
CREATE INDEX idx_jobs_due ON public.jobs(priority DESC, next_run_at, id) WHERE state IN ('queued', 'retry-wait');
CREATE INDEX idx_jobs_expired ON public.jobs(lease_expires_at) WHERE state = 'running';
CREATE INDEX idx_jobs_actor ON public.jobs(actor_id, scope_kind, scope_id, created_at DESC, id);

CREATE TABLE public.job_attempts (
  job_id uuid NOT NULL CONSTRAINT fk_job_attempts_job REFERENCES public.jobs(id) ON DELETE RESTRICT,
  attempt public.positive_integer NOT NULL,
  fence public.positive_integer NOT NULL,
  outcome text NOT NULL DEFAULT 'started' CONSTRAINT ck_job_attempts_outcome CHECK (outcome IN ('started', 'succeeded', 'retryable-error', 'permanent-error', 'uncertain', 'cancelled')),
  external_operation_key text,
  provider_receipt_sha256 text CONSTRAINT ck_job_attempts_receipt CHECK (provider_receipt_sha256 ~ '^[a-f0-9]{64}$'),
  error_code text,
  started_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  finished_at timestamptz,
  CONSTRAINT idx_job_attempts_pk PRIMARY KEY (job_id, attempt),
  CONSTRAINT idx_job_attempts_fence UNIQUE (job_id, fence),
  CONSTRAINT ck_job_attempts_finished CHECK ((outcome = 'started') = (finished_at IS NULL) AND (finished_at IS NULL OR finished_at >= started_at))
);

CREATE TABLE public.job_schedules (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_job_schedules_pk PRIMARY KEY,
  actor_id uuid NOT NULL,
  scope_kind text NOT NULL,
  scope_id uuid NOT NULL,
  job_kind text NOT NULL,
  key text NOT NULL,
  parameters jsonb NOT NULL DEFAULT '{}' CONSTRAINT ck_job_schedules_parameters CHECK (jsonb_typeof(parameters) = 'object'),
  cadence text NOT NULL CONSTRAINT ck_job_schedules_cadence CHECK (cadence IN ('interval', 'daily', 'weekly')),
  interval_seconds public.positive_integer,
  hour smallint,
  weekday smallint,
  timezone text NOT NULL,
  missed_policy text NOT NULL DEFAULT 'run-once' CONSTRAINT ck_job_schedules_missed CHECK (missed_policy IN ('run-once', 'skip')),
  enabled boolean NOT NULL DEFAULT true,
  next_run_at timestamptz NOT NULL,
  last_run_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_job_schedules_key UNIQUE (actor_id, scope_kind, scope_id, key),
  CONSTRAINT ck_job_schedules_shape CHECK (
    (cadence = 'interval' AND interval_seconds IS NOT NULL AND hour IS NULL AND weekday IS NULL)
    OR (cadence = 'daily' AND interval_seconds IS NULL AND hour IS NOT NULL AND hour BETWEEN 0 AND 23 AND weekday IS NULL)
    OR (cadence = 'weekly' AND interval_seconds IS NULL AND hour IS NOT NULL AND hour BETWEEN 0 AND 23 AND weekday IS NOT NULL AND weekday BETWEEN 1 AND 7)),
  CONSTRAINT fk_job_schedules_scope FOREIGN KEY (scope_kind, scope_id) REFERENCES public.scope_revisions(kind, id) ON DELETE RESTRICT
);
CREATE INDEX idx_job_schedules_due ON public.job_schedules(next_run_at) WHERE enabled;
ALTER TABLE public.object_pins ADD CONSTRAINT fk_object_pins_job FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE RESTRICT;

DO $privileges$
DECLARE table_name text; role_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['scope_revisions', 'mutation_receipts', 'scope_changes', 'change_delivery', 'jobs', 'job_attempts', 'job_schedules'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', table_name);
    FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM %I', table_name, role_name);
    END LOOP;
  END LOOP;
END $privileges$;

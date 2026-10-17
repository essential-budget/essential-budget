CREATE DOMAIN public.notification_kind AS text CONSTRAINT ck_notification_kind CHECK (VALUE IN (
  'budget-invite', 'instance-invite', 'budget-updated', 'access-changed', 'access-revoked',
  'budget-deleted', 'user-left', 'owner-demoted', 'bank-reauth-required', 'bank-connection-restored',
  'bill-due-digest', 'receipt-price-low', 'receipt-recap-annual', 'account-removal-notice', 'system'
));

CREATE TABLE public.notification_preferences (
  user_id uuid CONSTRAINT idx_notification_preferences_pk PRIMARY KEY
    CONSTRAINT fk_notification_preferences_user REFERENCES public.users(id) ON DELETE CASCADE,
  push_enabled boolean NOT NULL DEFAULT false,
  delivery_hour smallint NOT NULL DEFAULT 9 CONSTRAINT ck_notification_preferences_hour CHECK (delivery_hour BETWEEN 0 AND 23),
  timezone text NOT NULL DEFAULT 'UTC',
  digest_frequency text NOT NULL DEFAULT 'daily' CONSTRAINT ck_notification_preferences_frequency CHECK (digest_frequency IN ('daily', 'weekly')),
  digest_weekday smallint NOT NULL DEFAULT 1 CONSTRAINT ck_notification_preferences_weekday CHECK (digest_weekday BETWEEN 0 AND 6),
  include_past_due boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1
);

CREATE TABLE public.notification_kind_preferences (
  user_id uuid NOT NULL CONSTRAINT fk_notification_kind_preferences_user REFERENCES public.users(id) ON DELETE CASCADE,
  kind public.notification_kind NOT NULL,
  enabled boolean NOT NULL,
  CONSTRAINT idx_notification_kind_preferences_pk PRIMARY KEY (user_id, kind)
);

CREATE TABLE public.notifications (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_notifications_pk PRIMARY KEY,
  recipient_id uuid NOT NULL CONSTRAINT fk_notifications_recipient REFERENCES public.users(id) ON DELETE CASCADE,
  kind public.notification_kind NOT NULL,
  -- Historical resource identity can survive revocation/deletion notices.
  -- Creation/delivery must recheck live access and validate kind-specific parameters.
  budget_id uuid,
  invitation_id uuid CONSTRAINT fk_notifications_invitation REFERENCES public.invitations(id) ON DELETE SET NULL,
  parameters jsonb NOT NULL DEFAULT '{}' CONSTRAINT ck_notifications_parameters CHECK (jsonb_typeof(parameters) = 'object'),
  read_at timestamptz,
  actioned_at timestamptz,
  response text CONSTRAINT ck_notifications_response CHECK (response IN ('accepted', 'declined')),
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_notifications_recipient_id UNIQUE (recipient_id, id),
  CONSTRAINT idx_notifications_kind_id UNIQUE (recipient_id, kind, id),
  CONSTRAINT ck_notifications_response_kind CHECK (response IS NULL OR (kind IN ('budget-invite', 'instance-invite') AND actioned_at IS NOT NULL))
);
CREATE INDEX idx_notifications_inbox ON public.notifications(recipient_id, created_at DESC, id);
CREATE INDEX idx_notifications_unread ON public.notifications(recipient_id, created_at DESC, id) WHERE read_at IS NULL;

-- Deleting an old inbox row must not make its delivery key new again.
CREATE TABLE public.notification_dedup (
  recipient_id uuid NOT NULL CONSTRAINT fk_notification_dedup_recipient REFERENCES public.users(id) ON DELETE CASCADE,
  kind public.notification_kind NOT NULL,
  key text NOT NULL CONSTRAINT ck_notification_dedup_key CHECK (length(key) > 0),
  notification_id uuid,
  last_notified_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  CONSTRAINT idx_notification_dedup_pk PRIMARY KEY (recipient_id, kind, key),
  CONSTRAINT fk_notification_dedup_notification FOREIGN KEY (recipient_id, kind, notification_id) REFERENCES public.notifications(recipient_id, kind, id) ON DELETE SET NULL (notification_id)
);

-- Actual endpoint/auth material belongs in the protected secret capability.
CREATE TABLE public.push_subscriptions (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_push_subscriptions_pk PRIMARY KEY,
  owner_user_id uuid NOT NULL CONSTRAINT fk_push_subscriptions_owner REFERENCES public.users(id) ON DELETE CASCADE,
  endpoint_sha256 text NOT NULL CONSTRAINT ck_push_subscriptions_hash CHECK (endpoint_sha256 ~ '^[a-f0-9]{64}$'),
  secret_ref uuid NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  expires_at timestamptz,
  last_success_at timestamptz,
  last_error_code text,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  version public.positive_integer NOT NULL DEFAULT 1,
  CONSTRAINT idx_push_subscriptions_endpoint UNIQUE (owner_user_id, endpoint_sha256),
  CONSTRAINT idx_push_subscriptions_owner_id UNIQUE (owner_user_id, id)
);

CREATE TABLE public.notification_deliveries (
  id uuid DEFAULT public.fn_uuid_v7() CONSTRAINT idx_notification_deliveries_pk PRIMARY KEY,
  recipient_id uuid NOT NULL,
  notification_id uuid NOT NULL,
  channel text NOT NULL CONSTRAINT ck_notification_deliveries_channel CHECK (channel IN ('push', 'email', 'os')),
  target_key text NOT NULL CONSTRAINT ck_notification_deliveries_key CHECK (length(target_key) > 0),
  push_subscription_id uuid,
  job_id uuid CONSTRAINT fk_notification_deliveries_job REFERENCES public.jobs(id) ON DELETE RESTRICT,
  state text NOT NULL DEFAULT 'pending' CONSTRAINT ck_notification_deliveries_state CHECK (state IN ('pending', 'sent', 'uncertain', 'failed', 'skipped')),
  sent_at timestamptz,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds', CURRENT_TIMESTAMP),
  CONSTRAINT idx_notification_deliveries_key UNIQUE (notification_id, channel, target_key),
  CONSTRAINT ck_notification_deliveries_push CHECK (channel = 'push' OR push_subscription_id IS NULL),
  CONSTRAINT ck_notification_deliveries_sent CHECK ((state = 'sent') = (sent_at IS NOT NULL)),
  CONSTRAINT fk_notification_deliveries_notification FOREIGN KEY (recipient_id, notification_id) REFERENCES public.notifications(recipient_id, id) ON DELETE CASCADE,
  CONSTRAINT fk_notification_deliveries_subscription FOREIGN KEY (recipient_id, push_subscription_id) REFERENCES public.push_subscriptions(owner_user_id, id) ON DELETE SET NULL (push_subscription_id)
);

DO $privileges$
DECLARE table_name text; role_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['notification_preferences', 'notification_kind_preferences', 'notifications', 'notification_dedup', 'push_subscriptions', 'notification_deliveries'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', table_name);
    FOR role_name IN SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM %I', table_name, role_name);
    END LOOP;
  END LOOP;
END $privileges$;

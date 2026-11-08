import { afterAll, beforeAll, describe, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";

const fixture = `
  INSERT INTO public.users (id) VALUES ('00000000-0000-4000-8000-000000000001'), ('00000000-0000-4000-8000-000000000002');
  INSERT INTO public.notifications (id, recipient_id, kind) VALUES
    ('00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000001', 'bill-due-digest'),
    ('00000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000002', 'bill-due-digest');
`;
const reject = (statement: string, condition: string) => `
  DO $assert$ BEGIN
    BEGIN ${statement}; EXCEPTION WHEN ${condition} THEN RETURN; END;
    RAISE EXCEPTION 'Expected constraint rejection';
  END $assert$;
`;

describe("recipient notification metadata", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "local", sources));
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  it("retains opt-in defaults and bounded calendar choices with typed kinds", async () => {
    await database.sql(`BEGIN; ${fixture}
      INSERT INTO public.notification_preferences (user_id) VALUES ('00000000-0000-4000-8000-000000000001');
      DO $assert$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM public.notification_preferences WHERE NOT push_enabled AND delivery_hour = 9 AND digest_frequency = 'daily' AND digest_weekday = 1 AND NOT include_past_due) THEN
          RAISE EXCEPTION 'Notification defaults changed';
        END IF;
      END $assert$;
      UPDATE public.notification_preferences SET digest_frequency = 'weekly', digest_weekday = 0;
      UPDATE public.notification_preferences SET digest_weekday = 6, delivery_hour = 23;
      ${reject("UPDATE public.notification_preferences SET delivery_hour = 24", "check_violation")}
      ${reject("UPDATE public.notification_preferences SET digest_weekday = 7", "check_violation")}
      ${reject("INSERT INTO public.notification_kind_preferences (user_id, kind, enabled) VALUES ('00000000-0000-4000-8000-000000000001', 'unsupported-kind', true)", "check_violation")}
      ${reject("UPDATE public.notifications SET response = 'accepted', actioned_at = CURRENT_TIMESTAMP", "check_violation")}
      UPDATE public.notifications SET kind = 'budget-invite';
      ${reject("UPDATE public.notifications SET response = 'accepted'", "check_violation")}
      UPDATE public.notifications SET response = 'accepted', actioned_at = CURRENT_TIMESTAMP;
      ROLLBACK;`);
  });

  it("preserves delivery deduplication after inbox cleanup and isolates recipients", async () => {
    await database.sql(`BEGIN; ${fixture}
      INSERT INTO public.notification_dedup (recipient_id, kind, key, notification_id) VALUES
        ('00000000-0000-4000-8000-000000000001', 'bill-due-digest', 'synthetic-day', '00000000-0000-4000-8000-000000000010');
      ${reject("UPDATE public.notification_dedup SET notification_id = '00000000-0000-4000-8000-000000000011'", "foreign_key_violation")}
      ${reject("UPDATE public.notification_dedup SET kind = 'receipt-price-low'", "foreign_key_violation")}
      DELETE FROM public.notifications WHERE id = '00000000-0000-4000-8000-000000000010';
      ${reject("INSERT INTO public.notification_dedup (recipient_id, kind, key) VALUES ('00000000-0000-4000-8000-000000000001', 'bill-due-digest', 'synthetic-day')", "unique_violation")}
      DO $assert$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM public.notification_dedup WHERE notification_id IS NULL AND key = 'synthetic-day') THEN
          RAISE EXCEPTION 'Inbox cleanup erased deduplication';
        END IF;
      END $assert$;
      ROLLBACK;`);
  });

  it("keeps push targets owner-bound and requires confirmed sent metadata", async () => {
    await database.sql(`BEGIN; ${fixture}
      INSERT INTO public.push_subscriptions (id, owner_user_id, endpoint_sha256, secret_ref) VALUES
        ('00000000-0000-4000-8000-000000000020', '00000000-0000-4000-8000-000000000001', repeat('a',64), '00000000-0000-4000-8000-000000000030'),
        ('00000000-0000-4000-8000-000000000021', '00000000-0000-4000-8000-000000000002', repeat('b',64), '00000000-0000-4000-8000-000000000031');
      INSERT INTO public.notification_deliveries (recipient_id, notification_id, channel, target_key, push_subscription_id) VALUES
        ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000010', 'push', 'synthetic-browser', '00000000-0000-4000-8000-000000000020');
      ${reject("UPDATE public.notification_deliveries SET push_subscription_id = '00000000-0000-4000-8000-000000000021'", "foreign_key_violation")}
      ${reject("UPDATE public.notification_deliveries SET channel = 'email'", "check_violation")}
      ${reject("UPDATE public.notification_deliveries SET state = 'sent'", "check_violation")}
      UPDATE public.notification_deliveries SET state = 'uncertain';
      UPDATE public.notification_deliveries SET state = 'sent', sent_at = CURRENT_TIMESTAMP;
      DELETE FROM public.push_subscriptions WHERE owner_user_id = '00000000-0000-4000-8000-000000000001';
      DO $assert$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM public.notification_deliveries WHERE state = 'sent' AND push_subscription_id IS NULL) THEN
          RAISE EXCEPTION 'Unsubscribe erased delivery outcome';
        END IF;
      END $assert$;
      ROLLBACK;`);
  });
});

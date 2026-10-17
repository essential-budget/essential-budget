import { afterAll, beforeAll, describe, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";

const fixture = `
  INSERT INTO public.users (id) VALUES ('00000000-0000-4000-8000-000000000001');
  INSERT INTO public.scope_revisions (kind, id) VALUES ('personal', '00000000-0000-4000-8000-000000000001');
  INSERT INTO public.jobs (id, actor_id, scope_kind, scope_id, kind, idempotency_key, input_revision) VALUES
    ('00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000001', 'personal', '00000000-0000-4000-8000-000000000001', 'synthetic-generation', 'synthetic-request', 0);
`;
const reject = (statement: string, condition: string) => `
  DO $assert$ BEGIN
    BEGIN ${statement}; EXCEPTION WHEN ${condition} THEN RETURN; END;
    RAISE EXCEPTION 'Expected constraint rejection';
  END $assert$;
`;

describe("durable execution and revision metadata", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "local", sources));
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  it("requires complete running leases, bounded attempts and coherent terminal metadata", async () => {
    await database.sql(`BEGIN; ${fixture}
      ${reject("UPDATE public.jobs SET state = 'running'", "check_violation")}
      ${reject("UPDATE public.jobs SET attempts = 6", "check_violation")}
      ${reject("UPDATE public.jobs SET progress_total = 2, progress_done = 3", "check_violation")}
      ${reject("INSERT INTO public.jobs (actor_id, scope_kind, scope_id, kind, idempotency_key, input_revision) SELECT actor_id, scope_kind, scope_id, kind, idempotency_key, input_revision FROM public.jobs", "unique_violation")}
      UPDATE public.jobs SET state = 'running', lease_token = '00000000-0000-4000-8000-000000000020', heartbeat_at = CURRENT_TIMESTAMP, lease_expires_at = CURRENT_TIMESTAMP + interval '30 seconds', attempts = 1, fence = 1;
      ${reject("UPDATE public.jobs SET lease_expires_at = heartbeat_at", "check_violation")}
      ${reject("UPDATE public.jobs SET fence = 0", "check_violation")}
      ${reject("UPDATE public.jobs SET state = 'succeeded', finished_at = CURRENT_TIMESTAMP", "check_violation")}
      UPDATE public.jobs SET state = 'uncertain', lease_token = NULL, lease_expires_at = NULL, heartbeat_at = NULL;
      ${reject("UPDATE public.jobs SET state = 'cancelled', finished_at = CURRENT_TIMESTAMP", "check_violation")}
      UPDATE public.jobs SET state = 'cancelled', cancel_requested_at = CURRENT_TIMESTAMP, finished_at = CURRENT_TIMESTAMP;
      ROLLBACK;`);
  });

  it("retains attempt evidence and rejects incomplete recurring schedules", async () => {
    await database.sql(`BEGIN; ${fixture}
      INSERT INTO public.job_attempts (job_id, attempt, fence) VALUES ('00000000-0000-4000-8000-000000000010', 1, 1);
      ${reject("INSERT INTO public.job_attempts (job_id, attempt, fence) VALUES ('00000000-0000-4000-8000-000000000010', 2, 1)", "unique_violation")}
      ${reject("UPDATE public.job_attempts SET outcome = 'uncertain'", "check_violation")}
      UPDATE public.job_attempts SET outcome = 'uncertain', finished_at = CURRENT_TIMESTAMP, external_operation_key = 'synthetic-provider-id';
      ${reject("DELETE FROM public.jobs", "foreign_key_violation")}
      INSERT INTO public.job_schedules (actor_id, scope_kind, scope_id, job_kind, key, cadence, hour, weekday, timezone, next_run_at) VALUES
        ('00000000-0000-4000-8000-000000000001', 'personal', '00000000-0000-4000-8000-000000000001', 'synthetic-digest', 'synthetic-weekly', 'weekly', 9, 1, 'UTC', CURRENT_TIMESTAMP);
      ${reject("UPDATE public.job_schedules SET weekday = NULL", "check_violation")}
      ${reject("UPDATE public.job_schedules SET hour = 24", "check_violation")}
      ${reject("UPDATE public.job_schedules SET cadence = 'interval', hour = NULL, weekday = NULL", "check_violation")}
      UPDATE public.job_schedules SET cadence = 'interval', hour = NULL, weekday = NULL, interval_seconds = 60;
      ROLLBACK;`);
  });

  it("keeps actor/request identity and tombstones durable without financial event payloads", async () => {
    await database.sql(`BEGIN; ${fixture}
      UPDATE public.scope_revisions SET revision = 1;
      INSERT INTO public.mutation_receipts (actor_id, request_id, scope_kind, scope_id, command, input_sha256, result, committed_revision) VALUES
        ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000030', 'personal', '00000000-0000-4000-8000-000000000001', 'synthetic-delete', repeat('a',64), '{"entities":[],"deleted":[]}', 1);
      ${reject("INSERT INTO public.mutation_receipts SELECT * FROM public.mutation_receipts", "unique_violation")}
      ${reject("UPDATE public.mutation_receipts SET result = '[]'", "check_violation")}
      ${reject("UPDATE public.scope_revisions SET minimum_retained_revision = 2", "check_violation")}
      INSERT INTO public.scope_changes (scope_kind, scope_id, revision, ordinal, entity_kind, entity_id, entity_version, operation) VALUES
        ('personal', '00000000-0000-4000-8000-000000000001', 1, 1, 'synthetic-asset', '00000000-0000-4000-8000-000000000040', 2, 'delete');
      ${reject("INSERT INTO public.scope_changes SELECT * FROM public.scope_changes", "unique_violation")}
      ${reject("UPDATE public.scope_changes SET operation = 'financial-payload'", "check_violation")}
      ${reject("DELETE FROM public.scope_revisions", "foreign_key_violation")}
      DELETE FROM public.users;
      DO $assert$ BEGIN
        IF (SELECT count(*) FROM public.mutation_receipts) <> 1 OR (SELECT count(*) FROM public.scope_changes WHERE operation = 'delete') <> 1 THEN
          RAISE EXCEPTION 'Live identity deletion lost replay or tombstone metadata';
        END IF;
      END $assert$;
      ROLLBACK;`);
  });
});

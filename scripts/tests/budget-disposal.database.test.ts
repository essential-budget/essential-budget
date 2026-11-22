import { readFileSync } from "node:fs";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { budgetDeletionImpactSchema } from "../../packages/core/src/budget-deletion.js";
import { synchronizedSql } from "./database-race.js";
import { budgetMutationResultSchema } from "../../packages/core/src/budgets.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, budget, id, json, claims } from "./mutation-fixture.js";
import { financial, resourceSeed } from "./budget-deletion-fixture.js";
const soleOwner = `UPDATE public.budget_access SET role='edit' WHERE budget_id='${budget}' AND user_id='${id(4)}';`;
const command = {
  command: "budget.delete",
  requestId: id(700),
  budgetId: budget,
  expectedVersion: 1,
};
const read = `public.fn_budget_deletion_read(${json({ budgetId: budget })})`;
const capture = `SELECT set_config('synthetic.review',(${read} - ARRAY['budgetId','permission','version','ownerCount','affected','resources','blockers','name'])::text,true);`;
const request = `${json(command)}||jsonb_build_object('review',current_setting('synthetic.review')::jsonb)`;
const dispose = `SELECT set_config('synthetic.result',public.fn_budget_mutate(${request})::text,true);`;
const supported = `${resourceSeed}UPDATE public.jobs SET state='failed',finished_at=CURRENT_TIMESTAMP WHERE id='${id(431)}';`;
const reject = (
  expression: string,
  message = "EB_DEPENDENCY_CONFLICT",
  code = "23503",
) => `DO $assert$ BEGIN
 BEGIN PERFORM ${expression}; EXCEPTION WHEN SQLSTATE '${code}' THEN IF SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;
 RAISE EXCEPTION 'Expected exact disposal refusal';END $assert$;`;
const snapshot = `jsonb_build_object('budget',(SELECT to_jsonb(b) FROM public.budgets b WHERE id='${budget}'),
 'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'),
 'marker',(SELECT to_jsonb(d) FROM eb_private.budget_disposals d WHERE budget_id='${budget}'),
 'receipts',(SELECT count(*) FROM public.mutation_receipts),'changes',(SELECT count(*) FROM public.scope_changes),
 'jobs',(SELECT jsonb_agg(to_jsonb(j) ORDER BY id) FROM public.jobs j),
 'schedules',(SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM public.job_schedules s),
 'images',(SELECT jsonb_agg(to_jsonb(f) ORDER BY id) FROM public.file_objects f),
 'cleanup',(SELECT jsonb_agg(to_jsonb(d) ORDER BY object_id) FROM public.pending_object_deletions d),
 'settings',(SELECT jsonb_agg(to_jsonb(s) ORDER BY user_id) FROM public.user_settings s),
 'postings',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM public.receipt_postings p))`;
describe("reviewed populated budget disposal", () => {
  let database: DisposableDatabase;
  const sql = (body: string) => database.sql("\\set QUIET on\n" + body);
  const value = async (body: string): Promise<unknown> =>
    JSON.parse((await sql(body)).split("\n").at(-1) ?? "");
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await sql(readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"));
    const { manifest, sources } = readMigrations(process.cwd());
    await sql(migrationTransaction(manifest, "hosted", sources));
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  it("deletes linked financial contents with ordered receipt cleanup and an exact replayable tombstone", async () => {
    const result =
      await value(`BEGIN;${fixture}${financial}${soleOwner}${claims()}${capture}${dispose}
   SELECT jsonb_build_object('first',current_setting('synthetic.result')::jsonb,'replay',public.fn_budget_mutate(${request}));ROLLBACK;`);
    expect(result).toEqual({
      first: {
        requestId: id(700),
        scopeRevision: 1,
        entities: [],
        deleted: [{ kind: "budget", id: budget, version: 2 }],
      },
      replay: {
        requestId: id(700),
        scopeRevision: 1,
        entities: [],
        deleted: [{ kind: "budget", id: budget, version: 2 }],
      },
    });
    expect(
      budgetMutationResultSchema.safeParse(
        typeof result === "object" && result !== null && "first" in result
          ? result.first
          : null,
      ).success,
    ).toBe(true);
  });
  it("preserves backup manifests and pins while queueing images and disabling budget jobs/schedules", async () => {
    expect(
      await value(`BEGIN;${fixture}${financial}${soleOwner}${supported}${claims()}${capture}${dispose}RESET ROLE;
   SET CONSTRAINTS ALL IMMEDIATE;
   SELECT jsonb_build_object('budget',(SELECT count(*) FROM public.budgets WHERE id='${budget}'),
    'accounts',(SELECT count(*) FROM public.accounts WHERE budget_id='${budget}'),
    'receipts',(SELECT count(*) FROM public.receipts WHERE budget_id='${budget}'),
    'postings',(SELECT count(*) FROM public.receipt_postings WHERE budget_id='${budget}'),
    'retained',(SELECT owner_user_id FROM eb_private.budget_disposals WHERE budget_id='${budget}'),
    'generations',(SELECT count(*) FROM public.backup_generations WHERE budget_id='${budget}'),
    'pins',(SELECT count(*) FROM public.object_pins),
    'states',(SELECT jsonb_agg(state ORDER BY id) FROM public.file_objects),
    'queued',(SELECT count(*) FROM public.pending_object_deletions),
    'jobs',(SELECT jsonb_agg(state ORDER BY id) FROM public.jobs),
    'enabled',(SELECT count(*) FROM public.job_schedules WHERE enabled));ROLLBACK;`),
    ).toEqual({
      budget: 0,
      accounts: 0,
      receipts: 0,
      postings: 0,
      retained: id(1),
      generations: 2,
      pins: 3,
      states: ["confirmed", "deleting", "confirmed", "deleting"],
      queued: 3,
      jobs: ["cancelled", "failed", "succeeded", "cancelled"],
      enabled: 0,
    });
  });
  it.each([
    [
      "financial revision",
      `UPDATE public.scope_revisions SET revision=1 WHERE kind='budget' AND id='${budget}';`,
    ],
    [
      "same-count pin state",
      `UPDATE public.object_pins SET expires_at=expires_at+interval '1 minute' WHERE download_id='${id(420)}';`,
    ],
    [
      "resource membership",
      `INSERT INTO public.file_objects(budget_id,kind,mime_type,sha256,byte_size,width,height) VALUES('${budget}','image','image/png',repeat('e',64),100,5,5);`,
    ],
  ])(
    "refuses stale %s without disposing any resources",
    async (_label, change) => {
      expect(
        await value(`BEGIN;${fixture}${financial}${soleOwner}${supported}${claims()}${capture}RESET ROLE;${change}
   SELECT set_config('synthetic.before',(${snapshot})::text,true);${claims()}${reject(`public.fn_budget_mutate(${request})`)}RESET ROLE;
   SELECT to_jsonb(current_setting('synthetic.before')::jsonb=${snapshot});ROLLBACK;`),
      ).toBe(true);
    },
  );
  it.each([
    [
      "uncertain job",
      `UPDATE public.jobs SET state='uncertain',finished_at=NULL WHERE id='${id(431)}';`,
    ],
    [
      "unknown work",
      `UPDATE public.jobs SET kind='synthetic.external' WHERE id='${id(430)}';`,
    ],
    [
      "unsupported document",
      `INSERT INTO public.file_objects(budget_id,kind,mime_type,sha256,byte_size) VALUES('${budget}','document','application/pdf',repeat('e',64),100);`,
    ],
    [
      "unclassified populated table",
      `CREATE TABLE public.synthetic_disposal_dependency(id uuid PRIMARY KEY,budget_id uuid REFERENCES public.budgets(id) ON DELETE CASCADE);INSERT INTO public.synthetic_disposal_dependency VALUES('${id(750)}','${budget}');`,
    ],
  ])(
    "protects %s with complete transaction rollback",
    async (_label, change) => {
      expect(
        await value(`BEGIN;${fixture}${financial}${soleOwner}${supported}${change}
   SELECT set_config('synthetic.before',(${snapshot})::text,true);${claims()}${capture}${reject(`public.fn_budget_mutate(${request})`)}RESET ROLE;
   SELECT to_jsonb(current_setting('synthetic.before')::jsonb=${snapshot});ROLLBACK;`),
      ).toBe(true);
    },
  );
  it("retains the legacy empty-only command and sole-owner requirement", async () => {
    await sql(
      `BEGIN;${fixture}${financial}${claims()}${capture}${reject(`public.fn_budget_mutate(${request})`, "EB_BUDGET_HAS_COOWNERS", "23514")}RESET ROLE;${soleOwner}${claims()}${reject(`public.fn_budget_mutate(${json(command)})`)}ROLLBACK;`,
    );
  });
  it.each(["future", "expired"])(
    "finishes the %s search lease and rejects the old worker",
    async (timing) => {
      expect(
        await value(`BEGIN;${fixture}${soleOwner}${supported}
   UPDATE public.jobs SET state='running',attempts=1,fence=1,lease_token='${id(751)}',heartbeat_at=CURRENT_TIMESTAMP-interval '2 minutes',lease_expires_at=CURRENT_TIMESTAMP${timing === "future" ? "+" : "-"}interval '1 minute' WHERE id='${id(430)}';
   INSERT INTO public.job_attempts(job_id,attempt,fence) VALUES('${id(430)}',1,1);
   ${claims()}${capture}${dispose}RESET ROLE;
   SELECT jsonb_build_object('state',(SELECT state FROM public.jobs WHERE id='${id(430)}'),
    'lease',(SELECT lease_token FROM public.jobs WHERE id='${id(430)}'),
    'attempt',(SELECT outcome FROM public.job_attempts WHERE job_id='${id(430)}'),
    'late',eb_private.fn_job_settle('${id(430)}','${id(751)}',1,'succeeded',NULL,false));ROLLBACK;`),
      ).toEqual({
        state: "cancelled",
        lease: null,
        attempt: "cancelled",
        late: false,
      });
    },
  );
  it("delays image retirement until the last retained pin is released", async () => {
    expect(
      await value(`BEGIN;${fixture}${soleOwner}${supported}${claims()}${capture}${dispose}RESET ROLE;
   SELECT public.fn_image_cleanup_claim();
   SELECT set_config('synthetic.protected',(SELECT to_jsonb(state='confirmed')::text FROM public.file_objects WHERE id='${id(400)}'),true);
   DELETE FROM public.object_pins WHERE object_id='${id(400)}';
   SELECT public.fn_image_cleanup_claim();
   SELECT jsonb_build_object('protected',current_setting('synthetic.protected')::jsonb,
    'retired',(SELECT state FROM public.file_objects WHERE id='${id(400)}'),
    'claimed',(SELECT claim_id IS NOT NULL FROM public.pending_object_deletions WHERE object_id='${id(400)}'));ROLLBACK;`),
    ).toEqual({ protected: true, retired: "deleting", claimed: true });
  });
  it("invalidates removed notifications and clears selected settings in committed scope events", async () => {
    expect(
      await value(`BEGIN;${fixture}${soleOwner}
   INSERT INTO public.notifications(id,recipient_id,kind,budget_id) VALUES('${id(760)}','${id(2)}','system','${budget}');
   INSERT INTO public.notification_dedup(recipient_id,kind,key,notification_id) VALUES('${id(2)}','system','synthetic-disposal','${id(760)}');
   UPDATE public.user_settings SET last_selected_budget_id='${budget}' WHERE user_id='${id(1)}';
   ${claims()}${capture}${dispose}RESET ROLE;
   SELECT jsonb_build_object('notices',(SELECT count(*) FROM public.notifications WHERE budget_id='${budget}'),
    'dedup',(SELECT notification_id FROM public.notification_dedup WHERE key='synthetic-disposal'),
    'selected',(SELECT last_selected_budget_id FROM public.user_settings WHERE user_id='${id(1)}'),
    'notificationEvents',(SELECT count(*) FROM public.scope_changes WHERE entity_kind='notification' AND scope_id='${id(2)}'),
    'settingsEvents',(SELECT count(*) FROM public.scope_changes WHERE entity_kind='settings' AND scope_id='${id(1)}'));ROLLBACK;`),
    ).toEqual({
      notices: 0,
      dedup: null,
      selected: null,
      notificationEvents: 1,
      settingsEvents: 1,
    });
  });
  it.each([2, 3, 4, 5, 6])(
    "requires current ownership for actor %s after reviewing",
    async (actor) => {
      await sql(`BEGIN;${fixture}${soleOwner}${claims()}${capture}${claims(actor)}
   ${reject(`public.fn_budget_mutate(${request})`, actor === 3 ? "EB_MEMBERSHIP_REQUIRED" : "EB_DENIED", "42501")}ROLLBACK;`);
    },
  );
  it("refuses a changed root version and exact-request mismatch", async () => {
    await sql(`BEGIN;${fixture}${soleOwner}${claims()}${capture}RESET ROLE;
   UPDATE public.budgets SET version=2 WHERE id='${budget}';${claims()}
   ${reject(`public.fn_budget_mutate(${request})`, "EB_VERSION_CONFLICT", "P0001")}ROLLBACK;`);
    await sql(`BEGIN;${fixture}${soleOwner}${claims()}${capture}${dispose}
   ${reject(`public.fn_budget_mutate(jsonb_set((${request}),'{review,resourceToken}',to_jsonb(repeat('b',64))))`, "EB_DUPLICATE_REQUEST_MISMATCH", "22023")}ROLLBACK;`);
  });
  it("does not replay a committed deletion through a retired identity", async () => {
    await sql(`BEGIN;${fixture}${soleOwner}${claims()}${capture}${dispose}RESET ROLE;
   DELETE FROM auth.sessions WHERE id='${id(101)}';${claims()}
   ${reject(`public.fn_budget_mutate(${request})`, "EB_UNAUTHENTICATED", "42501")}ROLLBACK;`);
  });
  it.each([
    [
      "selected settings",
      `UPDATE public.user_settings SET last_selected_budget_id='${budget}',version=9007199254740991 WHERE user_id='${id(1)}';`,
      "EB_VERSION_OVERFLOW",
    ],
    [
      "budget revision",
      `UPDATE public.scope_revisions SET revision=9007199254740991 WHERE kind='budget' AND id='${budget}';`,
      "EB_REVISION_OVERFLOW",
    ],
    [
      "schedule version",
      `UPDATE public.job_schedules SET version=9007199254740991 WHERE enabled;`,
      "EB_VERSION_OVERFLOW",
    ],
    [
      "job version",
      `UPDATE public.jobs SET version=9007199254740991 WHERE id='${id(430)}';`,
      "EB_VERSION_OVERFLOW",
    ],
  ])(
    "rolls back the marker, cancellations, cleanup and financial changes on exhausted %s",
    async (_label, change, message) => {
      expect(
        await value(`BEGIN;${fixture}${financial}${soleOwner}${supported}${change}
   SELECT set_config('synthetic.before',(${snapshot})::text,true);${claims()}${capture}
   ${reject(`public.fn_budget_mutate(${request})`, message, "22003")}RESET ROLE;
   SELECT to_jsonb(current_setting('synthetic.before')::jsonb=${snapshot});ROLLBACK;`),
      ).toBe(true);
    },
  );
  it("rolls back an earlier cancellation if a running worker has no matching attempt", async () => {
    expect(
      await value(`BEGIN;${fixture}${financial}${soleOwner}${supported}
   UPDATE public.jobs SET state='running',attempts=1,fence=1,lease_token='${id(751)}',heartbeat_at=CURRENT_TIMESTAMP,lease_expires_at=CURRENT_TIMESTAMP+interval '1 minute' WHERE id='${id(433)}';
   SELECT set_config('synthetic.before',(${snapshot})::text,true);${claims()}${capture}
   ${reject(`public.fn_budget_mutate(${request})`, "EB_JOB_ATTEMPT_MISSING", "55000")}RESET ROLE;
   SELECT to_jsonb(current_setting('synthetic.before')::jsonb=${snapshot});ROLLBACK;`),
    ).toBe(true);
  });
  it.each(["pending", "uncertain", "sent"])(
    "protects %s notification delivery and its linked personal work",
    async (state) => {
      expect(
        await value(`BEGIN;${fixture}${soleOwner}${supported}
   INSERT INTO public.notifications(id,recipient_id,kind,budget_id) VALUES('${id(760)}','${id(2)}','system','${budget}');
   INSERT INTO public.scope_revisions(kind,id) VALUES('personal','${id(2)}') ON CONFLICT DO NOTHING;
   INSERT INTO public.jobs(id,actor_id,scope_kind,scope_id,kind,idempotency_key,input_revision) VALUES('${id(761)}','${id(2)}','personal','${id(2)}','notification.send','synthetic-delivery',0);
   INSERT INTO public.notification_deliveries(id,recipient_id,notification_id,channel,target_key,job_id,state,sent_at)
    VALUES('${id(762)}','${id(2)}','${id(760)}','email','synthetic-target','${id(761)}','${state}',${state === "sent" ? "CURRENT_TIMESTAMP" : "NULL"});
   ${claims()}${capture}${reject(`public.fn_budget_mutate(${request})`)}RESET ROLE;
   SELECT jsonb_build_object('budget',(SELECT count(*) FROM public.budgets WHERE id='${budget}'),
    'delivery',(SELECT state FROM public.notification_deliveries WHERE id='${id(762)}'),
    'personalJob',(SELECT state FROM public.jobs WHERE id='${id(761)}'),
    'marker',(SELECT count(*) FROM eb_private.budget_disposals));ROLLBACK;`),
      ).toEqual({
        budget: 1,
        delivery: state,
        personalJob: "queued",
        marker: 0,
      });
    },
  );
  it("keeps unrelated personal and other-budget resources unchanged", async () => {
    const foreign = `jsonb_build_object('file',(SELECT to_jsonb(f) FROM public.file_objects f WHERE id='${id(770)}'),
   'budget',(SELECT to_jsonb(b) FROM public.budgets b WHERE id='${id(21)}'),
   'credentials',(SELECT jsonb_agg(to_jsonb(b) ORDER BY owner_user_id,provider) FROM eb_private.personal_secret_bindings b),
   'vault',(SELECT jsonb_agg(to_jsonb(v) ORDER BY id) FROM vault.secrets v),
   'jobs',(SELECT jsonb_agg(to_jsonb(j) ORDER BY id) FROM public.jobs j WHERE id IN ('${id(771)}','${id(772)}')))`;
    expect(
      await value(`BEGIN;${fixture}${soleOwner}${supported}
   INSERT INTO public.budgets(id,name,currency) VALUES('${id(21)}','Synthetic unrelated','JPY');
   INSERT INTO eb_private.personal_secret_bindings(owner_user_id,provider,vault_id) SELECT '${id(1)}','gemini',vault.create_secret('synthetic-disposal-credential');
   INSERT INTO public.scope_revisions(kind,id) VALUES('budget','${id(21)}');
   INSERT INTO public.file_objects(id,owner_user_id,kind,mime_type,sha256,byte_size) VALUES('${id(770)}','${id(1)}','document','application/pdf',repeat('e',64),100);
   INSERT INTO public.jobs(id,actor_id,scope_kind,scope_id,kind,idempotency_key,input_revision)
    VALUES('${id(771)}','${id(1)}','personal','${id(1)}','synthetic.external','synthetic-personal',0),('${id(772)}','${id(1)}','budget','${id(21)}','synthetic.external','synthetic-foreign',0);
   SELECT set_config('synthetic.foreign',(${foreign})::text,true);${claims()}${capture}${dispose}RESET ROLE;
   SELECT to_jsonb(current_setting('synthetic.foreign')::jsonb=${foreign});ROLLBACK;`),
    ).toBe(true);
  });
  it.each([
    null,
    {},
    { scopeRevision: -1, resourceToken: "b".repeat(64) },
    { scopeRevision: 0, resourceToken: "invalid" },
    { scopeRevision: 0, resourceToken: "b".repeat(64), ownerId: id(1) },
  ])(
    "rejects malformed disposal review %j before side effects",
    async (review) => {
      await sql(`BEGIN;${fixture}${soleOwner}${claims()}
   ${reject(`public.fn_budget_mutate(${json({ ...command, review })})`, "EB_INVALID_INPUT", "22023")}ROLLBACK;`);
    },
  );
  it.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
    "orders a public image pin against reviewed disposal under %s",
    async (isolation) => {
      const isolated = await DisposableDatabase.create();
      try {
        await isolated.sql(
          readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
        );
        const { manifest, sources } = readMigrations(process.cwd());
        await isolated.sql(migrationTransaction(manifest, "hosted", sources));
        await isolated.sql(fixture + soleOwner + supported);
        const impact = budgetDeletionImpactSchema.parse(
          JSON.parse(
            (
              await isolated.sql(
                `\\set QUIET on\nBEGIN;${claims()}SELECT ${read};COMMIT;`,
              )
            )
              .split("\n")
              .at(-1) ?? "",
          ),
        );
        const reviewed = {
          ...command,
          review: {
            scopeRevision: impact.scopeRevision,
            resourceToken: impact.resourceToken,
          },
        };
        const results = await synchronizedSql(isolated, isolation, [
          {
            prepare: `CREATE FUNCTION pg_temp.disposal_race() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN
     PERFORM public.fn_budget_mutate(${json(reviewed)});RETURN 'deleted';
     EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';WHEN foreign_key_violation THEN
      IF SQLERRM='EB_DEPENDENCY_CONFLICT' THEN RETURN 'stale-review';END IF;RAISE;END $test$;
     GRANT EXECUTE ON FUNCTION pg_temp.disposal_race() TO authenticated;`,
            run: `${claims()}SELECT pg_temp.disposal_race()`,
          },
          {
            prepare: `CREATE FUNCTION pg_temp.pin_race() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN
     PERFORM public.fn_image_pin(${json({ objectId: id(400) })});RETURN 'pinned';
     EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';WHEN insufficient_privilege THEN
      IF SQLERRM='EB_DENIED' THEN RETURN 'denied';END IF;RAISE;END $test$;
     GRANT EXECUTE ON FUNCTION pg_temp.pin_race() TO authenticated;`,
            run: `${claims()}SELECT pg_temp.pin_race()`,
          },
        ]);
        expect(
          isolation === "READ COMMITTED"
            ? [
                ["deleted", "denied"],
                ["stale-review", "pinned"],
              ]
            : [
                ["deleted", "stale-snapshot"],
                ["stale-snapshot", "pinned"],
              ],
        ).toContainEqual(results);
        expect(
          await isolated.sql(
            `SELECT count(*) FROM public.budgets WHERE id='${budget}'`,
          ),
        ).toBe(results[0] === "deleted" ? "0" : "1");
        expect(
          await isolated.sql(
            "SELECT count(*) FROM eb_private.budget_disposals",
          ),
        ).toBe(results[0] === "deleted" ? "1" : "0");
      } finally {
        await isolated.dispose();
      }
    },
  );
  it("leaves only retained files and generations among every public budget-owned table", async () => {
    expect(
      await value(`BEGIN;${fixture}${financial}${soleOwner}${supported}${claims()}${capture}${dispose}RESET ROLE;
   DO $inventory$ DECLARE relation_name text;remaining bigint;summary jsonb:='{}';BEGIN
    FOR relation_name IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
     JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname='budget_id' AND NOT a.attisdropped
     WHERE n.nspname='public' AND c.relkind='r' AND a.atttypid='uuid'::regtype ORDER BY c.relname LOOP
     EXECUTE format('SELECT count(*) FROM public.%I WHERE budget_id=$1',relation_name) INTO remaining USING '${budget}'::uuid;
     IF remaining>0 THEN summary:=summary||jsonb_build_object(relation_name,remaining);END IF;
    END LOOP;PERFORM set_config('synthetic.remaining',summary::text,true);
   END $inventory$;
   SET CONSTRAINTS ALL IMMEDIATE;SELECT current_setting('synthetic.remaining')::jsonb;ROLLBACK;`),
    ).toEqual({ backup_generations: 2, file_objects: 4 });
  });
});

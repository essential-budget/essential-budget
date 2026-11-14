import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { budgetDeletionImpactSchema } from "../../packages/core/src/budget-deletion.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
import {
  seed,
  schedules,
  dependencies,
  relations,
} from "./account-deletion-fixture.js";
const request = { budgetId: budget };
const financial =
  seed +
  schedules +
  dependencies +
  relations +
  `
 INSERT INTO public.shopping_lists(budget_id,name) VALUES('${budget}','Synthetic shopping');
 INSERT INTO public.recipes(budget_id,title) VALUES('${budget}','Synthetic recipe');
 INSERT INTO public.bank_connections(budget_id,owner_user_id) VALUES('${budget}','${id(1)}');`;
// Resource fixtures are catalog metadata only; this read does not claim byte recovery.
const resourceSeed = `
 INSERT INTO public.file_objects(id,budget_id,kind,state,mime_type,sha256,byte_size,width,height,confirmed_at) VALUES
 ('${id(400)}','${budget}','image','confirmed','image/png',repeat('a',64),100,5,5,CURRENT_TIMESTAMP),
 ('${id(401)}','${budget}','image','confirmed','image/png',repeat('b',64),100,5,5,CURRENT_TIMESTAMP),
 ('${id(402)}','${budget}','archive-part','confirmed','application/octet-stream',repeat('c',64),100,NULL,NULL,CURRENT_TIMESTAMP),
 ('${id(403)}','${budget}','image','pending','image/png',repeat('d',64),100,5,5,NULL);
 INSERT INTO public.backup_generations(id,owner_user_id,budget_id,scope,kind,format_version,schema_checksum,key_fingerprint)
 VALUES('${id(410)}','${id(4)}','${budget}','budget','logical',1,repeat('a',64),repeat('b',64));
 INSERT INTO public.backup_generations(id,owner_user_id,budget_id,scope,kind,state,format_version,schema_checksum,key_fingerprint,manifest_object_id,manifest_sha256,verified_at,published_at)
 VALUES('${id(411)}','${id(4)}','${budget}','budget','logical','published',1,repeat('a',64),repeat('b',64),'${id(402)}',repeat('c',64),CURRENT_TIMESTAMP,CURRENT_TIMESTAMP);
 INSERT INTO public.object_pins(object_id,kind,generation_id) VALUES('${id(400)}','backup','${id(411)}');
 INSERT INTO public.object_pins(object_id,kind,download_id,created_at,expires_at) VALUES
 ('${id(400)}','download','${id(420)}',CURRENT_TIMESTAMP-interval '1 day',CURRENT_TIMESTAMP+interval '1 day'),
 ('${id(401)}','download','${id(421)}',CURRENT_TIMESTAMP-interval '2 days',CURRENT_TIMESTAMP-interval '1 day');
 INSERT INTO public.jobs(id,actor_id,scope_kind,scope_id,kind,idempotency_key,input_revision,state,finished_at)
 VALUES
 ('${id(430)}','${id(1)}','budget','${budget}','search.reindex','synthetic-queued',0,'queued',NULL),
 ('${id(431)}','${id(1)}','budget','${budget}','backup.generate','synthetic-uncertain',0,'uncertain',NULL),
 ('${id(432)}','${id(1)}','budget','${budget}','search.reindex','synthetic-finished',0,'succeeded',CURRENT_TIMESTAMP),
 ('${id(433)}','${id(1)}','budget','${budget}','search.reindex','synthetic-retry',0,'retry-wait',NULL);
 INSERT INTO public.job_schedules(actor_id,scope_kind,scope_id,job_kind,key,cadence,interval_seconds,timezone,next_run_at,enabled)
 VALUES('${id(1)}','budget','${budget}','backup.generate','synthetic-enabled','interval',3600,'UTC',CURRENT_TIMESTAMP,true),
 ('${id(1)}','budget','${budget}','backup.generate','synthetic-disabled','interval',3600,'UTC',CURRENT_TIMESTAMP,false);`;
const affected = {
  accounts: 4,
  categories: 2,
  flows: 6,
  schedules: 6,
  occurrenceChanges: 3,
  history: 2,
  transactions: 2,
  receipts: 1,
  shoppingLists: 1,
  recipes: 1,
  bankConnections: 1,
  bankTransactions: 1,
};
const resourceCounts = {
  files: 4,
  pinnedImages: 1,
  backupGenerations: 2,
  publishedBackups: 1,
  activeJobs: 2,
  uncertainJobs: 1,
  enabledJobSchedules: 1,
};

describe("current owner budget deletion review", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  async function read(actor = 1, setup = "", rows = true) {
    const output = await database.sql(
      `BEGIN;${fixture}${rows ? financial + resourceSeed : ""}${setup}${claims(actor)} SELECT public.fn_budget_deletion_read(${json(request)});ROLLBACK;`,
    );
    return budgetDeletionImpactSchema.parse(
      JSON.parse(output.split("\n").at(-2) ?? ""),
    );
  }
  async function refuses(
    message: string,
    actor: number | null = 1,
    setup = "",
    target: unknown = request,
  ) {
    const code = message === "EB_INVALID_INPUT" ? "22023" : "42501";
    await database.sql(`BEGIN;${fixture}${financial}${resourceSeed}${setup}${actor === null ? "SET LOCAL ROLE authenticated;" : claims(actor)}
  DO $assert$ BEGIN BEGIN PERFORM public.fn_budget_deletion_read(${json(target)});
  EXCEPTION WHEN OTHERS THEN IF SQLSTATE='${code}' AND SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;
  RAISE EXCEPTION 'Expected exact deletion review refusal';END $assert$;ROLLBACK;`);
  }
  it.each([1, 4])(
    "owner %s receives current financial and independent resource counts",
    async (actor) => {
      expect(await read(actor)).toEqual({
        budgetId: budget,
        permission: "owner",
        version: 1,
        scopeRevision: 0,
        ownerCount: 2,
        affected,
        resources: resourceCounts,
      });
    },
  );
  it("returns explicit zeros for an empty sole-owner budget", async () => {
    const result = await read(
      1,
      `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(4)}';`,
      false,
    );
    expect(result.ownerCount).toBe(1);
    expect(Object.values(result.affected)).toEqual(Array(12).fill(0));
    expect(Object.values(result.resources)).toEqual(Array(7).fill(0));
  });
  it("reports current versions and excludes another budget and personal resources", async () => {
    const result = await read(
      1,
      `
  UPDATE public.budgets SET version=7 WHERE id='${budget}';
  UPDATE public.scope_revisions SET revision=19 WHERE kind='budget' AND id='${budget}';
  INSERT INTO public.budgets(id,name,currency) VALUES('${id(21)}','Synthetic unrelated','JPY');
  INSERT INTO public.scope_revisions(kind,id) VALUES('budget','${id(21)}');
  INSERT INTO public.accounts(budget_id,name,type) VALUES('${id(21)}','Synthetic unrelated','checking');
  INSERT INTO public.file_objects(owner_user_id,kind,mime_type,sha256,byte_size) VALUES('${id(1)}','document','application/pdf',repeat('a',64),100);
  INSERT INTO public.backup_generations(owner_user_id,budget_id,scope,kind,format_version,schema_checksum,key_fingerprint)
  VALUES('${id(1)}','${id(21)}','budget','logical',1,repeat('a',64),repeat('b',64));
  INSERT INTO public.jobs(actor_id,scope_kind,scope_id,kind,idempotency_key,input_revision)
  VALUES('${id(1)}','budget','${id(21)}','search.reindex','synthetic-foreign',0),('${id(1)}','personal','${id(1)}','search.reindex','synthetic-personal',0);`,
    );
    expect(result).toEqual({
      budgetId: budget,
      permission: "owner",
      version: 7,
      scopeRevision: 19,
      ownerCount: 2,
      affected,
      resources: resourceCounts,
    });
  });
  it("counts pinned images once, excludes expired holds, and separates running from uncertain work", async () => {
    const result = await read(
      1,
      `
  DELETE FROM public.object_pins WHERE kind='backup';
  UPDATE public.object_pins SET expires_at=CURRENT_TIMESTAMP WHERE download_id='${id(420)}';
  UPDATE public.jobs SET state='running',attempts=1,fence=1,lease_token='${id(450)}',heartbeat_at=CURRENT_TIMESTAMP,lease_expires_at=CURRENT_TIMESTAMP+interval '1 minute' WHERE id='${id(430)}';`,
    );
    expect(result.resources).toEqual({ ...resourceCounts, pinnedImages: 0 });
  });
  it.each([2, 5, 6])(
    "denies nonowner %s without leaking resource counts",
    async (actor) => {
      await refuses("EB_DENIED", actor);
    },
  );
  it("requires current session, membership and ownership", async () => {
    await refuses("EB_UNAUTHENTICATED", null);
    await refuses("EB_MEMBERSHIP_REQUIRED", 3);
    await refuses(
      "EB_UNAUTHENTICATED",
      1,
      `DELETE FROM auth.sessions WHERE user_id='${id(1)}';`,
    );
    await refuses(
      "EB_MEMBERSHIP_REQUIRED",
      1,
      `DELETE FROM public.instance_members WHERE user_id='${id(1)}';`,
    );
    await refuses(
      "EB_DENIED",
      4,
      `UPDATE public.budget_access SET role='edit' WHERE budget_id='${budget}' AND user_id='${id(4)}';`,
    );
    await refuses("EB_DENIED", 1, "", { budgetId: id(999) });
  });
  it.each(
    [
      null,
      [],
      {},
      { budgetId: 7 },
      { ...request, userId: id(1) },
      { ...request, limit: 1 },
    ].map((target) => ({ target })),
  )("rejects malformed or client authority $target", async ({ target }) => {
    await refuses("EB_INVALID_INPUT", 1, "", target);
  });
  it("leaves financial, file, backup, job and delivery rows unchanged", async () => {
    const tables = [
      "budgets",
      "accounts",
      "categories",
      "flows",
      "schedules",
      "occurrence_changes",
      "transactions",
      "history",
      "receipts",
      "file_objects",
      "object_pins",
      "backup_generations",
      "jobs",
      "job_schedules",
      "scope_revisions",
      "scope_changes",
      "mutation_receipts",
      "change_delivery",
    ];
    const snapshot = `jsonb_build_object(${tables.map((table) => `'${table}',(SELECT jsonb_agg(to_jsonb(entry) ORDER BY to_jsonb(entry)::text) FROM public.${table} entry)`).join(",")})`;
    const output =
      await database.sql(`BEGIN;${fixture}${financial}${resourceSeed}
  SELECT set_config('synthetic.before',(${snapshot})::text,true);${claims()}
  SELECT public.fn_budget_deletion_read(${json(request)});RESET ROLE;
  SELECT to_jsonb(current_setting('synthetic.before')::jsonb=${snapshot});ROLLBACK;`);
    expect(JSON.parse(output.split("\n").at(-2) ?? "")).toBe(true);
  });
  it("exposes only an authenticated stable read with a hardened search path", async () => {
    const result = await database.sql(`SELECT jsonb_build_object(
  'authenticated',has_function_privilege('authenticated','public.fn_budget_deletion_read(jsonb)','EXECUTE'),
  'anon',has_function_privilege('anon','public.fn_budget_deletion_read(jsonb)','EXECUTE'),
  'service',has_function_privilege('service_role','public.fn_budget_deletion_read(jsonb)','EXECUTE'),
  'definer',p.prosecdef,'volatility',p.provolatile,'config',p.proconfig)
  FROM pg_proc p WHERE p.oid='public.fn_budget_deletion_read(jsonb)'::regprocedure;`);
    expect(JSON.parse(result)).toEqual({
      authenticated: true,
      anon: false,
      service: false,
      definer: true,
      volatility: "s",
      config: ["search_path=pg_catalog"],
    });
  });
});

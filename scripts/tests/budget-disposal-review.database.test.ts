import { readFileSync } from "node:fs";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { z } from "zod";
import { budgetDeletionImpactSchema } from "../../packages/core/src/budget-deletion.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, budget, id, json, claims } from "./mutation-fixture.js";
import { financial, resourceSeed } from "./budget-deletion-fixture.js";
const request = { budgetId: budget };
const read = `public.fn_budget_deletion_read(${json(request)})`;
const operational = `
 INSERT INTO public.upload_staging(object_id,actor_id,expires_at) VALUES('${id(403)}','${id(1)}',CURRENT_TIMESTAMP+interval '1 day');
 INSERT INTO public.pending_object_deletions(object_id) VALUES('${id(403)}');
 INSERT INTO public.backup_current(scope,scope_id,generation_id) VALUES('budget','${budget}','${id(411)}');
 UPDATE public.jobs SET state='running',attempts=1,fence=1,lease_token='${id(450)}',heartbeat_at=CURRENT_TIMESTAMP,lease_expires_at=CURRENT_TIMESTAMP+interval '1 minute' WHERE id='${id(430)}';
 INSERT INTO public.job_attempts(job_id,attempt,fence) VALUES('${id(430)}',1,1);
 INSERT INTO public.notifications(id,recipient_id,kind,budget_id,parameters) VALUES('${id(460)}','${id(2)}','system','${budget}','{}');
 INSERT INTO public.scope_revisions(kind,id) VALUES('personal','${id(2)}') ON CONFLICT DO NOTHING;
 INSERT INTO public.jobs(id,actor_id,scope_kind,scope_id,kind,idempotency_key,input_revision)
 VALUES('${id(461)}','${id(2)}','personal','${id(2)}','notification.send','synthetic-linked-notice',0);
 INSERT INTO public.notification_deliveries(id,recipient_id,notification_id,channel,target_key,job_id)
 VALUES('${id(462)}','${id(2)}','${id(460)}','email','synthetic-notification-target','${id(461)}');`;
const pairSchema = z.strictObject({
  before: budgetDeletionImpactSchema,
  after: budgetDeletionImpactSchema,
});
const mutations = [
  [
    "file confirmation",
    `UPDATE public.file_objects SET state='confirmed',confirmed_at=CURRENT_TIMESTAMP WHERE id='${id(403)}';`,
  ],
  [
    "upload expiry",
    `UPDATE public.upload_staging SET expires_at=expires_at+interval '1 day' WHERE object_id='${id(403)}';`,
  ],
  [
    "cleanup intent",
    `UPDATE public.pending_object_deletions SET attempts=1 WHERE object_id='${id(403)}';`,
  ],
  [
    "pin renewal",
    `UPDATE public.object_pins SET expires_at=expires_at+interval '1 minute' WHERE download_id='${id(420)}';`,
  ],
  [
    "generation metadata",
    `UPDATE public.backup_generations SET version=version+1 WHERE id='${id(410)}';`,
  ],
  [
    "current generation",
    `DELETE FROM public.backup_current WHERE scope='budget' AND scope_id='${budget}';`,
  ],
  [
    "job version",
    `UPDATE public.jobs SET version=version+1 WHERE id='${id(430)}';`,
  ],
  [
    "job claim",
    `UPDATE public.jobs SET lease_token='${id(451)}',fence=2 WHERE id='${id(430)}';`,
  ],
  [
    "job attempt",
    `UPDATE public.job_attempts SET provider_receipt_sha256=repeat('e',64) WHERE job_id='${id(430)}';`,
  ],
  [
    "job schedule",
    `UPDATE public.job_schedules SET enabled=false WHERE scope_kind='budget' AND scope_id='${budget}';`,
  ],
  [
    "notification membership",
    `DELETE FROM public.notifications WHERE id='${id(460)}';`,
  ],
  [
    "delivery",
    `UPDATE public.notification_deliveries SET state='uncertain' WHERE id='${id(462)}';`,
  ],
  [
    "linked personal job",
    `UPDATE public.jobs SET version=version+1 WHERE id='${id(461)}';`,
  ],
  [
    "new resource membership",
    `INSERT INTO public.file_objects(id,budget_id,kind,mime_type,sha256,byte_size,width,height) VALUES('${id(405)}','${budget}','image','image/png',repeat('e',64),100,5,5);`,
  ],
] as const;
describe("budget disposal independent-resource review", () => {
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
  async function compare(change: string, setup = "") {
    return pairSchema.parse(
      await value(`BEGIN;${fixture}${financial}${resourceSeed}${operational}${setup}${claims()}
    SELECT set_config('synthetic.before',${read}::text,true);RESET ROLE;${change}${claims()}
    SELECT jsonb_build_object('before',current_setting('synthetic.before')::jsonb,'after',${read});ROLLBACK;`),
    );
  }
  it.each(mutations)(
    "changes the review for %s without a financial revision",
    async (_name, change) => {
      const result = await compare(change);
      expect(result.before.scopeRevision).toBe(0);
      expect(result.after.scopeRevision).toBe(0);
      expect(result.before.version).toBe(result.after.version);
      expect(result.before.resourceToken).not.toBe(result.after.resourceToken);
      expect(result.before.affected).toEqual(result.after.affected);
    },
  );
  it("binds row state beyond descriptive counts", async () => {
    const result = await compare(mutations[3][1]);
    expect(result.before.resources).toEqual(result.after.resources);
    expect(result.before.resourceToken).not.toBe(result.after.resourceToken);
  });
  it("excludes ordinary heartbeat maintenance while preserving claim/state/version checks", async () => {
    const result = await compare(
      `UPDATE public.jobs SET heartbeat_at=heartbeat_at+interval '1 second',lease_expires_at=lease_expires_at+interval '1 second',updated_at=updated_at+interval '1 second' WHERE id='${id(430)}';`,
    );
    expect(result.after).toEqual(result.before);
  });
  it("does not fingerprint personal inbox read/action state or message contents", async () => {
    const result = await compare(
      `UPDATE public.notifications SET read_at=CURRENT_TIMESTAMP,version=version+1,updated_at=CURRENT_TIMESTAMP,parameters='{"message":"Synthetic personal detail"}' WHERE id='${id(460)}';`,
    );
    expect(result.after).toEqual(result.before);
  });
  it("canonicalizes timestamps independently of the caller timezone without changing its setting", async () => {
    const result = await compare("SET LOCAL timezone='America/New_York';");
    expect(result.after).toEqual(result.before);
    expect(
      await value(`BEGIN;${fixture}${resourceSeed}${operational}SET LOCAL timezone='America/New_York';${claims()}
    SELECT ${read};SELECT to_jsonb(current_setting('timezone'));ROLLBACK;`),
    ).toBe("America/New_York");
  });
  it("ignores unrelated personal/other-budget resources while retaining a budget identity in the digest", async () => {
    const result = await compare(`
    INSERT INTO public.file_objects(owner_user_id,kind,mime_type,sha256,byte_size) VALUES('${id(1)}','document','application/pdf',repeat('a',64),100);
    INSERT INTO public.budgets(id,name,currency) VALUES('${id(21)}','Synthetic unrelated','JPY');
    INSERT INTO public.file_objects(budget_id,kind,mime_type,sha256,byte_size,width,height) VALUES('${id(21)}','image','image/png',repeat('a',64),100,5,5);
    INSERT INTO public.jobs(actor_id,scope_kind,scope_id,kind,idempotency_key,input_revision) VALUES('${id(1)}','personal','${id(1)}','search.reindex','synthetic-unrelated',0);`);
    expect(result.after).toEqual(result.before);
    expect(
      await value(`BEGIN;${fixture}
    SELECT to_jsonb(eb_private.fn_budget_disposal_token('${id(21)}')<>eb_private.fn_budget_disposal_token('${id(22)}'));ROLLBACK;`),
    ).toBe(true);
  });
  it("keeps financial revision and independent resource state separate", async () => {
    const result = await compare(
      `UPDATE public.scope_revisions SET revision=1 WHERE kind='budget' AND id='${budget}';`,
    );
    expect(result.after.scopeRevision).toBe(1);
    expect(result.after.resourceToken).toBe(result.before.resourceToken);
  });
  it("has deterministic snapshot output, no resource writes and no direct application grant", async () => {
    const tables = [
      "file_objects",
      "upload_staging",
      "pending_object_deletions",
      "object_pins",
      "backup_generations",
      "backup_current",
      "jobs",
      "job_attempts",
      "job_schedules",
      "notifications",
      "notification_deliveries",
      "scope_revisions",
      "scope_changes",
      "mutation_receipts",
      "change_delivery",
    ];
    const snapshot = `jsonb_build_object(${tables.map((table) => `'${table}',(SELECT jsonb_agg(to_jsonb(row) ORDER BY to_jsonb(row)::text) FROM public.${table} row)`).join(",")})`;
    const result = await value(`BEGIN;${fixture}${resourceSeed}${operational}
    SELECT set_config('synthetic.resources',(${snapshot})::text,true);${claims()}
    SELECT set_config('synthetic.stable',to_jsonb(${read}=${read})::text,true);RESET ROLE;
    SELECT jsonb_build_object('stable',current_setting('synthetic.stable')::jsonb,'unchanged',current_setting('synthetic.resources')::jsonb=${snapshot});ROLLBACK;`);
    expect(result).toEqual({ stable: true, unchanged: true });
    expect(
      await value(`SELECT jsonb_build_object('authenticated',has_function_privilege('authenticated','eb_private.fn_budget_disposal_token(uuid)','EXECUTE'),
    'anon',has_function_privilege('anon','eb_private.fn_budget_disposal_token(uuid)','EXECUTE'),
    'service',has_function_privilege('service_role','eb_private.fn_budget_disposal_token(uuid)','EXECUTE'),
    'definer',p.prosecdef,'volatility',p.provolatile,'config',p.proconfig)
    FROM pg_proc p WHERE p.oid='eb_private.fn_budget_disposal_token(uuid)'::regprocedure;`),
    ).toEqual({
      authenticated: false,
      anon: false,
      service: false,
      definer: true,
      volatility: "s",
      config: ["search_path=pg_catalog", "TimeZone=UTC"],
    });
  });
});

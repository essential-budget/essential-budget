import { readFileSync } from "node:fs";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { budgetDeletionImpactSchema } from "../../packages/core/src/budget-deletion.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, budget, id, json, claims } from "./mutation-fixture.js";
import { financial, resourceSeed } from "./budget-deletion-fixture.js";

const clear = {
  unclassifiedData: false,
  unsupportedFiles: false,
  unsettledDeliveries: false,
  unsupportedWork: false,
};
const read = `public.fn_budget_deletion_read(${json({ budgetId: budget })})`;
const supported = `${resourceSeed}UPDATE public.jobs SET state='failed',finished_at=CURRENT_TIMESTAMP WHERE id='${id(431)}';`;
const notice = `INSERT INTO public.notifications(id,recipient_id,kind,budget_id,parameters) VALUES('${id(460)}','${id(2)}','system','${budget}','{}');
 INSERT INTO public.jobs(id,actor_id,scope_kind,scope_id,kind,idempotency_key,input_revision)
 VALUES('${id(461)}','${id(2)}','personal','${id(2)}','notification.send','synthetic-blocker-notice',0);
 INSERT INTO public.notification_deliveries(id,recipient_id,notification_id,channel,target_key,job_id)
 VALUES('${id(462)}','${id(2)}','${id(460)}','email','synthetic-blocker-target','${id(461)}');`;
describe("current budget disposal blockers", () => {
  let database: DisposableDatabase;
  const sql = (body: string) => database.sql("\\set QUIET on\n" + body);
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await sql(readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"));
    const { manifest, sources } = readMigrations(process.cwd());
    await sql(migrationTransaction(manifest, "hosted", sources));
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  async function review(setup: string) {
    const output = await sql(
      `BEGIN;${fixture}${financial}${setup}${claims()}SELECT ${read};ROLLBACK;`,
    );
    return budgetDeletionImpactSchema.parse(
      JSON.parse(output.split("\n").at(-1) ?? ""),
    );
  }
  it("returns the current budget name and no blockers for supported financial and retained resources", async () => {
    const result = await review(
      supported +
        `UPDATE public.budgets SET name='Synthetic renamed' WHERE id='${budget}';`,
    );
    expect(result.name).toBe("Synthetic renamed");
    expect(result.blockers).toEqual(clear);
  });
  it.each(["document", "encrypted-key", "archive-part"])(
    "blocks unsupported %s files",
    async (kind) => {
      const result = await review(
        `INSERT INTO public.file_objects(budget_id,kind,mime_type,sha256,byte_size) VALUES('${budget}','${kind}','application/octet-stream',repeat('a',64),100);`,
      );
      expect(result.blockers).toEqual({ ...clear, unsupportedFiles: true });
    },
  );
  it("classifies unknown populated budget tables without exposing their contents", async () => {
    const result = await review(
      `CREATE TABLE public.synthetic_disposal_resource(budget_id uuid,secret text);INSERT INTO public.synthetic_disposal_resource VALUES('${budget}','synthetic-private-value');`,
    );
    expect(result.blockers).toEqual({ ...clear, unclassifiedData: true });
    expect(JSON.stringify(result)).not.toContain("synthetic-private-value");
  });
  it("ignores empty unknown tables and unrelated resources", async () => {
    const result = await review(
      `CREATE TABLE public.synthetic_disposal_resource(budget_id uuid);INSERT INTO public.synthetic_disposal_resource VALUES('${id(999)}');`,
    );
    expect(result.blockers).toEqual(clear);
  });
  it.each(["pending", "uncertain"])("blocks %s deliveries", async (state) => {
    const result = await review(
      notice +
        `UPDATE public.notification_deliveries SET state='${state}' WHERE id='${id(462)}';UPDATE public.jobs SET state='succeeded',finished_at=CURRENT_TIMESTAMP WHERE id='${id(461)}';`,
    );
    expect(result.blockers).toEqual({ ...clear, unsettledDeliveries: true });
  });
  it("blocks an active linked personal job even after delivery failure", async () => {
    expect(
      (
        await review(
          notice +
            `UPDATE public.notification_deliveries SET state='failed' WHERE id='${id(462)}';`,
        )
      ).blockers,
    ).toEqual({ ...clear, unsettledDeliveries: true });
  });
  it("allows settled delivery and personal job records", async () => {
    expect(
      (
        await review(
          notice +
            `UPDATE public.notification_deliveries SET state='failed' WHERE id='${id(462)}';UPDATE public.jobs SET state='failed',finished_at=CURRENT_TIMESTAMP WHERE id='${id(461)}';`,
        )
      ).blockers,
    ).toEqual(clear);
  });
  it.each(["uncertain", "queued"])(
    "blocks unsupported %s budget jobs",
    async (state) => {
      expect(
        (
          await review(
            `INSERT INTO public.jobs(actor_id,scope_kind,scope_id,kind,idempotency_key,input_revision,state) VALUES('${id(1)}','budget','${budget}','notification.send','synthetic-unsupported',0,'${state}');`,
          )
        ).blockers,
      ).toEqual({ ...clear, unsupportedWork: true });
    },
  );
  it("permits hosted backup generation but refuses it without the hosted reconciliation capability", async () => {
    const active =
      supported +
      `UPDATE public.jobs SET state='queued',finished_at=NULL WHERE id='${id(431)}';`;
    expect((await review(active)).blockers).toEqual(clear);
    expect(
      (
        await review(
          active +
            "ALTER FUNCTION eb_private.fn_registered_job_preflight(uuid) RENAME TO synthetic_preflight_unavailable;",
        )
      ).blockers,
    ).toEqual({ ...clear, unsupportedWork: true });
  });
  it.each(["anon", "authenticated", "service_role"])(
    "denies %s direct blocker-helper execution",
    async (role) => {
      expect(
        (
          await sql(
            `SELECT has_function_privilege('${role}','eb_private.fn_budget_disposal_blockers(uuid)','EXECUTE');`,
          )
        ).trim(),
      ).toBe("f");
    },
  );
});

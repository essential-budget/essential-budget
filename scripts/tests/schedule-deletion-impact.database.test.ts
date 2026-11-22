import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { scheduleDeletionImpactSchema } from "../../packages/core/src/schedule-deletion.js";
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
import { references } from "./flow-deletion-fixture.js";
const request = { budgetId: budget, flowId: id(50), scheduleId: id(60) };
const empty = {
  occurrenceChanges: 0,
  resolvedOccurrences: 0,
  deletedOccurrences: 0,
  history: 0,
  transactions: 0,
  linkedReceipts: 0,
  receiptPostings: 0,
};
const affected = {
  ...empty,
  occurrenceChanges: 1,
  transactions: 1,
  linkedReceipts: 1,
  receiptPostings: 1,
};
describe("current schedule deletion impact", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    const candidate = await DisposableDatabase.create();
    try {
      await candidate.sql(
        readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
      );
      const { manifest, sources } = readMigrations(process.cwd());
      await candidate.sql(migrationTransaction(manifest, "hosted", sources));
      database = candidate;
    } catch (error) {
      await candidate.dispose();
      throw error;
    }
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  const rows =
    fixture + seed + schedules + dependencies + relations + references;
  async function read(actor = 1, setup = "", target: unknown = request) {
    const output = await database.sql(
      `BEGIN;${rows}${setup}${claims(actor)}SELECT public.fn_schedule_deletion_read(${json(target)});ROLLBACK;`,
    );
    return scheduleDeletionImpactSchema.parse(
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
    await database.sql(`BEGIN;${rows}${setup}${actor === null ? "SET LOCAL ROLE authenticated;" : claims(actor)}
      DO $assert$ BEGIN BEGIN PERFORM public.fn_schedule_deletion_read(${json(target)});
      EXCEPTION WHEN OTHERS THEN IF SQLSTATE='${code}' AND SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;
      RAISE EXCEPTION 'Expected schedule impact rejection';END $assert$;ROLLBACK;`);
  }
  it.each([1, 2, 4])(
    "writer %s receives only the target schedule's current dependencies",
    async (actor) => {
      const result = await read(actor);
      expect(result).toMatchObject({
        budgetId: budget,
        permission: actor === 2 ? "edit" : "owner",
        scopeRevision: 0,
        flow: { id: id(50), version: 1 },
        scheduleId: id(60),
        affected,
      });
      expect(result.flow.schedules.map((schedule) => schedule.id)).toEqual(
        [60, 66, 67, 68].map(id),
      );
    },
  );
  it.each([
    { number: 66, state: "resolvedOccurrences" },
    { number: 67, state: "deletedOccurrences" },
  ])(
    "counts $state history only for selected schedule $number",
    async ({ number, state }) => {
      expect(
        (await read(1, "", { ...request, scheduleId: id(number) })).affected,
      ).toEqual({ ...empty, [state]: 1, history: 1 });
    },
  );
  it("does not double-count history reached by both its live link and marker", async () => {
    expect(
      (await read(1, "", { ...request, scheduleId: id(66) })).affected.history,
    ).toBe(1);
  });
  it("includes marker history after both live links are detached", async () => {
    expect(
      (
        await read(
          1,
          `UPDATE public.history SET flow_id=NULL,live_schedule_id=NULL WHERE id='${id(280)}';`,
          { ...request, scheduleId: id(66) },
        )
      ).affected,
    ).toEqual({ ...empty, resolvedOccurrences: 1, history: 1 });
  });
  it("includes history connected only through the target occurrence change", async () => {
    const setup = `INSERT INTO public.history(id,budget_id,flow_id,schedule_id,live_schedule_id,position,status,due_date,pay_on_date,name,amount,account_snapshot,category_snapshot,schedule_snapshot,change_id)
      SELECT '${id(282)}','${budget}',NULL,'${id(68)}',NULL,1,'resolved','2026-10-04','2026-10-04','Synthetic change-only history',-4,
      account_snapshot,category_snapshot,'{"id":"${id(68)}","flowId":"${id(50)}","amount":14,"timing":{"kind":"one-time","oneTimeDate":"2026-10-04","startingPosition":1,"endDate":null}}','${id(71)}'
      FROM public.history WHERE id='${id(90)}';SET CONSTRAINTS ALL IMMEDIATE;`;
    expect(
      (await read(1, setup, { ...request, scheduleId: id(68) })).affected,
    ).toEqual({ ...empty, occurrenceChanges: 1, history: 1 });
    expect((await read(1, setup)).affected).toEqual(affected);
  });
  it("counts fully detached history by its stable schedule identity", async () => {
    const setup = `DELETE FROM public.schedule_positions WHERE schedule_id='${id(66)}';
      UPDATE public.history SET flow_id=NULL,live_schedule_id=NULL,change_id=NULL WHERE id='${id(280)}';`;
    expect(
      (await read(1, setup, { ...request, scheduleId: id(66) })).affected,
    ).toEqual({ ...empty, history: 1 });
  });
  it("counts fully detached payments and receipts by their stable schedule identity", async () => {
    const setup = `UPDATE public.transactions SET flow_id=NULL,live_schedule_id=NULL WHERE id='${id(80)}';
      UPDATE public.receipts SET live_schedule_id=NULL WHERE id='${id(230)}';
      UPDATE public.receipt_postings SET flow_id=NULL,live_schedule_id=NULL WHERE id='${id(231)}';
      SET CONSTRAINTS ALL IMMEDIATE;`;
    expect((await read(1, setup)).affected).toEqual(affected);
  });
  it("reports an unused schedule without counting its neighboring schedules or flow mappings", async () => {
    const result = await read(
      1,
      `INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES ('${id(76)}','${budget}','${id(50)}',0,'one-time','2026-11-08');`,
      { ...request, scheduleId: id(76) },
    );
    expect(result.affected).toEqual(empty);
    expect(result.flow.schedules).toHaveLength(5);
  });
  it("returns current flow and schedule versions and scope revision", async () => {
    const result = await read(
      1,
      `UPDATE public.flows SET version=3 WHERE id='${id(50)}';UPDATE public.schedules SET version=4 WHERE id='${id(60)}';UPDATE public.scope_revisions SET revision=7 WHERE kind='budget' AND id='${budget}';`,
    );
    expect(result.flow.version).toBe(3);
    expect(
      result.flow.schedules.find((row) => row.id === id(60))?.version,
    ).toBe(4);
    expect(result.scopeRevision).toBe(7);
  });
  it.each(
    [
      { ...request, scheduleId: id(61) },
      { ...request, flowId: id(51) },
      { ...request, flowId: id(999) },
      { ...request, scheduleId: id(999) },
      { ...request, budgetId: id(999) },
    ].map((target) => ({ target })),
  )("refuses missing or mismatched targets $target", async ({ target }) => {
    await refuses("EB_DENIED", 1, "", target);
  });
  it("does not leak a schedule from another budget even when the reader owns both", async () => {
    const setup = `INSERT INTO public.budgets(id,name,currency) VALUES('${id(21)}','Synthetic foreign','JPY');INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${id(21)}','${id(1)}','owner');INSERT INTO public.accounts(id,budget_id,name,type) VALUES('${id(34)}','${id(21)}','Synthetic foreign','checking');INSERT INTO public.categories(id,budget_id,name,type) VALUES('${id(42)}','${id(21)}','Synthetic foreign','expense');INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES('${id(57)}','${id(21)}','${id(34)}','${id(42)}','Synthetic foreign');INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES('${id(79)}','${id(21)}','${id(57)}',10,'one-time','2026-10-01');`;
    await refuses("EB_DENIED", 1, setup, { ...request, scheduleId: id(79) });
    await refuses("EB_DENIED", 1, setup, {
      ...request,
      flowId: id(57),
      scheduleId: id(79),
    });
  });
  it("preserves viewer, unrelated administrator, membership and session boundaries", async () => {
    await refuses("EB_DENIED", 6);
    await refuses("EB_DENIED", 5);
    await refuses("EB_MEMBERSHIP_REQUIRED", 3);
    await refuses("EB_UNAUTHENTICATED", null);
    await refuses(
      "EB_DENIED",
      2,
      `DELETE FROM public.budget_access WHERE user_id='${id(2)}';`,
    );
    await refuses(
      "EB_MEMBERSHIP_REQUIRED",
      2,
      `DELETE FROM public.instance_members WHERE user_id='${id(2)}';`,
    );
    await refuses(
      "EB_UNAUTHENTICATED",
      2,
      `DELETE FROM auth.sessions WHERE user_id='${id(2)}';`,
    );
  });
  it.each(
    [
      null,
      [],
      {},
      { ...request, flowId: "invalid" },
      { ...request, scheduleId: "invalid" },
      { ...request, budgetId: 7 },
      { ...request, userId: id(1) },
      { ...request, limit: 0 },
    ].map((target) => ({ target })),
  )(
    "refuses malformed or client identity input $target",
    async ({ target }) => {
      await refuses("EB_INVALID_INPUT", 1, "", target);
    },
  );
  it("leaves financial, reference, revision and delivery rows unchanged", async () => {
    const tables = [
      "accounts",
      "flows",
      "schedules",
      "schedule_positions",
      "occurrence_changes",
      "history",
      "transactions",
      "receipts",
      "receipt_postings",
      "product_mappings",
      "receipt_sync_rules",
      "source_identities",
      "bank_transactions",
      "import_batches",
      "scope_revisions",
      "scope_changes",
      "mutation_receipts",
      "change_delivery",
    ];
    const snapshot = `jsonb_build_object(${tables.map((table) => `'${table}',(SELECT jsonb_agg(to_jsonb(entry) ORDER BY to_jsonb(entry)::text) FROM public.${table} entry)`).join(",")})`;
    const output = await database.sql(
      `BEGIN;${rows}SELECT set_config('synthetic.before',(${snapshot})::text,true);${claims()}SELECT public.fn_schedule_deletion_read(${json(request)});RESET ROLE;SELECT to_jsonb(current_setting('synthetic.before')::jsonb=${snapshot});ROLLBACK;`,
    );
    expect(JSON.parse(output.split("\n").at(-2) ?? "")).toBe(true);
  });
  it("exposes only a stable authenticated read with a hardened search path", async () => {
    const output = await database.sql(
      `SELECT jsonb_build_object('authenticated',has_function_privilege('authenticated','public.fn_schedule_deletion_read(jsonb)','EXECUTE'),'anon',has_function_privilege('anon','public.fn_schedule_deletion_read(jsonb)','EXECUTE'),'service',has_function_privilege('service_role','public.fn_schedule_deletion_read(jsonb)','EXECUTE'),'definer',p.prosecdef,'volatility',p.provolatile,'config',p.proconfig) FROM pg_proc p WHERE p.oid='public.fn_schedule_deletion_read(jsonb)'::regprocedure;`,
    );
    expect(JSON.parse(output)).toEqual({
      authenticated: true,
      anon: false,
      service: false,
      definer: true,
      volatility: "s",
      config: ["search_path=pg_catalog"],
    });
  });
});

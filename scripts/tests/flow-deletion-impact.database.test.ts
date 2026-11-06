import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { flowDeletionImpactSchema } from "../../packages/core/src/flow-deletion.js";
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
const request = { budgetId: budget, flowId: id(50) };
const references = `
INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES
 ('${id(66)}','${budget}','${id(50)}',12,'one-time','2026-10-02'),
 ('${id(67)}','${budget}','${id(50)}',13,'one-time','2026-10-03'),
 ('${id(68)}','${budget}','${id(50)}',14,'one-time','2026-10-04');
INSERT INTO public.occurrence_changes(id,budget_id,flow_id,schedule_id,position,patch) VALUES
 ('${id(70)}','${budget}','${id(50)}','${id(60)}',1,'{"name":"Synthetic override","description":null,"amount":12,"sortOrder":"2","status":"pending","payOnDate":"2026-10-02","paidDate":null}'),
 ('${id(71)}','${budget}','${id(50)}','${id(68)}',1,'{"amount":4,"accountId":"${id(30)}","categoryId":"${id(40)}","transferToAccountId":null}');
INSERT INTO public.history(id,budget_id,flow_id,schedule_id,live_schedule_id,position,status,due_date,pay_on_date,name,amount,account_snapshot,category_snapshot,schedule_snapshot)
 SELECT '${id(280)}','${budget}','${id(50)}','${id(66)}','${id(66)}',1,'resolved','2026-10-02','2026-10-02','Synthetic resolved event',-12,
 account_snapshot,category_snapshot,'{"id":"${id(66)}","flowId":"${id(50)}","amount":12,"timing":{"kind":"one-time","oneTimeDate":"2026-10-02","startingPosition":1,"endDate":null}}'
 FROM public.history WHERE id='${id(90)}';
INSERT INTO public.history(id,budget_id,flow_id,schedule_id,live_schedule_id,position,status,due_date,pay_on_date,name,amount,account_snapshot,category_snapshot,schedule_snapshot)
 SELECT '${id(281)}','${budget}','${id(50)}','${id(67)}','${id(67)}',1,'deleted','2026-10-03','2026-10-03','Synthetic deleted event',-13,
 account_snapshot,category_snapshot,'{"id":"${id(67)}","flowId":"${id(50)}","amount":13,"timing":{"kind":"one-time","oneTimeDate":"2026-10-03","startingPosition":1,"endDate":null}}'
 FROM public.history WHERE id='${id(90)}';
INSERT INTO public.schedule_positions(budget_id,schedule_id,position,state,history_id) VALUES
 ('${budget}','${id(66)}',1,'resolved','${id(280)}'),('${budget}','${id(67)}',1,'deleted','${id(281)}');
SET CONSTRAINTS ALL IMMEDIATE;`;
const affected = {
  schedules: 4,
  occurrenceChanges: 2,
  resolvedOccurrences: 1,
  deletedOccurrences: 1,
  history: 2,
  transactions: 1,
  linkedReceipts: 1,
  receiptPostings: 1,
  mappedProducts: 1,
  receiptSyncRules: 1,
};
const changedAttributes = {
  name: 1,
  description: 1,
  accountId: 1,
  categoryId: 1,
  transferToAccountId: 1,
  amount: 2,
  sortOrder: 1,
  status: 1,
  payOnDate: 1,
  paidDate: 1,
};
describe("current flow deletion impact", () => {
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
  async function read(
    actor = 1,
    setup = "",
    target: unknown = request,
    rows = true,
  ) {
    const output = await database.sql(
      `BEGIN;${fixture}${rows ? seed + schedules + dependencies + relations + references : ""}${setup}${claims(actor)} SELECT public.fn_flow_deletion_read(${json(target)});ROLLBACK;`,
    );
    return flowDeletionImpactSchema.parse(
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
    await database.sql(`BEGIN;${fixture}${seed}${schedules}${dependencies}${relations}${references}${setup}${actor === null ? "SET LOCAL ROLE authenticated;" : claims(actor)}
   DO $assert$ BEGIN BEGIN PERFORM public.fn_flow_deletion_read(${json(target)});
   EXCEPTION WHEN OTHERS THEN IF SQLSTATE='${code}' AND SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;
   RAISE EXCEPTION 'Expected flow impact rejection';END $assert$;ROLLBACK;`);
  }

  it.each([1, 2, 4])(
    "writer %s receives complete current dependencies and replacement summaries",
    async (actor) => {
      const result = await read(actor);
      expect(result).toMatchObject({
        budgetId: budget,
        permission: actor === 2 ? "edit" : "owner",
        scopeRevision: 0,
        flow: { id: id(50), version: 1 },
        affected,
        changedAttributes,
      });
      expect(
        result.flow.schedules.map((schedule) => [
          schedule.id,
          schedule.resolvedPositions,
          schedule.deletedPositions,
        ]),
      ).toEqual([
        [id(60), [], []],
        [id(66), [1], []],
        [id(67), [], [1]],
        [id(68), [], []],
      ]);
      expect(result.replacements.map((flow) => flow.id)).toEqual(
        [51, 52, 53, 54, 55].map(id),
      );
      expect(result.replacements[0]).toEqual({
        id: id(51),
        budgetId: budget,
        name: "Synthetic destination",
        categoryId: id(41),
        version: 1,
      });
    },
  );
  it("returns explicit zero dependencies for an unused flow without counting its neighbors", async () => {
    const result = await read(
      1,
      `INSERT INTO public.flows(id,budget_id,account_id,category_id,name)
      VALUES('${id(56)}','${budget}','${id(30)}','${id(40)}','Synthetic unused');`,
      { ...request, flowId: id(56) },
    );
    expect(Object.values(result.affected)).toEqual(Array(10).fill(0));
    expect(Object.values(result.changedAttributes)).toEqual(Array(10).fill(0));
    expect(result.flow.schedules).toEqual([]);
    expect(result.replacements).toHaveLength(6);
  });
  it("returns no replacement when the target is the only flow", async () => {
    const result = await read(
      1,
      `INSERT INTO public.accounts(id,budget_id,name,type) VALUES('${id(30)}','${budget}','Synthetic account','checking');
      INSERT INTO public.categories(id,budget_id,name,type) VALUES('${id(40)}','${budget}','Synthetic category','expense');
      INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES('${id(50)}','${budget}','${id(30)}','${id(40)}','Synthetic sole flow');`,
      request,
      false,
    );
    expect(result.replacements).toEqual([]);
    expect(Object.values(result.affected)).toEqual(Array(10).fill(0));
  });
  it("returns current versions, scope revision and ordered replacements without leaking another budget", async () => {
    const result = await read(
      1,
      `UPDATE public.flows SET version=3 WHERE id='${id(50)}';
      UPDATE public.flows SET version=4,sort_order=-1 WHERE id='${id(55)}';
      UPDATE public.scope_revisions SET revision=7 WHERE kind='budget' AND id='${budget}';
      INSERT INTO public.budgets(id,name,currency) VALUES('${id(21)}','Synthetic foreign','JPY');
      INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${id(21)}','${id(1)}','owner');
      INSERT INTO public.accounts(id,budget_id,name,type) VALUES('${id(34)}','${id(21)}','Synthetic foreign','checking');
      INSERT INTO public.categories(id,budget_id,name,type) VALUES('${id(42)}','${id(21)}','Synthetic foreign','expense');
      INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES('${id(57)}','${id(21)}','${id(34)}','${id(42)}','Synthetic foreign');`,
    );
    expect(result.flow.version).toBe(3);
    expect(result.scopeRevision).toBe(7);
    expect(result.replacements.map((flow) => [flow.id, flow.version])).toEqual([
      [id(55), 4],
      ...[51, 52, 53, 54].map((n) => [id(n), 1]),
    ]);
    expect(result.affected).toEqual(affected);
    await refuses("EB_DENIED", 1, "", { ...request, flowId: id(999) });
  });
  it("does not double-count historical or payment rows linked through both flow and schedule", async () => {
    const result = await read();
    expect(result.affected.history).toBe(2);
    expect(result.affected.transactions).toBe(1);
    expect(result.affected.receiptPostings).toBe(1);
    expect(
      await read(
        1,
        `UPDATE public.history SET flow_id=NULL WHERE id='${id(280)}';`,
      ),
    ).toMatchObject({ affected });
  });
  it("includes retained marker history after both live links detach", async () => {
    const result = await read(
      1,
      `UPDATE public.history SET flow_id=NULL,live_schedule_id=NULL WHERE id='${id(280)}';`,
    );
    expect(result.affected.history).toBe(2);
    expect(result.affected.resolvedOccurrences).toBe(1);
    expect(result.affected.deletedOccurrences).toBe(1);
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
    await refuses("EB_DENIED", 1, "", { ...request, budgetId: id(999) });
  });
  it.each(
    [
      null,
      [],
      {},
      { ...request, flowId: "invalid" },
      { ...request, budgetId: 7 },
      { ...request, userId: id(1) },
      { ...request, limit: 0 },
    ].map((target) => ({ target })),
  )(
    "rejects malformed or client-identity input $target",
    async ({ target }) => {
      await refuses("EB_INVALID_INPUT", 1, "", target);
    },
  );
  it("leaves every financial, reference, revision and delivery row unchanged", async () => {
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
      "scope_revisions",
      "scope_changes",
      "mutation_receipts",
      "change_delivery",
    ];
    const snapshot = `jsonb_build_object(${tables.map((table) => `'${table}',(SELECT jsonb_agg(to_jsonb(entry) ORDER BY to_jsonb(entry)::text) FROM public.${table} entry)`).join(",")})`;
    const output =
      await database.sql(`BEGIN;${fixture}${seed}${schedules}${dependencies}${relations}${references}
      SELECT set_config('synthetic.before',(${snapshot})::text,true);${claims()}
      SELECT public.fn_flow_deletion_read(${json(request)});RESET ROLE;
      SELECT to_jsonb(current_setting('synthetic.before')::jsonb = ${snapshot});ROLLBACK;`);
    expect(JSON.parse(output.split("\n").at(-2) ?? "")).toBe(true);
  });
  it("exposes only an authenticated stable read with a hardened search path", async () => {
    const output = await database.sql(`SELECT jsonb_build_object(
      'authenticated',has_function_privilege('authenticated','public.fn_flow_deletion_read(jsonb)','EXECUTE'),
      'anon',has_function_privilege('anon','public.fn_flow_deletion_read(jsonb)','EXECUTE'),
      'service',has_function_privilege('service_role','public.fn_flow_deletion_read(jsonb)','EXECUTE'),
      'definer',p.prosecdef,'volatility',p.provolatile,'config',p.proconfig)
      FROM pg_proc p WHERE p.oid='public.fn_flow_deletion_read(jsonb)'::regprocedure;`);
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

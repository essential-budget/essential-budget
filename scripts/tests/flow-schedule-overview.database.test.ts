import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { flowScheduleOverviewSchema } from "../../packages/core/src/flow-schedule-overview.js";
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

const request = { budgetId: budget, flowId: id(50) };
const rows = fixture + seed + schedules + dependencies + relations + references;
describe("current reader schedule overview", () => {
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
  async function read(actor = 1, setup = "", target: unknown = request) {
    const output = await database.sql(
      `BEGIN;${rows}${setup}${claims(actor)}SELECT public.fn_flow_schedule_overview_read(${json(target)});ROLLBACK;`,
    );
    return flowScheduleOverviewSchema.parse(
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
      DO $assert$ BEGIN BEGIN PERFORM public.fn_flow_schedule_overview_read(${json(target)});
      EXCEPTION WHEN OTHERS THEN IF SQLSTATE='${code}' AND SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;
      RAISE EXCEPTION 'Expected overview rejection';END $assert$;ROLLBACK;`);
  }
  it.each([1, 2, 4, 6])(
    "reader %s receives real customization counts and existing closed markers",
    async (actor) => {
      const result = await read(actor);
      expect(result).toMatchObject({
        budgetId: budget,
        permission: actor === 6 ? "view" : actor === 2 ? "edit" : "owner",
        scopeRevision: 0,
        flow: { id: id(50), version: 1 },
        customizationCounts: [
          { scheduleId: id(60), count: 1 },
          { scheduleId: id(66), count: 0 },
          { scheduleId: id(67), count: 0 },
          { scheduleId: id(68), count: 1 },
        ],
      });
      expect(
        result.flow.schedules.map((row) => ({
          id: row.id,
          resolved: row.resolvedPositions,
          deleted: row.deletedPositions,
        })),
      ).toEqual([
        { id: id(60), resolved: [], deleted: [] },
        { id: id(66), resolved: [1], deleted: [] },
        { id: id(67), resolved: [], deleted: [1] },
        { id: id(68), resolved: [], deleted: [] },
      ]);
    },
  );
  it("counts customizations once per stable position and includes an unused schedule", async () => {
    const result = await read(
      6,
      `INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,start_date,interval_every,month_days)
      VALUES ('${id(76)}','${budget}','${id(50)}',0,'monthly','2026-01-01',1,'{1}'),('${id(77)}','${budget}','${id(50)}',0,'monthly','2026-01-01',1,'{1}');
      INSERT INTO public.occurrence_changes(id,budget_id,flow_id,schedule_id,position,patch) VALUES
      ('${id(376)}','${budget}','${id(50)}','${id(76)}',1,'{"name":"Synthetic edited","amount":4}'),
      ('${id(377)}','${budget}','${id(50)}','${id(76)}',3,'{"amount":5}');`,
    );
    expect(result.customizationCounts.slice(-2)).toEqual([
      { scheduleId: id(76), count: 2 },
      { scheduleId: id(77), count: 0 },
    ]);
  });
  it("returns an exact empty overview for a flow without schedules", async () => {
    const result = await read(
      6,
      `INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES ('${id(56)}','${budget}','${id(30)}','${id(40)}','Synthetic empty');`,
      { ...request, flowId: id(56) },
    );
    expect(result.flow.schedules).toEqual([]);
    expect(result.customizationCounts).toEqual([]);
  });
  it("reads current root/child versions and scope without manufacturing missing counts", async () => {
    const result = await read(
      6,
      `UPDATE public.flows SET version=3 WHERE id='${id(50)}';UPDATE public.schedules SET version=4 WHERE id='${id(60)}';UPDATE public.scope_revisions SET revision=7 WHERE kind='budget' AND id='${budget}';DELETE FROM public.occurrence_changes WHERE id='${id(70)}';`,
    );
    expect(result.scopeRevision).toBe(7);
    expect(result.flow.version).toBe(3);
    expect(result.flow.schedules[0]?.version).toBe(4);
    expect(result.customizationCounts[0]).toEqual({
      scheduleId: id(60),
      count: 0,
    });
  });
  it.each(
    [
      { ...request, flowId: id(999) },
      { ...request, budgetId: id(999) },
    ].map((target) => ({ target })),
  )(
    "refuses missing targets $target without distinguishing their existence",
    async ({ target }) => {
      await refuses("EB_DENIED", 1, "", target);
    },
  );
  it("does not mix data across budgets even for a reader who owns both", async () => {
    const setup = `INSERT INTO public.budgets(id,name,currency) VALUES('${id(21)}','Synthetic foreign','JPY');INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${id(21)}','${id(1)}','owner');INSERT INTO public.accounts(id,budget_id,name,type) VALUES('${id(34)}','${id(21)}','Synthetic foreign','checking');INSERT INTO public.categories(id,budget_id,name,type) VALUES('${id(42)}','${id(21)}','Synthetic foreign','expense');INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES('${id(57)}','${id(21)}','${id(34)}','${id(42)}','Synthetic foreign');`;
    await refuses("EB_DENIED", 1, setup, { ...request, flowId: id(57) });
    await refuses("EB_DENIED", 1, setup, { ...request, budgetId: id(21) });
  });
  it("keeps unrelated administration, membership, session and revoked access boundaries", async () => {
    await refuses("EB_DENIED", 5);
    await refuses("EB_MEMBERSHIP_REQUIRED", 3);
    await refuses("EB_UNAUTHENTICATED", null);
    await refuses(
      "EB_DENIED",
      6,
      `DELETE FROM public.budget_access WHERE user_id='${id(6)}';`,
    );
    await refuses(
      "EB_MEMBERSHIP_REQUIRED",
      6,
      `DELETE FROM public.instance_members WHERE user_id='${id(6)}';`,
    );
    await refuses(
      "EB_UNAUTHENTICATED",
      6,
      `DELETE FROM auth.sessions WHERE user_id='${id(6)}';`,
    );
  });
  it("does not grant a viewer timing or deletion review authority", async () => {
    await database.sql(`BEGIN;${rows}${claims(6)}
      DO $assert$ BEGIN
        BEGIN PERFORM public.fn_schedule_deletion_read(${json({ ...request, scheduleId: id(60) })});RAISE EXCEPTION 'Expected deletion review denial';EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM<>'EB_DENIED' THEN RAISE;END IF;END;
        BEGIN PERFORM public.fn_schedule_timing_read(${json({ ...request, scheduleId: id(60), timing: { kind: "one-time", oneTimeDate: "2026-11-08", startingPosition: 1, endDate: null } })});RAISE EXCEPTION 'Expected timing review denial';EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM<>'EB_DENIED' THEN RAISE;END IF;END;
      END $assert$;ROLLBACK;`);
  });
  it.each(
    [
      null,
      [],
      {},
      { budgetId: budget },
      { flowId: id(50) },
      { ...request, flowId: "invalid" },
      { ...request, budgetId: 7 },
      { ...request, userId: id(1) },
      { ...request, limit: 0 },
      { ...request, expectedVersion: 1 },
    ].map((target) => ({ target })),
  )(
    "refuses malformed or client authority input $target",
    async ({ target }) => {
      await refuses("EB_INVALID_INPUT", 1, "", target);
    },
  );
  it("leaves all financial, reference, revision and delivery rows unchanged", async () => {
    const tables = [
      "accounts",
      "categories",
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
      `BEGIN;${rows}SELECT set_config('synthetic.before',(${snapshot})::text,true);${claims(6)}SELECT public.fn_flow_schedule_overview_read(${json(request)});RESET ROLE;SELECT to_jsonb(current_setting('synthetic.before')::jsonb=${snapshot});ROLLBACK;`,
    );
    expect(JSON.parse(output.split("\n").at(-2) ?? "")).toBe(true);
  });
  it("exposes only a stable authenticated read with a hardened search path", async () => {
    const output = await database.sql(
      `SELECT jsonb_build_object('authenticated',has_function_privilege('authenticated','public.fn_flow_schedule_overview_read(jsonb)','EXECUTE'),'anon',has_function_privilege('anon','public.fn_flow_schedule_overview_read(jsonb)','EXECUTE'),'service',has_function_privilege('service_role','public.fn_flow_schedule_overview_read(jsonb)','EXECUTE'),'definer',p.prosecdef,'volatility',p.provolatile,'config',p.proconfig) FROM pg_proc p WHERE p.oid='public.fn_flow_schedule_overview_read(jsonb)'::regprocedure;`,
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

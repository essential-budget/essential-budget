import { readFileSync } from "node:fs";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import {
  accountListResultSchema,
  categoryListResultSchema,
  flowListResultSchema,
} from "../../packages/core/src/budget-contents.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, id, json, fixture, claims } from "./mutation-fixture.js";
const cases = [
  { name: "accounts", schema: accountListResultSchema, ids: [id(31), id(30)] },
  {
    name: "categories",
    schema: categoryListResultSchema,
    ids: [id(41), id(40)],
  },
  { name: "flows", schema: flowListResultSchema, ids: [id(51), id(50)] },
] as const;
const seed = `INSERT INTO public.accounts(id,budget_id,name,type,balance,sort_order) VALUES ('${id(30)}','${budget}','Synthetic checking','checking',-123,10),('${id(31)}','${budget}','Synthetic savings','savings',456,2);
INSERT INTO public.categories(id,budget_id,name,type,sort_order) VALUES ('${id(40)}','${budget}','Synthetic expense','expense',10),('${id(41)}','${budget}','Synthetic income','income',2);
INSERT INTO public.flows(id,budget_id,account_id,category_id,name,sort_order) VALUES ('${id(50)}','${budget}','${id(30)}','${id(40)}','Synthetic expense flow',10),('${id(51)}','${budget}','${id(31)}','${id(41)}','Synthetic income flow',2);
INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date,created_at) VALUES ('${id(60)}','${budget}','${id(50)}',123,'one-time','2024-02-29','2024-02-29T23:59:59.123Z');`;
describe("authorized financial collection snapshots", () => {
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
    name: string,
    actor = 1,
    setup = "",
    request: unknown = { budgetId: budget },
    rows = seed,
    afterClaims = "",
  ) {
    const output = await database.sql(
      `BEGIN;${fixture}${rows}${setup}${claims(actor)}${afterClaims}SELECT public.fn_${name}_read(${json(request)});ROLLBACK;`,
    );
    return JSON.parse(output.split("\n").at(-2) ?? "") as unknown;
  }
  async function refuses(
    name: string,
    message: string,
    actor: number | null = 1,
    setup = "",
    request: unknown = { budgetId: budget },
  ) {
    const code = message === "EB_INVALID_INPUT" ? "22023" : "42501";
    await database.sql(`BEGIN;${fixture}${seed}${setup}${actor === null ? "SET LOCAL ROLE authenticated;" : claims(actor)}
      DO $assert$ BEGIN
        BEGIN PERFORM public.fn_${name}_read(${json(request)});
        EXCEPTION WHEN OTHERS THEN
          IF SQLSTATE='${code}' AND SQLERRM='${message}' THEN RETURN;END IF;RAISE;
        END;
        RAISE EXCEPTION 'Expected financial read rejection';
      END $assert$;ROLLBACK;`);
  }
  for (const { name, schema, ids } of cases) {
    it.each([
      [1, "owner"],
      [2, "edit"],
      [6, "view"],
    ] as const)(
      `${name} returns actor %i's current %s permission and exact numeric ordering`,
      async (actor, permission) => {
        const result = schema.parse(await read(name, actor));
        expect(result).toMatchObject({
          budgetId: budget,
          permission,
          scopeRevision: 0,
        });
        expect(result.items.map((item) => item.id)).toEqual(ids);
        expect(result.items.every((item) => item.budgetId === budget)).toBe(
          true,
        );
      },
    );
    it(`${name} returns an explicit empty collection`, async () => {
      expect(
        schema.parse(await read(name, 1, "", { budgetId: budget }, "")),
      ).toEqual({
        budgetId: budget,
        permission: "owner",
        scopeRevision: 0,
        items: [],
      });
    });
    it.each(
      [
        null,
        {},
        [],
        { budgetId: "bad" },
        { budgetId: budget, userId: id(1) },
        { budgetId: budget, limit: 1 },
      ].map((request) => ({ request })),
    )(
      `${name} rejects malformed or identity-bearing requests $request`,
      async ({ request }) => {
        await refuses(name, "EB_INVALID_INPUT", 1, "", request);
      },
    );
    it(`${name} rejects anonymous, nonmember, unrelated administrator, missing and revoked targets`, async () => {
      await refuses(name, "EB_UNAUTHENTICATED", null);
      await refuses(name, "EB_MEMBERSHIP_REQUIRED", 3);
      await refuses(name, "EB_DENIED", 5);
      await refuses(name, "EB_DENIED", 1, "", { budgetId: id(999) });
      await refuses(
        name,
        "EB_DENIED",
        2,
        `DELETE FROM public.budget_access WHERE user_id='${id(2)}';`,
      );
      await refuses(
        name,
        "EB_MEMBERSHIP_REQUIRED",
        2,
        `DELETE FROM public.instance_members WHERE user_id='${id(2)}';`,
      );
    });
    it(`${name} excludes another budget and uses only its own revision`, async () => {
      const foreign = `INSERT INTO public.budgets(id,name,currency) VALUES ('${id(21)}','Synthetic unrelated','USD');
    INSERT INTO public.budget_access(budget_id,user_id,role) VALUES ('${id(21)}','${id(2)}','owner');
    INSERT INTO public.accounts(id,budget_id,name,type) VALUES ('${id(32)}','${id(21)}','Synthetic foreign','checking');
    INSERT INTO public.categories(id,budget_id,name,type) VALUES ('${id(42)}','${id(21)}','Synthetic foreign','expense');
    INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES ('${id(52)}','${id(21)}','${id(32)}','${id(42)}','Synthetic foreign');
    UPDATE public.scope_revisions SET revision=7 WHERE kind='budget' AND id='${budget}';
    INSERT INTO public.scope_revisions(kind,id,revision) VALUES ('budget','${id(21)}',99),('personal','${id(1)}',88) ON CONFLICT (kind,id) DO UPDATE SET revision=EXCLUDED.revision;`;
      const result = schema.parse(await read(name, 1, foreign));
      expect(result.scopeRevision).toBe(7);
      expect(result.items.map((item) => item.id)).toEqual(ids);
    });
  }
  it("preserves signed integer balances and normalized date-only/UTC schedule fields", async () => {
    const accounts = accountListResultSchema.parse(await read("accounts"));
    expect(accounts.items.map((item) => item.balance)).toEqual([456, -123]);
    const flows = flowListResultSchema.parse(
      await read(
        "flows",
        1,
        "",
        { budgetId: budget },
        seed,
        "SET LOCAL TIME ZONE 'Pacific/Honolulu';",
      ),
    );
    expect(flows.items[1]?.schedules[0]).toMatchObject({
      amount: 123,
      oneTimeDate: "2024-02-29",
      createdAt: "2024-02-29T23:59:59.123Z",
      budgetId: budget,
      flowId: id(50),
    });
  });
  it("restricts public execution and keeps helper authority private with hardened snapshots", async () => {
    for (const { name } of cases) {
      const output = await database.sql(
        `SELECT jsonb_build_object('authenticated',has_function_privilege('authenticated','public.fn_${name}_read(jsonb)','EXECUTE'),'anon',has_function_privilege('anon','public.fn_${name}_read(jsonb)','EXECUTE'),'service',has_function_privilege('service_role','public.fn_${name}_read(jsonb)','EXECUTE'),'definer',p.prosecdef,'volatility',p.provolatile,'config',p.proconfig) FROM pg_proc p WHERE p.oid='public.fn_${name}_read(jsonb)'::regprocedure;`,
      );
      expect(JSON.parse(output)).toEqual({
        authenticated: true,
        anon: false,
        service: false,
        definer: true,
        volatility: "s",
        config: ["search_path=pg_catalog"],
      });
    }
    expect(
      await database.sql(
        "SELECT has_function_privilege('authenticated','eb_private.fn_budget_contents_context(jsonb)','EXECUTE');",
      ),
    ).toBe("f");
  });
});

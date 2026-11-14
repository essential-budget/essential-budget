import { readFileSync } from "node:fs";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import {
  homeDashboardResultSchema,
  matchesHomeDashboardRequest,
} from "../../packages/core/src/home-dashboard.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, id, json, fixture, claims } from "./mutation-fixture.js";
import { createAdapterScope } from "../../packages/platform/src/adapter-scope.js";
import { createDataAdapter } from "../../packages/platform/src/data-adapter.js";
import { createHomeDashboardSession } from "../../packages/platform/src/home-dashboard-session.js";

const request = { recentLimit: 10 };
const merchantWhitespace =
  "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff";
const empty = {
  recentReceipts: [],
  recentShoppingLists: [],
  recentRecipes: [],
  themes: [],
  iconSets: [],
};
const seed = `
INSERT INTO public.budgets(id,name,currency) VALUES ${[21, 22, 23].map((n) => `('${id(n)}','Synthetic budget ${n}','JPY')`).join(",")};
INSERT INTO public.budget_access(budget_id,user_id,role) VALUES ('${id(21)}','${id(2)}','owner'),('${id(22)}','${id(1)}','view'),('${id(23)}','${id(4)}','owner');
${[20, 21, 22, 23]
  .map(
    (n) => `
INSERT INTO public.receipts(id,budget_id,currency,merchant_raw,created_at,updated_at) VALUES ('${id(n + 100)}','${id(n)}','JPY','Synthetic merchant ${n}','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z');
INSERT INTO public.shopping_lists(id,budget_id,name,created_at,updated_at) VALUES ('${id(n + 200)}','${id(n)}','Synthetic list ${n}','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z');
INSERT INTO public.recipes(id,budget_id,title,created_at,updated_at) VALUES ('${id(n + 300)}','${id(n)}','Synthetic recipe ${n}','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z');`,
  )
  .join("")}
${[1, 2, 4, 5, 6]
  .map(
    (n) => `
INSERT INTO public.user_themes(id,owner_user_id,name,theme_data,created_at,updated_at) VALUES ('${id(n + 400)}','${id(n)}','Synthetic theme ${n}','{}','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z');
INSERT INTO public.icon_sets(id,owner_user_id,name,created_at,updated_at) VALUES ('${id(n + 500)}','${id(n)}','Synthetic icons ${n}','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z');`,
  )
  .join("")}`;

describe("Home summary authority and independent collection windows", () => {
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
    input: unknown = request,
    rows = seed,
    afterClaims = "",
  ) {
    const output =
      await database.sql(`BEGIN;${fixture}${rows}${setup}${claims(actor)}${afterClaims}
      SELECT public.fn_home_dashboard_read(${json(input)});ROLLBACK;`);
    return homeDashboardResultSchema.parse(
      JSON.parse(output.split("\n").at(-2) ?? ""),
    );
  }
  async function refuses(
    message: string,
    input: unknown = request,
    actor: number | null = 1,
    setup = "",
  ) {
    await database.sql(`BEGIN;${fixture}${seed}${setup}${actor === null ? "SET LOCAL ROLE authenticated;" : claims(actor)}
      DO $assert$ BEGIN BEGIN PERFORM public.fn_home_dashboard_read(${json(input)});
        EXCEPTION WHEN OTHERS THEN IF SQLSTATE='${message === "EB_INVALID_INPUT" ? "22023" : "42501"}' AND SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;
        RAISE EXCEPTION 'Expected Home read rejection'; END $assert$;ROLLBACK;`);
  }
  it.each([
    [1, [22, 20]],
    [2, [21, 20]],
    [4, [23, 20]],
    [6, [20]],
    [5, []],
  ] as const)(
    "actor %i receives only current budget rows and personally owned assets",
    async (actor, budgets) => {
      const result = await read(actor);
      expect(matchesHomeDashboardRequest(request, result)).toBe(true);
      for (const [field, offset, label] of [
        ["recentReceipts", 100, "merchant"],
        ["recentShoppingLists", 200, "list"],
        ["recentRecipes", 300, "recipe"],
      ] as const) {
        expect(result[field]).toEqual(
          budgets.map((n) => ({
            id: id(n + offset),
            budgetId: id(n),
            budgetName:
              n === 20 ? "Synthetic original" : `Synthetic budget ${n}`,
            label: `Synthetic ${label} ${n}`,
          })),
        );
      }
      expect(result.themes).toEqual([
        { id: id(actor + 400), name: `Synthetic theme ${actor}` },
      ]);
      expect(result.iconSets).toEqual([
        { id: id(actor + 500), name: `Synthetic icons ${actor}` },
      ]);
    },
  );
  it("returns explicit empty collections for an authorized member with no records", async () => {
    expect(await read(1, "", request, "")).toEqual(empty);
  });
  it("publishes actual authorized SQL summaries through the scoped adapter and Home owner", async () => {
    const scope = createAdapterScope(),
      lifetime = new AbortController();
    const connection = scope.select({ connectionId: id(900), mode: "hosted" });
    let revoked = false;
    const calls: string[] = [];
    const data = createDataAdapter({
      connection,
      scope,
      transport: {
        async execute(call) {
          call.signal.throwIfAborted();
          expect(["bootstrap", "home-dashboard.read"]).toContain(
            call.operation,
          );
          calls.push(call.operation);
          const query =
            call.operation === "bootstrap"
              ? "public.fn_session_bootstrap()"
              : `public.fn_home_dashboard_read(${json(call.request)})`;
          const revoke = revoked
            ? `DELETE FROM public.budget_access WHERE user_id='${id(1)}';`
            : "";
          const output = await database.sql(
            `BEGIN;${fixture}${seed}${revoke}${claims(1)}SELECT ${query};ROLLBACK;`,
          );
          return JSON.parse(output.split("\n").at(-2) ?? "");
        },
      },
    });
    try {
      const context = scope.bind(connection, await data.bootstrap(connection));
      const owner = createHomeDashboardSession({
        context,
        lifetime: lifetime.signal,
        data,
      });
      const first = await owner.refresh();
      expect(first).toEqual(await read());
      expect(owner.getSnapshot()).toMatchObject({
        status: "ready",
        summary: first,
      });
      revoked = true;
      const next = await owner.refresh();
      expect(next).toEqual({
        ...empty,
        themes: first.themes,
        iconSets: first.iconSets,
      });
      expect(calls).toEqual([
        "bootstrap",
        "home-dashboard.read",
        "home-dashboard.read",
      ]);
      lifetime.abort();
      expect(owner.getSnapshot()).toEqual({
        status: "closed",
        summary: null,
        error: null,
      });
    } finally {
      lifetime.abort();
      scope.clear();
    }
  });
  it("limits every recent card independently and orders by update time with stable ID ties", async () => {
    const setup = `UPDATE public.receipts SET updated_at='2026-02-01T00:00:00.000Z' WHERE id='${id(120)}';
      UPDATE public.shopping_lists SET updated_at='2026-02-02T00:00:00.000Z' WHERE id='${id(220)}';`;
    const result = await read(1, setup, { recentLimit: 1 });
    expect(result.recentReceipts.map((r) => r.id)).toEqual([id(120)]);
    expect(result.recentShoppingLists.map((r) => r.id)).toEqual([id(220)]);
    expect(result.recentRecipes.map((r) => r.id)).toEqual([id(322)]);
    expect(matchesHomeDashboardRequest({ recentLimit: 1 }, result)).toBe(true);
  });
  it("excludes held receipts and archived lists/recipes before selecting the window", async () => {
    const result = await read(
      1,
      `UPDATE public.receipts SET parse_status='held' WHERE budget_id='${id(22)}';
      UPDATE public.shopping_lists SET archived=true WHERE budget_id='${id(22)}';
      UPDATE public.recipes SET archived=true WHERE budget_id='${id(22)}';`,
      { recentLimit: 1 },
    );
    expect(result.recentReceipts.map((r) => r.budgetId)).toEqual([budget]);
    expect(result.recentShoppingLists.map((r) => r.budgetId)).toEqual([budget]);
    expect(result.recentRecipes.map((r) => r.budgetId)).toEqual([budget]);
  });
  it.each([
    [null, null, null],
    ["  ", "", null],
    [null, "Synthetic normalized", "Synthetic normalized"],
    ["  ", "Synthetic normalized", "Synthetic normalized"],
    ["Synthetic raw", "Synthetic normalized", "Synthetic raw"],
    [merchantWhitespace, null, null],
    [null, merchantWhitespace, null],
    [merchantWhitespace, "Synthetic normalized", "Synthetic normalized"],
    ["\tSynthetic raw\u00a0", "Synthetic normalized", "\tSynthetic raw\u00a0"],
  ])(
    "preserves receipt source labels and leaves absent names for translation %#",
    async (raw, normalized, expected) => {
      const result = await read(
        1,
        `UPDATE public.receipts SET merchant_raw=${json(raw)}#>>'{}',merchant_normalized=${json(normalized)}#>>'{}' WHERE id='${id(120)}';`,
      );
      expect(
        result.recentReceipts.find((row) => row.id === id(120))?.label,
      ).toBe(expected);
    },
  );
  it("does not impose the recent window on owned assets or leak their contents", async () => {
    const setup = `INSERT INTO public.user_themes(owner_user_id,name,theme_data,created_at,updated_at)
      SELECT '${id(1)}','Synthetic additional '||n,'{"private":"Synthetic value"}'::jsonb,'2026-02-01T00:00:00.000Z','2026-02-01T00:00:00.000Z' FROM generate_series(1,501) n;
      INSERT INTO public.icon_sets(owner_user_id,name,created_at,updated_at) SELECT '${id(1)}','Synthetic icons '||n,'2026-02-01T00:00:00.000Z','2026-02-01T00:00:00.000Z' FROM generate_series(1,501) n;`;
    const result = await read(1, setup, { recentLimit: 1 });
    expect(result.themes).toHaveLength(502);
    expect(result.iconSets).toHaveLength(502);
    expect(JSON.stringify(result)).not.toContain("Synthetic value");
    expect(result.themes.at(-1)?.id).toBe(id(401));
    expect(result.iconSets.at(-1)?.id).toBe(id(501));
    expect(matchesHomeDashboardRequest({ recentLimit: 1 }, result)).toBe(true);
  });
  it.each([
    null,
    {},
    [],
    { recentLimit: 0 },
    { recentLimit: 51 },
    { recentLimit: 1.5 },
    { recentLimit: "10" },
    { recentLimit: 10, actorId: id(1) },
    { recentLimit: 10, budgetId: budget },
  ])("rejects malformed and scope-forging input %#", async (input) => {
    await refuses("EB_INVALID_INPUT", input);
  });
  it("selects fifty recent rows from large cross-budget sets after authorization and visibility filtering", async () => {
    const target = `CASE WHEN n%5=0 THEN '${id(21)}'::uuid WHEN n%2=0 THEN '${budget}'::uuid ELSE '${id(22)}'::uuid END`;
    const identity = (offset: number) =>
      `('00000000-0000-4000-8000-'||lpad((${offset}+n)::text,12,'0'))::uuid`;
    const times = "'2026-02-01T00:00:00.000Z','2026-02-01T00:00:00.000Z'";
    const setup = `INSERT INTO public.receipts(id,budget_id,currency,merchant_raw,parse_status,created_at,updated_at)
      SELECT ${identity(1000)},${target},'JPY','Synthetic merchant '||n,CASE WHEN n%7=0 THEN 'held' ELSE 'pending' END,${times} FROM generate_series(1,501) n;
      INSERT INTO public.shopping_lists(id,budget_id,name,archived,created_at,updated_at)
      SELECT ${identity(2000)},${target},'Synthetic list '||n,n%7=0,${times} FROM generate_series(1,501) n;
      INSERT INTO public.recipes(id,budget_id,title,archived,created_at,updated_at)
      SELECT ${identity(3000)},${target},'Synthetic recipe '||n,n%7=0,${times} FROM generate_series(1,501) n;`;
    const result = await read(1, setup, { recentLimit: 50 });
    const expected = Array.from({ length: 501 }, (_, index) => 501 - index)
      .filter((n) => n % 5 !== 0 && n % 7 !== 0)
      .slice(0, 50);
    for (const [key, offset] of [
      ["recentReceipts", 1000],
      ["recentShoppingLists", 2000],
      ["recentRecipes", 3000],
    ] as const)
      expect(result[key].map((row) => row.id)).toEqual(
        expected.map((n) => id(n + offset)),
      );
    expect(matchesHomeDashboardRequest({ recentLimit: 50 }, result)).toBe(true);
  });
  it("accepts integral JSON numeric spellings and preserves identical results across session formats", async () => {
    const expected = await read();
    const actual = await read(
      1,
      "",
      JSON.parse('{"recentLimit":1e1}'),
      seed,
      "SET LOCAL TIME ZONE 'Pacific/Apia'; SET LOCAL datestyle='SQL, DMY';",
    );
    expect(actual).toEqual(expected);
  });
  it("enforces session and membership state independently of supplied input", async () => {
    await refuses("EB_UNAUTHENTICATED", null, null);
    await refuses("EB_MEMBERSHIP_REQUIRED", request, 3);
    await refuses(
      "EB_MEMBERSHIP_REQUIRED",
      request,
      2,
      `DELETE FROM public.instance_members WHERE user_id='${id(2)}';`,
    );
    await refuses(
      "EB_UNAUTHENTICATED",
      request,
      2,
      `DELETE FROM auth.sessions WHERE id='${id(102)}';`,
    );
  });
  it("rechecks budget access on the next read while retaining only personal assets", async () => {
    const result = await read(
      2,
      `INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${id(21)}','${id(4)}','owner');
       DELETE FROM public.budget_access WHERE user_id='${id(2)}';`,
    );
    expect(result.recentReceipts).toEqual([]);
    expect(result.recentShoppingLists).toEqual([]);
    expect(result.recentRecipes).toEqual([]);
    expect(result.themes.map((r) => r.id)).toEqual([id(402)]);
    expect(result.iconSets.map((r) => r.id)).toEqual([id(502)]);
  });
  it("restricts execution and uses one hardened stable definer snapshot", async () => {
    const output =
      await database.sql(`SELECT jsonb_build_object('authenticated',has_function_privilege('authenticated','public.fn_home_dashboard_read(jsonb)','EXECUTE'),
      'anon',has_function_privilege('anon','public.fn_home_dashboard_read(jsonb)','EXECUTE'),
      'service',has_function_privilege('service_role','public.fn_home_dashboard_read(jsonb)','EXECUTE'),
      'definer',prosecdef,'volatility',provolatile,'config',proconfig) FROM pg_proc WHERE oid='public.fn_home_dashboard_read(jsonb)'::regprocedure;`);
    expect(JSON.parse(output)).toEqual({
      authenticated: true,
      anon: false,
      service: false,
      definer: true,
      volatility: "s",
      config: ["search_path=pg_catalog"],
    });
    for (const role of ["anon", "service_role"])
      await database.sql(`BEGIN; SET LOCAL ROLE ${role}; DO $assert$ BEGIN BEGIN PERFORM public.fn_home_dashboard_read('${JSON.stringify(request)}'::jsonb);
        EXCEPTION WHEN insufficient_privilege THEN RETURN; END; RAISE EXCEPTION 'Unexpected Home execution';END $assert$;ROLLBACK;`);
  });
  it("supports the supervised local identity without hosted credentials", async () => {
    const local = await DisposableDatabase.create();
    try {
      const { manifest, sources } = readMigrations(process.cwd());
      await local.sql(migrationTransaction(manifest, "local", sources));
      const output =
        await local.sql(`BEGIN; SET LOCAL ROLE eb_local_app; SELECT public.fn_initialize_local_identity();
        SELECT public.fn_home_dashboard_read('${JSON.stringify(request)}'::jsonb);ROLLBACK;`);
      expect(
        homeDashboardResultSchema.parse(
          JSON.parse(output.split("\n").at(-2) ?? ""),
        ),
      ).toEqual(empty);
    } finally {
      await local.dispose();
    }
  });
});

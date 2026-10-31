import { readFileSync } from "node:fs";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { budgetListResultSchema } from "../../packages/core/src/budgets.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { id, budget, json, fixture, claims } from "./mutation-fixture.js";

describe("authorized budget collection reads", () => {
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
  async function read(actor: number, setup = "", mutations = "") {
    const output = await database.sql(
      `BEGIN; ${fixture} ${setup} ${claims(actor)} ${mutations} SELECT public.fn_budgets_read('{}'::jsonb); ROLLBACK;`,
    );
    return budgetListResultSchema.parse(
      JSON.parse(output.split("\n").at(-2) ?? ""),
    );
  }
  it.each([
    [1, "owner"],
    [2, "edit"],
    [6, "view"],
  ] as const)(
    "returns only actor %i's current permission (%s)",
    async (actor, permission) => {
      const result = await read(actor);
      expect(result.scopeRevision).toBe(0);
      expect(result.budgets).toHaveLength(1);
      expect(result.budgets[0]).toMatchObject({
        id: budget,
        name: "Synthetic original",
        currency: "JPY",
        permission,
        version: 1,
      });
    },
  );
  it("does not give administrators unrelated budget access", async () => {
    expect((await read(5)).budgets).toEqual([]);
  });
  it("omits revoked access immediately", async () => {
    expect(
      (
        await read(
          2,
          `DELETE FROM public.budget_access WHERE user_id='${id(2)}';`,
        )
      ).budgets,
    ).toEqual([]);
  });
  it("returns the personal collection revision rather than one budget's revision", async () => {
    const mutations = [
      {
        command: "budget.create",
        requestId: id(701),
        input: { name: "Second", currency: "USD" },
      },
      {
        command: "budget.update",
        requestId: id(702),
        budgetId: budget,
        expectedVersion: 1,
        patch: { name: "Renamed" },
      },
    ]
      .map((command) => `SELECT public.fn_budget_mutate(${json(command)});`)
      .join("\n");
    const result = await read(1, "", mutations);
    expect(result.scopeRevision).toBe(2);
    expect(result.budgets.map((entry) => entry.name).sort()).toEqual([
      "Renamed",
      "Second",
    ]);
    expect(result.budgets.find((entry) => entry.id === budget)?.version).toBe(
      2,
    );
  });
  it("rejects unauthenticated, disabled and nonmember callers", async () => {
    for (const [actor, setup, message] of [
      [3, "", "EB_MEMBERSHIP_REQUIRED"],
      [
        1,
        `UPDATE public.users SET disabled_at=now() WHERE id='${id(1)}';`,
        "EB_UNAUTHENTICATED",
      ],
    ] as const) {
      await database.sql(`BEGIN; ${fixture} ${setup} ${claims(actor)} DO $assert$ BEGIN
        BEGIN PERFORM public.fn_budgets_read('{}'); EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM='${message}' THEN RETURN; END IF; RAISE; END;
        RAISE EXCEPTION 'Expected collection authorization rejection'; END $assert$; ROLLBACK;`);
    }
    await database.sql(`BEGIN; SET LOCAL ROLE authenticated; DO $assert$ BEGIN
      BEGIN PERFORM public.fn_budgets_read('{}'); EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM='EB_UNAUTHENTICATED' THEN RETURN; END IF; RAISE; END;
      RAISE EXCEPTION 'Expected authentication rejection'; END $assert$; ROLLBACK;`);
  });
  it("does not accept caller-supplied identity, filters, or arbitrary request fields", async () => {
    for (const request of [
      null,
      [],
      { userId: id(2) },
      { budgetId: budget },
      { scopeRevision: 0 },
    ])
      await database.sql(`BEGIN; ${fixture} ${claims(1)} DO $assert$ BEGIN
      BEGIN PERFORM public.fn_budgets_read(${json(request)}); EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM='EB_INVALID_INPUT' THEN RETURN; END IF; RAISE; END;
      RAISE EXCEPTION 'Expected input rejection'; END $assert$; ROLLBACK;`);
  });
  it("restricts execution and hardens the definer search path", async () => {
    const output = await database.sql(
      `SELECT jsonb_build_object('anonymous',has_function_privilege('anon','public.fn_budgets_read(jsonb)','execute'),'service',has_function_privilege('service_role','public.fn_budgets_read(jsonb)','execute'),'authenticated',has_function_privilege('authenticated','public.fn_budgets_read(jsonb)','execute'),'definer',p.prosecdef,'config',p.proconfig) FROM pg_proc p WHERE p.oid='public.fn_budgets_read(jsonb)'::regprocedure;`,
    );
    expect(JSON.parse(output)).toEqual({
      anonymous: false,
      service: false,
      authenticated: true,
      definer: true,
      config: ["search_path=pg_catalog"],
    });
  });
});

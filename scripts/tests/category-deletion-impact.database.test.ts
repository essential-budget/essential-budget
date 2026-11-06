import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { categoryDeletionImpactSchema } from "../../packages/core/src/category-deletion.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
import { seed, schedules, dependencies } from "./account-deletion-fixture.js";
const request = { budgetId: budget, categoryId: id(40) };
const references = `
INSERT INTO public.categories(id,budget_id,name,type,parent_id,sort_order) VALUES
 ('${id(42)}','${budget}','Synthetic root replacement','expense',NULL,2),
 ('${id(43)}','${budget}','Synthetic blocked child','expense','${id(40)}',3),
 ('${id(44)}','${budget}','Synthetic leaf replacement','expense','${id(42)}',1),
 ('${id(45)}','${budget}','Synthetic other type','income',NULL,4);
UPDATE public.flows SET category_id='${id(42)}' WHERE id='${id(54)}';
INSERT INTO public.occurrence_changes(id,budget_id,flow_id,schedule_id,position,patch) VALUES
 ('${id(70)}','${budget}','${id(50)}','${id(60)}',1,'{"categoryId":"${id(40)}"}'),
 ('${id(74)}','${budget}','${id(54)}','${id(64)}',1,'{"categoryId":"${id(40)}"}');
UPDATE public.history SET category_id='${id(40)}',category_snapshot=jsonb_set(category_snapshot,'{id}','"${id(40)}"') WHERE id='${id(91)}';
`;
describe("current category deletion impact", () => {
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
      `BEGIN;${fixture}${rows ? seed + schedules + dependencies + references : ""}${setup}${claims(actor)} SELECT public.fn_category_deletion_read(${json(target)});ROLLBACK;`,
    );
    return categoryDeletionImpactSchema.parse(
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
    await database.sql(`BEGIN;${fixture}${seed}${schedules}${dependencies}${references}${setup}${actor === null ? "SET LOCAL ROLE authenticated;" : claims(actor)}
   DO $assert$ BEGIN BEGIN PERFORM public.fn_category_deletion_read(${json(target)});
   EXCEPTION WHEN OTHERS THEN IF SQLSTATE='${code}' AND SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;
   RAISE EXCEPTION 'Expected category impact rejection';END $assert$;ROLLBACK;`);
  }
  it.each([1, 2, 4])(
    "writer %s receives separate base, override, child and historical reference counts",
    async (actor) => {
      const result = await read(actor);
      expect(result).toMatchObject({
        budgetId: budget,
        permission: actor === 2 ? "edit" : "owner",
        scopeRevision: 0,
        category: { id: id(40), type: "expense", version: 1 },
        affected: {
          subcategories: 1,
          flows: 2,
          occurrenceChanges: 2,
          history: 2,
        },
      });
      expect(result.replacements.map((row) => [row.id, row.parentId])).toEqual([
        [id(44), id(42)],
        [id(42), null],
      ]);
    },
  );
  it("returns explicit zero counts and no replacements for an empty category", async () => {
    const result = await read(
      1,
      `INSERT INTO public.categories(id,budget_id,name,type) VALUES ('${id(40)}','${budget}','Synthetic empty','expense');`,
      request,
      false,
    );
    expect(result.affected).toEqual({
      subcategories: 0,
      flows: 0,
      occurrenceChanges: 0,
      history: 0,
    });
    expect(result.replacements).toEqual([]);
  });
  it("includes an override-only reference without inventing a base flow dependency", async () => {
    const result = await read(
      1,
      `UPDATE public.flows SET category_id='${id(42)}' WHERE category_id='${id(40)}';`,
    );
    expect(result.affected).toEqual({
      subcategories: 1,
      flows: 0,
      occurrenceChanges: 2,
      history: 2,
    });
  });
  it("returns current versions and revision and excludes every foreign replacement", async () => {
    const result = await read(
      1,
      `UPDATE public.categories SET version=3 WHERE id='${id(40)}';
   UPDATE public.scope_revisions SET revision=7 WHERE kind='budget' AND id='${budget}';
   INSERT INTO public.budgets(id,name,currency) VALUES ('${id(21)}','Synthetic other','USD');
   INSERT INTO public.budget_access(budget_id,user_id,role) VALUES ('${id(21)}','${id(1)}','owner');
   INSERT INTO public.categories(id,budget_id,name,type) VALUES ('${id(46)}','${id(21)}','Synthetic foreign','expense');`,
    );
    expect(result.category.version).toBe(3);
    expect(result.scopeRevision).toBe(7);
    expect(result.replacements.map((row) => row.id)).toEqual([id(44), id(42)]);
    await refuses("EB_DENIED", 1, "", { ...request, categoryId: id(999) });
  });
  it("excludes a leaf itself while allowing eligible roots and other leaves", async () => {
    const result = await read(1, "", { ...request, categoryId: id(44) });
    expect(result.affected).toEqual({
      subcategories: 0,
      flows: 0,
      occurrenceChanges: 0,
      history: 0,
    });
    expect(result.replacements.map((row) => row.id)).toEqual([
      id(40),
      id(42),
      id(43),
    ]);
  });
  it("preserves the viewer, unrelated administrator, membership and session boundaries", async () => {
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
      {},
      [],
      { ...request, categoryId: "bad" },
      { ...request, budgetId: "bad" },
      { ...request, userId: id(1) },
      { ...request, limit: 0 },
    ].map((target) => ({ target })),
  )(
    "rejects malformed or client-identity input $target",
    async ({ target }) => {
      await refuses("EB_INVALID_INPUT", 1, "", target);
    },
  );
  it("exposes only an authenticated stable read with a hardened search path", async () => {
    const output = await database.sql(`SELECT jsonb_build_object(
   'authenticated',has_function_privilege('authenticated','public.fn_category_deletion_read(jsonb)','EXECUTE'),
   'anon',has_function_privilege('anon','public.fn_category_deletion_read(jsonb)','EXECUTE'),
   'service',has_function_privilege('service_role','public.fn_category_deletion_read(jsonb)','EXECUTE'),
   'definer',p.prosecdef,'volatility',p.provolatile,'config',p.proconfig)
   FROM pg_proc p WHERE p.oid='public.fn_category_deletion_read(jsonb)'::regprocedure;`);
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

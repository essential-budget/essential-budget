import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import {
  plannerFieldSchema,
  requireSavedPlannerPreferences,
} from "../../packages/core/src/planner-preferences.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, fixture, id, json } from "./mutation-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";
import {
  account,
  auth,
  invalid,
  runRestoreControl,
  settings,
  stage,
  target,
} from "./portable-restore-fixture.js";
const source = id(25000),
  oldAccount = id(25001),
  otherBudget = id(25002);
const budgetStage = "current_setting('synthetic.budget_stage')::uuid";
const otherStage = "current_setting('synthetic.other_stage')::uuid";
const column = {
  kind: "field",
  field: "name",
  hidden: false,
  width: 123.5,
  flex: null,
  pinned: "left",
  sort: "asc",
  sortIndex: 0,
};
const live = {
  kind: "account",
  budgetId: budget,
  accountId: account.id,
  hidden: null,
  flex: 2,
  pinned: null,
  sort: null,
  sortIndex: null,
};
const removed = {
  kind: "account",
  budgetId: budget,
  accountId: oldAccount,
  hidden: true,
};
const planner = {
  version: 1,
  viewMode: "calendar",
  forecastYears: 5,
  grid: {
    sizingMode: "autoSize",
    autoSizedOnce: true,
    columns: [column, live, removed],
  },
};
const personal = (value: unknown = planner) =>
  stage(
    {
      "user-settings": [
        {
          ...settings,
          user_id: source,
          planner_preferences: JSON.stringify(value),
        },
      ],
    },
    true,
    id(25003),
    source,
  );
const selected = (
  value: unknown = planner,
) => `${stage({ account: [account] })}SELECT set_config('synthetic.budget_stage',${target}::text,true);
 ${personal(value)}SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target},${budgetStage}]);`;
const map = `eb_private.fn_portable_restore_history_map(${target})`;
const prepare = `SELECT ${map};SELECT eb_private.fn_portable_restore_actor_map(${target});`;
const project = `eb_private.fn_portable_restore_project_personal_row(${target},'user-settings',${json([source])})`;
const step = `eb_private.fn_portable_restore_project_step(${target},0)`;
const validate = `eb_private.fn_portable_restore_validate_projected_selection(${target})`;
const mapped = (accountId: string, stageId = budgetStage) =>
  `eb_private.fn_portable_restore_history_key(${stageId},'account','${accountId}')`;

describe("source-scoped planner account preferences during personal restore", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
    await database.sql(fixture);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  const last = (sql: string) => runRestoreControl(database, sql);
  it("agrees with shared view, forecast, sizing, visibility, sorting and scoped column contracts", async () => {
    const values = [
      {},
      { version: 1 },
      { version: 1, viewMode: "grid", forecastYears: 1 },
      planner,
      {
        version: 1,
        grid: { columns: [{ ...live, kind: "historical-account" }] },
      },
      {
        version: 1,
        grid: {
          columns: plannerFieldSchema.options.map((field) => ({
            kind: "field",
            field,
          })),
        },
      },
      { version: 1, grid: { sizingMode: "flex", columns: [] } },
      {
        version: 1,
        grid: { columns: [live, { ...live, budgetId: otherBudget }] },
      },
      null,
      [],
      { viewMode: "grid" },
      { version: 2 },
      { version: 1, forecastYears: 0 },
      { version: 1, forecastYears: 6 },
      { version: 1, forecastYears: 1.5 },
      { version: 1, viewMode: null },
      { version: 1, grid: null },
      { version: 1, grid: { columns: null } },
      { version: 1, grid: { columns: [], sizingMode: null } },
      { version: 1, grid: { columns: [], autoSizedOnce: null } },
      { ...planner, actorId: id(1) },
      { ...planner, grid: { columns: [column, column] } },
      { ...planner, grid: { columns: [live, live] } },
      ...[
        { ...live, budgetId: undefined },
        { ...live, accountId: null },
        { ...column, field: "checkbox" },
        { ...column, width: 0 },
        { ...column, width: null },
        { ...column, width: "123" },
        { ...column, width: Number.MAX_SAFE_INTEGER + 1 },
        { ...column, flex: 0 },
        { ...column, flex: "2" },
        { ...column, pinned: true },
        { ...column, hidden: 0 },
        { ...column, sort: "other" },
        { ...column, sortIndex: 0.1 },
        { ...column, sortIndex: -1 },
        { ...column, sort: null },
        { ...column, sort: undefined },
        { ...column, secret: "private" },
      ].map((value) => ({ version: 1, grid: { columns: [value] } })),
      {
        version: 1,
        grid: { columns: [column, { ...live, sort: "desc", sortIndex: 0 }] },
      },
    ];
    for (const value of values) {
      let valid = true;
      try {
        requireSavedPlannerPreferences(value);
      } catch {
        valid = false;
      }
      expect(
        await database.sql(
          `SELECT eb_private.fn_planner_preferences_valid(${json(value)});`,
        ),
      ).toBe(valid ? "t" : "f");
    }
    expect(
      await database.sql(
        "SELECT eb_private.fn_planner_preferences_valid(NULL);",
      ),
    ).toBe("f");
  });
  it("rejects exact unsafe counters and layout values before JavaScript rounding", async () => {
    for (const path of [
      "forecastYears",
      "grid,columns,0,sortIndex",
      "grid,columns,0,width",
      "grid,columns,0,flex",
    ])
      expect(
        await database.sql(
          `SELECT eb_private.fn_planner_preferences_valid(jsonb_set(${json(planner)},'{${path}}','9007199254740991.1'));`,
        ),
      ).toBe("f");
    expect(
      await database.sql(
        `SELECT eb_private.fn_planner_preferences_valid(jsonb_set(${json(planner)},'{forecastYears}','1.0000000000000000001'));`,
      ),
    ).toBe("f");
  });
  it("enumerates account references independently of layout while rejecting malformed settings", async () => {
    expect(
      await database.sql(
        `SELECT count(*),count(DISTINCT value->'path'),bool_and(${json(planner)}#>>(ARRAY(SELECT jsonb_array_elements_text(value->'path'))||'{accountId}'::text[])=value->>'accountId') FROM eb_private.fn_planner_account_references(${json(planner)}) r(value);`,
      ),
    ).toBe("2|2|t");
    expect(
      await last(
        `${invalid("eb_private.fn_planner_account_references('{\"grid\":null}')")}SELECT count(*) FROM eb_private.fn_planner_account_references('{}');`,
      ),
    ).toBe("0");
  });
  it("maps selected live and deleted account columns without changing layout or current settings", async () => {
    const output = await last(
      `${selected()}${prepare}SELECT jsonb_build_object('row',${project},'budget',eb_private.fn_portable_restore_key(${budgetStage},'budget',${json([budget])})->0,'live',${mapped(account.id)},'removed',${mapped(oldAccount)});`,
    );
    const result = JSON.parse(output ?? "null") as {
      row: Record<string, unknown>;
      budget: string;
      live: string;
      removed: string;
    };
    const expected = {
      ...planner,
      grid: {
        ...planner.grid,
        columns: [
          column,
          { ...live, budgetId: result.budget, accountId: result.live },
          {
            ...removed,
            kind: "historical-account",
            budgetId: result.budget,
            accountId: result.removed,
          },
        ],
      },
    };
    expect(JSON.parse(String(result.row.planner_preferences))).toEqual(
      expected,
    );
    expect(result.row.user_id).toBe(id(1));
    expect(result.budget).not.toBe(budget);
    expect(result.live).not.toBe(account.id);
    expect(result.removed).not.toBe(oldAccount);
    expect(result.live).not.toBe(result.removed);
    expect(
      await last(`${selected()}${prepare}SELECT
      ${mapped(account.id)}::text=eb_private.fn_portable_restore_key(${budgetStage},'account',${json([account.id])})->>0,
      (SELECT count(*) FROM eb_private.portable_restore_historical_ids WHERE live_source),
      (SELECT count(*) FROM eb_private.portable_restore_historical_ids WHERE NOT live_source),
      (SELECT count(*) FROM public.accounts),(SELECT planner_preferences='{}'::jsonb FROM public.user_settings WHERE user_id='${id(1)}');`),
    ).toBe("t|1|1|0|t");
  });
  it("keeps formerly deleted account columns inert even when their source ID appears in selected live data", async () => {
    const value = {
      version: 1,
      grid: { columns: [{ ...live, kind: "historical-account" }] },
    };
    expect(
      await last(`${selected(value)}${prepare}SELECT
      ((${project}->>'planner_preferences')::jsonb#>>'{grid,columns,0,kind}')='historical-account',
      ((${project}->>'planner_preferences')::jsonb#>>'{grid,columns,0,accountId}')=${mapped(account.id)}::text,
      (SELECT live_source FROM eb_private.portable_restore_historical_ids WHERE stage_id=${budgetStage} AND source_id='${account.id}');`),
    ).toBe("t|t|t");
    expect(
      await last(
        `${selected()}${prepare}SELECT ((${project}->>'planner_preferences')::jsonb#>>'{grid,columns,2,kind}');`,
      ),
    ).toBe("historical-account");
  });
  it("retains exact retries and validates the complete selected native graph without publication", async () => {
    expect(
      await last(`${selected()}${prepare}SELECT set_config('synthetic.planner',${project}::text,true);SELECT ${map};SELECT ${step};
      SELECT eb_private.fn_portable_restore_project_step(${budgetStage},0);SELECT ${validate};
      SELECT ${project}=current_setting('synthetic.planner')::jsonb,
        ${validate}->>'sourceRows',(SELECT count(*) FROM public.accounts),(SELECT count(*) FROM public.budgets),
        (SELECT count(*) FROM public.budget_attributions),(SELECT count(*) FROM public.jobs);`),
    ).toBe("t|4|0|1|0|0");
  });
  it("keeps identical old account IDs distinct across two selected source budgets", async () => {
    const value = {
      version: 1,
      grid: { columns: [live, { ...live, budgetId: otherBudget }] },
    };
    expect(
      await last(`${stage({ account: [account] })}SELECT set_config('synthetic.budget_stage',${target}::text,true);
      ${stage({ account: [{ ...account, budget_id: otherBudget }] }, false, id(25004), otherBudget)}SELECT set_config('synthetic.other_stage',${target}::text,true);
      ${personal(value)}SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target},${budgetStage},${otherStage}]);${prepare}
      SELECT ${mapped(account.id)}<>${mapped(account.id, otherStage)},
        ((${project}->>'planner_preferences')::jsonb#>>'{grid,columns,0,accountId}')=${mapped(account.id)}::text,
        ((${project}->>'planner_preferences')::jsonb#>>'{grid,columns,1,accountId}')=${mapped(account.id, otherStage)}::text,
        (SELECT count(*) FROM eb_private.portable_restore_historical_ids);`),
    ).toBe("t|t|t|2");
  });
  it("requires an explicitly selected source budget even when the same ID exists live", async () => {
    expect(
      await last(`${personal()}SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);
      ${refuse(`PERFORM ${map}`, "23503", "EB_DEPENDENCY_CONFLICT")}
      ${refuse(`PERFORM ${project}`, "23503", "EB_DEPENDENCY_CONFLICT")}
      ${refuse(`PERFORM ${step}`, "23503", "EB_DEPENDENCY_CONFLICT")}
      SELECT (SELECT count(*) FROM eb_private.portable_restore_historical_ids),(SELECT count(projected_payload) FROM eb_private.portable_restore_rows);`),
    ).toBe("0|0");
  });
  it("rejects malformed settings atomically without modifying raw staged choices", async () => {
    for (const value of [
      { version: 2 },
      { ...planner, grid: { columns: [live, live] } },
      { ...planner, secret: "private" },
    ])
      expect(
        await last(`${selected(value)}${invalid(map)}${invalid(project)}${invalid(step)}SELECT
        (SELECT count(*) FROM eb_private.portable_restore_historical_ids),(SELECT count(projected_payload) FROM eb_private.portable_restore_rows),
        (SELECT (payload->>'planner_preferences')::jsonb=${json(value)} FROM eb_private.portable_restore_rows WHERE stage_id=${target} AND entity='user-settings');`),
      ).toBe("0|0|t");
  });
  it("rejects staging tampering during native revalidation", async () => {
    for (const corruption of [
      `payload=jsonb_set(payload,'{planner_preferences}',to_jsonb((${json(planner)}||'{"actorId":"synthetic"}'::jsonb)::text))`,
      `projected_payload=jsonb_set(projected_payload,'{planner_preferences}',payload->'planner_preferences')`,
    ])
      expect(
        await last(`${selected()}${prepare}SELECT ${step};SELECT eb_private.fn_portable_restore_project_step(${budgetStage},0);
      UPDATE eb_private.portable_restore_rows SET ${corruption} WHERE stage_id=${target} AND entity='user-settings';${invalid(validate)}
      SELECT planner_preferences FROM public.user_settings WHERE user_id='${id(1)}';`),
      ).toBe("{}");
  });
  it("reauthorizes every selected stage and rolls back aliases after late expiry", async () => {
    expect(
      await last(`${selected()}${auth(2)}${refuse(`PERFORM eb_private.fn_portable_restore_budget_stage(${target},'${budget}')`, "42501", "EB_DENIED")}${auth()}
      CREATE FUNCTION pg_temp.expire_planner_mapping() RETURNS trigger LANGUAGE plpgsql AS $late$ BEGIN
        UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=NEW.stage_id;RETURN NEW;END $late$;
      CREATE TRIGGER synthetic_planner_expiry AFTER INSERT ON eb_private.portable_restore_historical_ids FOR EACH ROW EXECUTE FUNCTION pg_temp.expire_planner_mapping();
      ${refuse(`PERFORM ${map}`, "55000", "EB_RECOVERY_FAILED")}
      SELECT (SELECT count(*) FROM eb_private.portable_restore_historical_ids),(SELECT bool_and(expires_at>clock_timestamp()) FROM eb_private.portable_restore_sessions);`),
    ).toBe("0|t");
  });
  it("keeps semantic extraction and selected-budget resolution private and hardened", async () => {
    for (const signature of [
      "fn_planner_preferences_valid(jsonb)",
      "fn_planner_account_references(jsonb)",
      "fn_portable_restore_budget_stage(uuid,uuid)",
    ])
      expect(
        await database.sql(
          `SELECT NOT prosecdef,proconfig=ARRAY['search_path=pg_catalog'],has_function_privilege('anon',oid,'EXECUTE'),has_function_privilege('authenticated',oid,'EXECUTE'),has_function_privilege('service_role',oid,'EXECUTE') FROM pg_proc WHERE oid='eb_private.${signature}'::regprocedure;`,
        ),
      ).toBe("t|t|f|f|f");
  });
});

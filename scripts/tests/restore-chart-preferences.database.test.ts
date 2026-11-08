import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import {
  chartPeriodSchema,
  requireSavedChartPreferences,
} from "../../packages/core/src/chart-preferences.js";
import { reportIdSchema } from "../../packages/core/src/display-preferences.js";
import { chartPreferencesFixture } from "../../packages/core/tests/chart-preferences-fixture.js";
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
const source = id(26001),
  otherBudget = id(21),
  oldAccount = id(26000);
const first = "current_setting('synthetic.first_budget')::uuid",
  second = "current_setting('synthetic.second_budget')::uuid";
const planner = {
  version: 1,
  grid: {
    columns: [{ kind: "account", budgetId: budget, accountId: account.id }],
  },
};
const personal = (
  value: unknown = chartPreferencesFixture(),
  plannerValue: unknown = planner,
) =>
  stage(
    {
      "user-settings": [
        {
          ...settings,
          user_id: source,
          planner_preferences: JSON.stringify(plannerValue),
          chart_preferences: JSON.stringify(value),
        },
      ],
    },
    true,
    id(26002),
    source,
  );
const selected = (
  value: unknown = chartPreferencesFixture(),
) => `${stage({ account: [account] })}SELECT set_config('synthetic.first_budget',${target}::text,true);
  ${stage({ account: [{ ...account, budget_id: otherBudget }] }, false, id(26003), otherBudget)}SELECT set_config('synthetic.second_budget',${target}::text,true);
  ${personal(value)}SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target},${first},${second}]);`;
const map = `eb_private.fn_portable_restore_history_map(${target})`;
const prepare = `SELECT ${map};SELECT eb_private.fn_portable_restore_actor_map(${target});`;
const project = `eb_private.fn_portable_restore_project_personal_row(${target},'user-settings',${json([source])})`;
const step = `eb_private.fn_portable_restore_project_step(${target},0)`;
const projectBudgets = `SELECT eb_private.fn_portable_restore_project_step(${first},0);SELECT eb_private.fn_portable_restore_project_step(${second},0);`;
const validate = `eb_private.fn_portable_restore_validate_projected_selection(${target})`;
const alias = (stageId: string, accountId = account.id) =>
  `eb_private.fn_portable_restore_history_key(${stageId},'account','${accountId}')`;
const current = `SELECT (SELECT count(*) FROM public.accounts),(SELECT count(*) FROM public.budgets),(SELECT chart_preferences='{}'::jsonb AND planner_preferences='{}'::jsonb FROM public.user_settings WHERE user_id='${id(1)}');`;

describe("retained chart choices and shared source-scoped visibility references", () => {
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
  it("agrees with shared report, period, legend, chart and account reference choices", async () => {
    const body = chartPreferencesFixture();
    const ref = body.accountBalance!.hiddenAccounts![0]!;
    const values = [
      {},
      { version: 1 },
      body,
      ...reportIdSchema.options.map((report) => ({ version: 1, report })),
      ...chartPeriodSchema.options.map((period) => ({ version: 1, period })),
      {
        version: 1,
        legend: { width: 0, height: 600 },
        sankey: {
          nodePaddingEm: 0.9375,
          nodeWidthEm: 0.625,
          columnSpacingEm: 6.25,
          percentDecimals: 0,
        },
      },
      {
        version: 1,
        sankey: {
          nodePaddingEm: 3.75,
          nodeWidthEm: 12.5,
          columnSpacingEm: 31.25,
        },
        receiptSpending: { groupBy: "stores" },
        receiptPrices: { labelBy: "receipt" },
      },
      { version: 1, sankey: { nodeWidthEm: 7.123, columnSpacingEm: 10.123 } },
      null,
      [],
      { version: 2 },
      { period: "monthly" },
      { ...body, actorId: id(1) },
      { version: 1, report: "receipt-area" },
      { version: 1, report: null },
      { version: 1, period: null },
      { version: 1, legend: { width: -1 } },
      { version: 1, legend: { height: 601 } },
      { version: 1, legend: { height: "1" } },
      { version: 1, sankey: { percentDecimals: 5 } },
      { version: 1, sankey: { percentDecimals: 0.1 } },
      { version: 1, sankey: { nodePaddingEm: 0.9 } },
      { version: 1, sankey: { nodeWidthEm: 12.6 } },
      { version: 1, sankey: { columnSpacingEm: 31.26 } },
      { version: 1, sankey: { nodeWidthEm: 12.5, columnSpacingEm: 15.49 } },
      { version: 1, sankey: { nodeWidthEm: 7.123, columnSpacingEm: 10.122 } },
      { version: 1, sankey: { displayLevels: { unexpected: true } } },
      { version: 1, category: { displayLevels: { accounts: null } } },
      { version: 1, receiptSpending: { groupBy: "area" } },
      { version: 1, receiptPrices: { labelBy: "community" } },
      {
        version: 1,
        accountBalance: { hiddenAccounts: [{ ...ref, actorId: id(1) }] },
      },
      {
        version: 1,
        accountBalance: { hiddenAccounts: [{ ...ref, kind: "other" }] },
      },
      {
        version: 1,
        accountBalance: { hiddenAccounts: [{ ...ref, budgetId: undefined }] },
      },
      {
        version: 1,
        accountBalance: { hiddenAccounts: [{ ...ref, accountId: "invalid" }] },
      },
      {
        version: 1,
        accountBalance: {
          hiddenAccounts: [ref, { ...ref, kind: "historical-account" }],
        },
      },
    ];
    for (const value of values) {
      let valid = true;
      try {
        requireSavedChartPreferences(value);
      } catch {
        valid = false;
      }
      expect(
        await database.sql(
          `SELECT eb_private.fn_chart_preferences_valid(${json(value)});`,
        ),
      ).toBe(valid ? "t" : "f");
    }
    expect(
      await database.sql("SELECT eb_private.fn_chart_preferences_valid(NULL);"),
    ).toBe("f");
  });
  it("rejects malformed optional sections, numeric nulls, boolean nulls and hidden authority without fallthrough", async () => {
    const body = json(chartPreferencesFixture());
    for (const path of [
      "legend",
      "accountBalance",
      "cashFlowBars",
      "unresolvedExpenses",
      "category",
      "sankey",
      "receiptSpending",
      "receiptPrices",
      "legend,width",
      "legend,height",
      "sankey,nodePaddingEm",
      "sankey,nodeWidthEm",
      "sankey,columnSpacingEm",
      "sankey,percentDecimals",
      "sankey,displayLevels",
      "category,displayLevels",
      "accountBalance,hiddenAccounts",
      "sankey,hiddenAccounts",
      "cashFlowBars,showTrendLine",
      "cashFlowBars,normalizeBarHeights",
      "unresolvedExpenses,showDateRangeExpenses",
      "unresolvedExpenses,normalizeBarHeights",
      "category,showIndividualEvents",
      "category,includeEventName",
      "sankey,showInnerLabels",
      "sankey,showAmountsInDiagram",
      "sankey,showPercentagesInDiagram",
      "sankey,showIndividualIncomeEvents",
      "sankey,includeIncomeEventName",
      "sankey,showIndividualExpenseEvents",
      "sankey,includeExpenseEventName",
    ])
      expect(
        await database.sql(
          `SELECT eb_private.fn_chart_preferences_valid(jsonb_set(${body},'{${path}}','null'));`,
        ),
        path,
      ).toBe("f");
    for (const section of [
      "legend",
      "accountBalance",
      "cashFlowBars",
      "unresolvedExpenses",
      "category",
      "sankey",
      "receiptSpending",
      "receiptPrices",
    ])
      expect(
        await database.sql(
          `SELECT eb_private.fn_chart_preferences_valid(jsonb_set(${body},'{${section},authority}','true'));`,
        ),
      ).toBe("f");
  });
  it("validates exact numeric bounds and explicit em spacing without legacy unit guesses", async () => {
    for (const [path, value] of [
      ["legend,width", "600.000000000000000001"],
      ["sankey,percentDecimals", "4.000000000000000001"],
      ["sankey,nodeWidthEm", "12.500000000000000001"],
      ["sankey,nodePaddingEm", "0.9374999999999999999"],
      ["sankey,columnSpacingEm", "31.250000000000000001"],
    ])
      expect(
        await database.sql(
          `SELECT eb_private.fn_chart_preferences_valid(jsonb_set(${json(chartPreferencesFixture())},'{${path}}','${value}'));`,
        ),
      ).toBe("f");
    expect(
      await database.sql(
        `SELECT eb_private.fn_chart_preferences_valid('{"version":1,"sankey":{"nodeWidthEm":7.123,"columnSpacingEm":10.122999999999999999}}');`,
      ),
    ).toBe("f");
  });
  it("extracts every account occurrence and uses one strict family dispatcher", async () => {
    expect(
      await database.sql(`SELECT count(*),count(DISTINCT value->'path'),count(DISTINCT jsonb_build_array(value->'budgetId',value->'accountId')),
      bool_and(${json(chartPreferencesFixture())}#>>(ARRAY(SELECT jsonb_array_elements_text(value->'path'))||'{accountId}'::text[])=value->>'accountId')
      FROM eb_private.fn_saved_view_account_references(${json(chartPreferencesFixture())},'chart') r(value);`),
    ).toBe("6|6|3|t");
    expect(
      await database.sql(
        `SELECT count(*) FROM eb_private.fn_saved_view_account_references(${json(planner)},'planner');`,
      ),
    ).toBe("1");
    expect(
      await last(
        `${invalid("eb_private.fn_chart_account_references('{\"version\":2}')")}${invalid("eb_private.fn_saved_view_account_references('{}','unknown')")}SELECT count(*) FROM eb_private.fn_saved_view_account_references(NULL,'chart');`,
      ),
    ).toBe("0");
  });
  it("shares stable aliases across planner and chart references while distinguishing source budgets", async () => {
    const output =
      await last(`${selected()}${prepare}SELECT jsonb_build_object('row',${project},
      'firstBudget',eb_private.fn_portable_restore_key(${first},'budget',${json([budget])})->0,
      'secondBudget',eb_private.fn_portable_restore_key(${second},'budget',${json([otherBudget])})->0,
      'firstAccount',${alias(first)},'secondAccount',${alias(second)},'historical',${alias(first, oldAccount)});`);
    const result = JSON.parse(output ?? "null") as {
      row: Record<string, unknown>;
      firstBudget: string;
      secondBudget: string;
      firstAccount: string;
      secondAccount: string;
      historical: string;
    };
    const expected = chartPreferencesFixture();
    for (const section of [
      expected.accountBalance,
      expected.cashFlowBars,
      expected.unresolvedExpenses,
      expected.category,
      expected.sankey,
    ])
      for (const ref of section!.hiddenAccounts ?? []) {
        const other = ref.budgetId === otherBudget;
        ref.budgetId = other ? result.secondBudget : result.firstBudget;
        ref.accountId =
          ref.accountId === oldAccount
            ? result.historical
            : other
              ? result.secondAccount
              : result.firstAccount;
      }
    expect(JSON.parse(String(result.row.chart_preferences))).toEqual(expected);
    expect(JSON.parse(String(result.row.planner_preferences))).toEqual({
      ...planner,
      grid: {
        columns: [
          {
            ...planner.grid.columns[0],
            budgetId: result.firstBudget,
            accountId: result.firstAccount,
          },
        ],
      },
    });
    expect(result.firstAccount).not.toBe(result.secondAccount);
    expect(result.historical).not.toBe(oldAccount);
    expect(
      await last(
        `${selected()}${prepare}SELECT (SELECT count(*) FROM eb_private.portable_restore_historical_ids),(SELECT count(*) FROM eb_private.portable_restore_historical_ids WHERE live_source);`,
      ),
    ).toBe("3|2");
  });
  it("demotes missing active references and preserves already historical references with matching live IDs", async () => {
    const body = chartPreferencesFixture();
    body.accountBalance!.hiddenAccounts![0]!.kind = "historical-account";
    body.accountBalance!.hiddenAccounts![1]!.kind = "account";
    expect(
      await last(`${selected(body)}${prepare}SELECT
      ((${project}->>'chart_preferences')::jsonb#>>'{accountBalance,hiddenAccounts,0,kind}')='historical-account',
      ((${project}->>'chart_preferences')::jsonb#>>'{accountBalance,hiddenAccounts,1,kind}')='historical-account',
      ((${project}->>'chart_preferences')::jsonb#>>'{category,hiddenAccounts,0,kind}')='account';`),
    ).toBe("t|t|t");
  });
  it("preserves exact replay and the complete selected native graph without publishing any settings", async () => {
    expect(
      await last(`${selected()}${prepare}SELECT set_config('synthetic.chart',${project}::text,true);SELECT ${map};SELECT ${step};${projectBudgets}SELECT ${validate};
      SELECT ${project}=current_setting('synthetic.chart')::jsonb,${validate}->>'sourceRows';`),
    ).toBe("t|7");
    expect(
      await last(
        `${selected()}${prepare}SELECT ${step};${projectBudgets}SELECT ${validate};${current}`,
      ),
    ).toBe("0|1|t");
  });
  it("requires every referenced budget to be selected instead of borrowing an existing live destination", async () => {
    expect(
      await last(`${personal(chartPreferencesFixture(), {})}SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);
      ${refuse(`PERFORM ${map}`, "23503", "EB_DEPENDENCY_CONFLICT")}${refuse(`PERFORM ${step}`, "23503", "EB_DEPENDENCY_CONFLICT")}
      SELECT (SELECT count(*) FROM eb_private.portable_restore_historical_ids),(SELECT count(projected_payload) FROM eb_private.portable_restore_rows);`),
    ).toBe("0|0");
  });
  it("rolls back malformed chart allocation/projection while preserving staged source values", async () => {
    for (const value of [
      { version: 2 },
      { version: 1, secret: "private" },
      { version: 1, sankey: { nodeWidthEm: 12.5, columnSpacingEm: 6.25 } },
    ])
      expect(
        await last(`${selected(value)}${invalid(map)}${invalid(step)}SELECT
        (SELECT count(*) FROM eb_private.portable_restore_historical_ids),(SELECT count(projected_payload) FROM eb_private.portable_restore_rows),
        (SELECT (payload->>'chart_preferences')::jsonb=${json(value)} FROM eb_private.portable_restore_rows WHERE stage_id=${target} AND entity='user-settings');`),
      ).toBe("0|0|t");
  });
  it("recomputes chart facts and mapped account variants during native validation", async () => {
    for (const corruption of [
      `payload=jsonb_set(payload,'{chart_preferences}',to_jsonb('{"version":2}'::text))`,
      `projected_payload=jsonb_set(projected_payload,'{chart_preferences}',payload->'chart_preferences')`,
    ])
      expect(
        await last(
          `${selected()}${prepare}SELECT ${step};${projectBudgets}UPDATE eb_private.portable_restore_rows SET ${corruption} WHERE stage_id=${target} AND entity='user-settings';${invalid(validate)}${current}`,
        ),
      ).toBe("0|1|t");
  });
  it("reauthorizes all selected sources and rolls back aliases after late expiry", async () => {
    expect(
      await last(`${selected()}${auth(2)}${refuse(`PERFORM ${map}`, "42501", "EB_DENIED")}${auth()}
      CREATE FUNCTION pg_temp.expire_chart_mapping() RETURNS trigger LANGUAGE plpgsql AS $late$ BEGIN
        UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=NEW.stage_id;RETURN NEW;END $late$;
      CREATE TRIGGER synthetic_chart_expiry AFTER INSERT ON eb_private.portable_restore_historical_ids FOR EACH ROW EXECUTE FUNCTION pg_temp.expire_chart_mapping();
      ${refuse(`PERFORM ${map}`, "55000", "EB_RECOVERY_FAILED")}
      SELECT (SELECT count(*) FROM eb_private.portable_restore_historical_ids),(SELECT bool_and(expires_at>clock_timestamp()) FROM eb_private.portable_restore_sessions);`),
    ).toBe("0|t");
  });
  it("keeps helpers private with hardened invoker functions", async () => {
    for (const signature of [
      "fn_chart_preferences_valid(jsonb)",
      "fn_chart_account_references(jsonb)",
      "fn_saved_view_account_references(jsonb,text)",
    ])
      expect(
        await database.sql(
          `SELECT NOT prosecdef,proconfig=ARRAY['search_path=pg_catalog'],has_function_privilege('anon',oid,'EXECUTE'),has_function_privilege('authenticated',oid,'EXECUTE'),has_function_privilege('service_role',oid,'EXECUTE') FROM pg_proc WHERE oid='eb_private.${signature}'::regprocedure;`,
        ),
      ).toBe("t|t|f|f|f");
  });
});

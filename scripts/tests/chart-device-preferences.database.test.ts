import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { preferencesSchema } from "../../packages/core/src/localization.js";
import { restoreStageResultSchema } from "../../packages/core/src/restore-staging.js";
import { chartPreferencesFixture } from "../../packages/core/tests/chart-preferences-fixture.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, fixture, id, json } from "./mutation-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";
import {
  account,
  invalid,
  runRestoreControl,
  settings,
  target,
} from "./portable-restore-fixture.js";
import {
  setup,
  personalStage,
  budgetStage,
} from "./restore-publication-fixture.js";

const live = {
  kind: "account",
  budgetId: budget,
  accountId: account.id,
} as const;
const removed = { ...live, accountId: id(25001) };
const chart = {
  ...chartPreferencesFixture(),
  accountBalance: { hiddenAccounts: [live, removed] },
  cashFlowBars: {
    hiddenAccounts: [live],
    showTrendLine: false,
    normalizeBarHeights: true,
  },
  category: {
    hiddenAccounts: [{ ...live, kind: "historical-account" as const }],
  },
  sankey: {
    ...chartPreferencesFixture().sankey,
    hiddenAccounts: [live, removed],
  },
};
const base = { language: "es", formatLocale: "es-MX", theme: "dark" };
const device = { ...base, chartPreferences: chart };
const stored = {
  ...settings,
  chart_preferences: JSON.stringify({ version: 1, period: "monthly" }),
};
const overlay = (value: unknown) =>
  `eb_private.fn_personal_export_device_settings(${json(stored)},${value === null ? "NULL" : json(value)})`;
const selected = setup({
  rows: {
    "user-settings": [
      { ...settings, chart_preferences: JSON.stringify(chart) },
    ],
  },
  budgetRows: { account: [account] },
});
const adoption = `public.fn_restore_stage(jsonb_build_object('operation','device-preferences','stageId',${target}))`;

describe("report device capture and explicit recovery adoption", () => {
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
    await database?.dispose();
  });
  const last = (sql: string) => runRestoreControl(database, sql);

  it("captures complete chart choices without changing live settings", async () => {
    expect(preferencesSchema.parse(device)).toEqual(device);
    const result = JSON.parse(
      await database.sql(`SELECT ${overlay(device)};`),
    ) as typeof stored;
    expect(JSON.parse(result.chart_preferences)).toEqual(chart);
    expect(result).toMatchObject({
      interface_language: "es",
      format_locale: "es-MX",
      appearance: "dark",
      planner_preferences: stored.planner_preferences,
    });
    expect(
      await database.sql(
        "SELECT bool_and(chart_preferences='{}'::jsonb) FROM public.user_settings;",
      ),
    ).toBe("t");
  });

  it("agrees on exact layout dimensions at integer and fractional boundaries", async () => {
    for (const [nodeWidthEm, columnSpacingEm, valid] of [
      [7, 10, true],
      [3.72, 6.72, true],
      [7.1, 10.11, true],
      [7.01, 10.1, true],
      [7.000000000000001, 10, false],
      [7.01, 10.009, false],
      [12.5, 6.25, false],
    ] as const) {
      const chartPreferences = {
        version: 1,
        sankey: { nodeWidthEm, columnSpacingEm },
      };
      const value = { ...base, chartPreferences };
      expect(preferencesSchema.safeParse(value).success).toBe(valid);
      if (valid) {
        const result = JSON.parse(
          await database.sql(`SELECT ${overlay(value)};`),
        ) as typeof stored;
        expect(JSON.parse(result.chart_preferences)).toEqual(chartPreferences);
      } else {
        expect(
          await last(
            `${refuse(`PERFORM ${overlay(value)}`, "22023", "EB_INVALID_INPUT")}SELECT true;`,
          ),
        ).toBe("t");
      }
    }
  });

  it("preserves old omitted choices and distinguishes an explicit reset", async () => {
    for (const value of [null, base]) {
      const result = JSON.parse(
        await database.sql(`SELECT ${overlay(value)};`),
      ) as typeof stored;
      expect(result.chart_preferences).toBe(stored.chart_preferences);
    }
    const cleared = JSON.parse(
      await database.sql(
        `SELECT ${overlay({ ...base, chartPreferences: {} })};`,
      ),
    ) as typeof stored;
    expect(cleared.chart_preferences).toBe("{}");
  });

  it("rejects malformed choices at both device boundaries, including exact decimal constraints", async () => {
    for (const chartPreferences of [
      null,
      [],
      { version: 2 },
      { version: 1, report: "receipt-area" },
      { version: 1, period: "forever" },
      { version: 1, legend: { width: 601 } },
      { version: 1, sankey: { nodeWidthEm: 12.5, columnSpacingEm: 15.49 } },
      { version: 1, sankey: { percentDecimals: 1.5 } },
      {
        version: 1,
        accountBalance: {
          hiddenAccounts: [live, { ...live, kind: "historical-account" }],
        },
      },
      {
        version: 1,
        accountBalance: {
          hiddenAccounts: [{ kind: "account", accountId: account.id }],
        },
      },
      { version: 1, authority: true },
    ]) {
      const value = { ...base, chartPreferences };
      expect(preferencesSchema.safeParse(value).success).toBe(false);
      expect(
        await last(
          `${refuse(`PERFORM ${overlay(value)}`, "22023", "EB_INVALID_INPUT")}SELECT true;`,
        ),
      ).toBe("t");
    }
    for (const raw of [
      '{"version":1,"sankey":{"percentDecimals":1.0000000000000000001}}',
      '{"version":1,"sankey":{"nodeWidthEm":12.5,"columnSpacingEm":15.4999999999999999999}}',
    ])
      expect(
        await last(
          `${refuse(`PERFORM eb_private.fn_personal_export_device_settings(${json(stored)},jsonb_set(${json(base)},'{chartPreferences}',(${json(raw)}#>>'{}')::jsonb))`, "22023", "EB_INVALID_INPUT")}SELECT true;`,
        ),
      ).toBe("t");
  });

  it("adopts projected live and missing account references while preserving intentionally inactive choices", async () => {
    const result = restoreStageResultSchema.parse(
      JSON.parse(
        (await last(
          `${selected}SET LOCAL ROLE authenticated;SELECT ${adoption};`,
        ))!,
      ),
    );
    if (result.operation !== "device-preferences" || !result.preferences)
      throw new Error("Expected adoption candidate");
    const saved = result.preferences.chartPreferences;
    if (!saved || !("version" in saved))
      throw new Error("Expected archived charts");
    const current = saved.accountBalance!.hiddenAccounts![0]!;
    const historical = saved.accountBalance!.hiddenAccounts![1]!;
    expect(current).toEqual({
      ...live,
      budgetId: expect.any(String),
      accountId: expect.any(String),
    });
    expect(historical).toEqual({
      ...removed,
      kind: "historical-account",
      budgetId: current.budgetId,
      accountId: expect.any(String),
    });
    expect(current.budgetId).not.toBe(budget);
    expect(current.accountId).not.toBe(account.id);
    expect(historical.accountId).not.toBe(removed.accountId);
    expect(historical.accountId).not.toBe(current.accountId);
    expect(saved).toEqual({
      ...chart,
      accountBalance: { hiddenAccounts: [current, historical] },
      cashFlowBars: { ...chart.cashFlowBars, hiddenAccounts: [current] },
      category: {
        hiddenAccounts: [{ ...current, kind: "historical-account" }],
      },
      sankey: { ...chart.sankey, hiddenAccounts: [current, historical] },
    });
    expect(
      await last(
        `${selected}SELECT (SELECT count(*) FROM public.accounts),(SELECT bool_and(chart_preferences='{}'::jsonb) FROM public.user_settings);`,
      ),
    ).toBe("0|t");
  });

  it("refuses corrupted chart candidates and incomplete selected projection", async () => {
    for (const value of [
      "{",
      null,
      [],
      {},
      JSON.stringify({ version: 2 }),
      JSON.stringify({
        version: 1,
        sankey: { nodeWidthEm: 12.5, columnSpacingEm: 15.49 },
      }),
    ])
      expect(
        await last(
          `${selected}UPDATE eb_private.portable_restore_rows SET projected_payload=jsonb_set(projected_payload,'{chart_preferences}',${json(value)}) WHERE stage_id=${personalStage} AND entity='user-settings';SET LOCAL ROLE authenticated;${invalid(adoption)}SELECT true;`,
        ),
      ).toBe("t");
    for (const corruption of [
      `UPDATE eb_private.portable_restore_rows SET projected_payload=projected_payload-'chart_preferences' WHERE stage_id=${personalStage} AND entity='user-settings';`,
      `UPDATE eb_private.portable_restore_sessions SET projection_offset=0 WHERE id=${budgetStage};`,
      `UPDATE eb_private.portable_restore_rows SET projected_payload=NULL,projected_key=NULL WHERE stage_id=${budgetStage} AND entity='account';`,
    ])
      expect(
        await last(
          `${selected}${corruption}SET LOCAL ROLE authenticated;${invalid(adoption)}SELECT true;`,
        ),
      ).toBe("t");
  });
});

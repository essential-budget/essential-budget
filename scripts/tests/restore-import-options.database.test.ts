import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { requireSavedBankImportOptions } from "../../packages/core/src/bank-import-options.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, fixture, id, json } from "./mutation-fixture.js";
import { seed, remember } from "./backup-snapshot-fixture.js";
import {
  captureStage,
  invalid,
  runRestoreControl,
  target,
} from "./portable-restore-fixture.js";
const batch = id(22000);
const csv = {
  version: 1,
  format: "csv",
  encoding: "utf-8",
  sourceLocale: "en-US",
  delimiter: ",",
  skipRows: 0,
  header: true,
  columns: {
    postedDate: 0,
    description: 1,
    amount: { kind: "signed", column: 2, positive: "debit" },
    balance: 3,
    reference: 4,
    sourceId: 4,
  },
  dates: { kind: "numeric", order: "MDY", twoDigitYearStart: 1970 },
  numbers: {
    decimalSeparator: ".",
    groupSeparator: ",",
    parenthesesNegative: true,
    trailingMinusNegative: true,
    currencyNotation: true,
  },
};
const context = (
  value: unknown,
  kind: string | null = "file",
  format: string | null = "csv",
) =>
  `eb_private.fn_bank_import_options_valid(${json(value)},${kind === null ? "NULL" : `'${kind}'`},${format === null ? "NULL" : `'${format}'`})`;
const graph = (options: unknown = csv, format = "csv") =>
  `INSERT INTO public.import_batches(id,budget_id,source_account_key,source_kind,source_format,currency,options) VALUES('${batch}','${budget}','synthetic-file','file','${format}','JPY',${json(options)});`;
const captured = `${remember}${captureStage}SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);SELECT eb_private.fn_portable_restore_history_map(${target});SELECT eb_private.fn_portable_restore_actor_map(${target});`;
const project = `eb_private.fn_portable_restore_project_budget_row(${target},'import-batch',${json([batch])})`;
const step = `eb_private.fn_portable_restore_project_step(${target},0)`;
const trial = `eb_private.fn_portable_restore_validate_financial(${target})`;
describe("retained explicit import interpretation during restore", () => {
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
  it("matches the shared contract across exact conventions, malformed nested values and omitted authority", async () => {
    const options = [
      csv,
      {},
      {
        ...csv,
        columns: {
          ...csv.columns,
          balance: null,
          amount: { kind: "split", debit: 2, credit: 3 },
        },
        dates: { kind: "iso" },
      },
      {
        ...csv,
        dates: {
          kind: "textual",
          language: "es",
          order: "YMD",
          twoDigitYearStart: null,
        },
        numbers: { ...csv.numbers, groupSeparator: "\u202f" },
      },
      {
        ...csv,
        dates: { kind: "numeric", order: "DMY", twoDigitYearStart: 9900 },
        numbers: { ...csv.numbers, groupSeparator: null },
      },
      null,
      [],
      { ...csv, secret: "private" },
      { ...csv, actorId: id(1) },
      { ...csv, sourceLocale: "credential=private" },
      { ...csv, encoding: null },
      { ...csv, version: 2 },
      { ...csv, delimiter: null },
      { ...csv, skipRows: 0.1 },
      { ...csv, header: null },
      { ...csv, columns: null },
      { ...csv, columns: { ...csv.columns, postedDate: null } },
      { ...csv, columns: { ...csv.columns, description: 0 } },
      { ...csv, columns: { ...csv.columns, amount: null } },
      {
        ...csv,
        columns: {
          ...csv.columns,
          amount: { kind: "signed", column: 2, positive: null },
        },
      },
      {
        ...csv,
        columns: {
          ...csv.columns,
          amount: { kind: "split", debit: 2, credit: 2 },
        },
      },
      { ...csv, columns: { ...csv.columns, balance: 2 } },
      { ...csv, columns: { ...csv.columns, sourceId: -1 } },
      { ...csv, dates: null },
      { ...csv, dates: { kind: "iso", language: "en" } },
      {
        ...csv,
        dates: { kind: "numeric", order: "MDY", twoDigitYearStart: 9901 },
      },
      {
        ...csv,
        dates: { kind: "numeric", order: null, twoDigitYearStart: 1970 },
      },
      {
        ...csv,
        dates: {
          kind: "textual",
          language: null,
          order: "DMY",
          twoDigitYearStart: null,
        },
      },
      { ...csv, numbers: null },
      { ...csv, numbers: { ...csv.numbers, groupSeparator: "." } },
      { ...csv, numbers: { ...csv.numbers, decimalSeparator: null } },
      { ...csv, numbers: { ...csv.numbers, groupSeparator: ":" } },
      { ...csv, numbers: { ...csv.numbers, parenthesesNegative: null } },
    ];
    for (const value of options) {
      let valid = true;
      try {
        requireSavedBankImportOptions("file", "csv", value);
      } catch {
        valid = false;
      }
      expect(await database.sql(`SELECT ${context(value)};`)).toBe(
        valid ? "t" : "f",
      );
    }
  });
  it("binds saved formats to their source and preserves truly unspecified options", async () => {
    for (const [kind, format, options] of [
      ["manual", null, {}],
      ["simplefin", null, {}],
      ["file", "csv", {}],
      ["file", "ofx", {}],
      [null, null, {}],
      ["other", null, {}],
      ["file", null, {}],
      ["manual", "csv", {}],
      ["file", "other", {}],
      ["manual", null, csv],
      ["file", "ofx", csv],
      ["simplefin", null, { token: "private" }],
    ] as const) {
      let valid = true;
      try {
        requireSavedBankImportOptions(kind, format, options);
      } catch {
        valid = false;
      }
      expect(
        await database.sql(`SELECT ${context(options, kind, format)};`),
      ).toBe(valid ? "t" : "f");
    }
    expect(
      await database.sql(
        "SELECT eb_private.fn_bank_import_options_valid(NULL,'file','csv');",
      ),
    ).toBe("f");
  });
  it("requires a named valid timezone for OFX/QFX interpretation without accepting endpoints", async () => {
    for (const format of ["ofx", "qfx"])
      for (const timeZone of [
        "UTC",
        "America/New_York",
        "US/Eastern",
        "Etc/GMT+2",
        "Unrecognized/Zone",
        "+01:00",
        "https://example.invalid",
        "utc",
        "",
      ]) {
        const value = { version: 1, format, encoding: "utf-16le", timeZone };
        let valid = true;
        try {
          requireSavedBankImportOptions("file", format, value);
        } catch {
          valid = false;
        }
        expect(
          await database.sql(`SELECT ${context(value, "file", format)};`),
        ).toBe(valid ? "t" : "f");
      }
  });
  it("rejects exact JSON counters which a floating-point decode could round into a safe integer", async () => {
    expect(
      await database.sql(
        `SELECT eb_private.fn_bank_import_options_valid(jsonb_set(${json(csv)},'{skipRows}','9007199254740991.1'),'file','csv');`,
      ),
    ).toBe("f");
    expect(
      await database.sql(
        `SELECT eb_private.fn_bank_import_options_valid(jsonb_set(${json(csv)},'{columns,reference}','9007199254740992'),'file','csv');`,
      ),
    ).toBe("f");
  });
  it("preserves explicit selected interpretation through projection and the rollback-only native trial", async () => {
    const output = await last(`${seed}${graph()}${captured}SELECT ${project};`);
    const projected = JSON.parse(output ?? "null") as Record<string, unknown>;
    expect(JSON.parse(String(projected.options))).toEqual(csv);
    expect(projected.id).not.toBe(batch);
    expect(
      await last(
        `${seed}${graph()}${captured}SELECT ${step};SELECT ${trial}->>'state';`,
      ),
    ).toBe("native-validated");
    expect(
      await last(
        `${seed}${graph({})}${captured}SELECT (${project}->>'options')::jsonb;`,
      ),
    ).toBe("{}");
  });
  it("rejects malformed or credential-bearing choices atomically while raw staging remains unchanged", async () => {
    for (const options of [
      { ...csv, secret: "synthetic-private" },
      { ...csv, columns: { ...csv.columns, balance: 2 } },
      { ...csv, format: "ofx" },
    ])
      expect(
        await last(`${seed}${graph(options)}${captured}${invalid(project)}${invalid(step)}SELECT
        (SELECT count(projected_payload) FROM eb_private.portable_restore_rows WHERE stage_id=${target}),
        (SELECT projection_offset FROM eb_private.portable_restore_sessions WHERE id=${target}),
        (SELECT (payload->>'options')::jsonb=${json(options)} FROM eb_private.portable_restore_rows WHERE stage_id=${target} AND entity='import-batch');`),
      ).toBe("0|0|t");
  });
  it("keeps lossless generic JSON capture separate from semantic publication eligibility", async () => {
    expect(
      await last(`${seed}${graph({})}UPDATE public.import_batches SET options='{"wide":9007199254740993,"decimal":0.1234567890123456789}' WHERE id='${batch}';${captured}
      ${invalid(project)}SELECT (payload->>'options')::jsonb=(SELECT options FROM public.import_batches WHERE id='${batch}')
      FROM eb_private.portable_restore_rows WHERE stage_id=${target} AND entity='import-batch';`),
    ).toBe("t");
  });
  it("rechecks source settings before native validation and preserves live data after tampering", async () => {
    expect(
      await last(`${seed}${graph()}${captured}SELECT ${step};UPDATE eb_private.portable_restore_rows
      SET payload=jsonb_set(payload,'{options}',to_jsonb((${json(csv)}||'{"secret":"synthetic-private"}'::jsonb)::text))
      WHERE stage_id=${target} AND entity='import-batch';${invalid(trial)}
      SELECT (SELECT options=${json(csv)} FROM public.import_batches WHERE id='${batch}'),(SELECT count(*) FROM public.budgets);`),
    ).toBe("t|1");
  });
  it("keeps the semantic helper inaccessible to clients and the service role", async () => {
    for (const role of ["anon", "authenticated", "service_role"])
      expect(
        await database.sql(
          `SELECT has_function_privilege('${role}','eb_private.fn_bank_import_options_valid(jsonb,text,text)','EXECUTE');`,
        ),
      ).toBe("f");
  });
});

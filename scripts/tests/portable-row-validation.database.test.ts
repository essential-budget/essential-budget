import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { verifyPortableSchemaInventory } from "../policy/portable-schema.js";
import { budget, fixture, id } from "./mutation-fixture.js";
import {
  seed,
  remember,
  accountSeed,
  imageSeed,
  refuse,
} from "./backup-snapshot-fixture.js";
const quote = (text: string) => "'" + text.replaceAll("'", "''") + "'";
const wire = (value: unknown) => quote(JSON.stringify(value));
const row = (entity: string, value: unknown, scope = "budget") =>
  `eb_private.fn_portable_row_validate(${quote(entity)},${quote(scope)},${wire(value)})`;
const account = {
  id: id(1000),
  budget_id: budget,
  bank_account_id: null,
  name: "Synthetic exact",
  description: null,
  icon_name: null,
  type: "checking",
  balance: "9007199254740991",
  sort_order: "1.00000000",
  version: "1",
  last_modified_by_attribution_id: null,
  last_modified_by: id(1),
  created_at: "2026-01-02T03:04:05.123456Z",
  updated_at: "2026-01-02T03:04:05.654321Z",
};
const rejected = (expression: string) =>
  refuse(`PERFORM ${expression}`, "22023", "EB_RECOVERY_INVALID");
describe("private lossless portable row validation", () => {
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
  it("binds every retained field, key and ownership classification to the actual schema inventory", async () => {
    const inventory: unknown = JSON.parse(
      readFileSync("supabase/portable-inventory.json", "utf8"),
    );
    const catalog: unknown = JSON.parse(
      await database.sql(readFileSync("supabase/catalog.sql", "utf8")),
    );
    const verified = verifyPortableSchemaInventory(inventory, catalog);
    const expected = Object.fromEntries(
      verified.tables.flatMap((table) =>
        table.scope === "excluded"
          ? []
          : [
              [
                table.entity,
                {
                  schema: table.schema,
                  table: table.table,
                  scope: table.scope,
                  columns: Object.fromEntries(
                    Object.entries(table.columns).filter(
                      ([column]) => !Object.hasOwn(table.omit, column),
                    ),
                  ),
                  key: table.key,
                  ownership: table.ownership,
                  attribution: table.attribution,
                },
              ],
            ],
      ),
    );
    expect(
      JSON.parse(
        await database.sql("SELECT eb_private.fn_portable_row_profile()"),
      ) as unknown,
    ).toEqual(expected);
    expect(Object.keys(expected)).toHaveLength(48);
  });
  it("validates actual immutable snapshot serializers without changing any wire values", async () => {
    const output =
      await database.sql(`BEGIN; ${seed} ${accountSeed} ${imageSeed} ${remember}
      SELECT bool_and(eb_private.fn_portable_row_validate(entity,'budget',payload)=payload::jsonb)
        FROM eb_private.backup_snapshot_rows;
      ROLLBACK;`);
    const lines = output.split("\n");
    expect(lines.slice(-2)).toEqual(["t", "ROLLBACK"]);
    const receipt = lines.find((line) => line.startsWith('{"state":'));
    expect(receipt).toBeDefined();
    expect(JSON.parse(receipt!) as unknown).toMatchObject({
      state: "snapshot-ready",
      rowCount: 4,
      imageCount: 1,
    });
    const actual: unknown = JSON.parse(
      await database.sql(`SELECT ${row("account", account)}`),
    );
    expect(actual).toEqual(account);
    expect(
      await database.sql(
        `SELECT ${row("budget-guard", { budget_id: budget, currency_locked: true })}`,
      ),
    ).toContain('"currency_locked": true');
  });
  it("sanitizes native domain rejections while preserving actual constraint refusal", async () => {
    const expression = row("account", { ...account, version: "0" });
    const output =
      await database.sql(`CREATE FUNCTION pg_temp.portable_error_code() RETURNS text
      LANGUAGE plpgsql AS $probe$ BEGIN PERFORM ${expression}; RETURN 'accepted';
      EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE; END; $probe$;
      SELECT pg_temp.portable_error_code();`);
    expect(output.split("\n").at(-1)).toBe("22023");
  });
  it("preserves maximum safe integers, numeric scale and microsecond timestamps exactly", async () => {
    expect(
      JSON.parse(
        await database.sql(
          `SELECT ${row("account", { ...account, balance: "-9007199254740991", sort_order: "0." + "0".repeat(59) + "1" })}`,
        ),
      ) as unknown,
    ).toEqual({
      ...account,
      balance: "-9007199254740991",
      sort_order: "0." + "0".repeat(59) + "1",
    });
    for (const patch of [
      { balance: 100 },
      { balance: "9007199254740992" },
      { balance: "-9007199254740992" },
      { balance: "+1" },
      { balance: "01" },
      { balance: "-0" },
      { balance: "1.0" },
      { version: "0" },
      { sort_order: "NaN" },
      { sort_order: "1e2" },
      { sort_order: "0." + "0".repeat(60) + "1" },
      { created_at: "2026-01-02T03:04:05.123Z" },
      { created_at: "2026-02-30T03:04:05.123456Z" },
      { updated_at: "2026-01-02T03:04:05.123456+00:00" },
    ])
      await database.sql(rejected(row("account", { ...account, ...patch })));
  });
  it("rejects omitted, extra, secret, duplicate and escaped duplicate fields before normalization", async () => {
    const { balance: omitted, ...missing } = account;
    expect(omitted).toBe("9007199254740991");
    for (const value of [
      missing,
      { ...account, secret_ref: id(4) },
      { ...account, extra: true },
      [],
      null,
      "not an object",
    ])
      await database.sql(rejected(row("account", value)));
    const source = JSON.stringify(account);
    for (const duplicate of ['"balance":"0",', '"bal\\u0061nce":"0",'])
      await database.sql(
        rejected(
          `eb_private.fn_portable_row_validate('account','budget',${quote("{" + duplicate + source.slice(1))})`,
        ),
      );
    await database.sql(
      rejected(`eb_private.fn_portable_row_validate('account','budget','{')`),
    );
    await database.sql(
      rejected("eb_private.fn_portable_row_validate('account','budget',NULL)"),
    );
  });
  it("rejects unsupported entities and wrong content scopes without granting ownership", async () => {
    for (const entity of [
      "foreign",
      "users",
      "foreign-attribution",
      "account; DROP TABLE public.accounts;",
    ])
      await database.sql(rejected(row(entity, account)));
    for (const scope of ["personal-assets", "personal", "foreign", ""])
      await database.sql(rejected(row("account", account, scope)));
    await database.sql(
      rejected("eb_private.fn_portable_row_validate(NULL,'budget','{}')"),
    );
    await database.sql(
      rejected("eb_private.fn_portable_row_validate('account',NULL,'{}')"),
    );
  });
  it("validates independent scalar boundaries using original JSON spelling", async () => {
    const valid: [string, string][] = [
      ["bool", "true"],
      ["bool", "false"],
      ["text?", "null"],
      ["text", '"á🌲"'],
      ["int2", "-32768"],
      ["int2", "32767"],
      ["int4", "-2147483648"],
      ["int4", "2147483647"],
      ["int8", '"-9007199254740991"'],
      ["int8", '"9007199254740991"'],
      ["numeric", '"0.00000000"'],
      ["numeric", '"-1.2300"'],
      ["uuid", JSON.stringify(id(1))],
      ["uuid", '"00000000-0000-0000-0000-000000000000"'],
      ["date", '"2024-02-29"'],
      ["date", '"0001-01-01"'],
      ["timestamptz", '"2026-01-02T03:04:05.000001Z"'],
      [
        "jsonb",
        JSON.stringify(
          '{"wide":9007199254740993,"decimal":0.12345678901234567890}',
        ),
      ],
      ["int2[]", "[]"],
      ["int2[]", "[1,null,2]"],
      ["text[]", '[["a","b"],["c","d"]]'],
      ["int2[]", "[[[[[[1]]]]]]"],
    ];
    const invalid: [string, string][] = [
      ["bool", '"true"'],
      ["text", "null"],
      ["text", '"\\u0000"'],
      ["text", '"\\ud800"'],
      ["text", "{}"],
      ["text", "{"],
      ["int2", "32768"],
      ["int4", "2147483648"],
      ["int4", "1.0"],
      ["int4", "1e0"],
      ["int4", "-0"],
      ["int8", "1"],
      ["numeric", '"-0.000"'],
      ["numeric", '"Infinity"'],
      ["numeric", '"01.2"'],
      ["uuid", '"00000000-0000-9000-8000-000000000001"'],
      ["uuid", '"AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA"'],
      ["date", '"2025-02-29"'],
      ["date", '"0000-01-01"'],
      ["date", '"2026-1-01"'],
      ["timestamptz", '"2026-01-02T03:04:60.000000Z"'],
      ["jsonb", '"{"'],
      ["int2[]", "[1,32768]"],
      ["int2[]", "1"],
      ["int2[]", "[[[[[[[1]]]]]]]"],
      ["unsupported?", "null"],
      ["tsvector", '"synthetic"'],
    ];
    for (const [expected, cases] of [
      ["t", valid],
      ["f", invalid],
    ] as const)
      for (const [kind, input] of cases)
        expect(
          await database.sql(
            `SELECT eb_private.fn_portable_scalar_valid(${quote(kind)},${quote(input)})`,
          ),
          kind + " " + input,
        ).toBe(expected);
    expect(
      await database.sql(
        "SELECT eb_private.fn_portable_scalar_valid('text',NULL),eb_private.fn_portable_scalar_valid(NULL,'null'),eb_private.fn_portable_scalar_valid('text','null',-1)",
      ),
    ).toBe("f|f|f");
  });
  it("parses JSON field strings in PostgreSQL without JavaScript precision loss", async () => {
    const input = {
      id: id(1001),
      budget_id: budget,
      flow_id: id(1003),
      schedule_id: id(1002),
      position: "1",
      patch: '{"wide":9007199254740993,"exact":0.12345678901234567890}',
      created_at: account.created_at,
      updated_at: account.updated_at,
      version: "1",
    };
    expect(
      JSON.parse(
        await database.sql(`SELECT ${row("occurrence-change", input)}`),
      ) as unknown,
    ).toEqual(input);
    expect(
      await database.sql(`SELECT (${row("occurrence-change", input)}->>'patch')::jsonb->>'wide',
      (${row("occurrence-change", input)}->>'patch')::jsonb->>'exact'`),
    ).toBe("9007199254740993|0.12345678901234567890");
    for (const patch of ["{", { wide: "9007199254740993" }, null])
      await database.sql(
        rejected(row("occurrence-change", { ...input, patch })),
      );
  });
  it("preserves native array values while refusing jagged shapes and wrong scalar elements", async () => {
    const input = {
      id: id(1010),
      owner_user_id: id(1),
      icon_set_id: id(1011),
      base_icon_id: null,
      key: "synthetic",
      name: null,
      description: null,
      object_id: null,
      is_hidden: false,
      is_addition: false,
      category: null,
      tags: [
        ["a", "b"],
        ["c", "d"],
      ],
      created_at: account.created_at,
      updated_at: account.updated_at,
      version: "1",
    };
    expect(
      JSON.parse(
        await database.sql(
          `SELECT ${row("user-icon-override", input, "personal-assets")}`,
        ),
      ) as unknown,
    ).toEqual(input);
    for (const tags of [[["a"], ["b", "c"]], [1], { a: "b" }])
      await database.sql(
        rejected(
          row("user-icon-override", { ...input, tags }, "personal-assets"),
        ),
      );
    const preference = { user_id: id(1), kind: "system", enabled: true };
    expect(
      JSON.parse(
        await database.sql(
          `SELECT ${row("notification-kind-preferences", preference, "personal-assets")}`,
        ),
      ) as unknown,
    ).toEqual(preference);
    await database.sql(
      rejected(row("notification-kind-preferences", preference)),
    );
    await database.sql(
      rejected(
        row(
          "notification-kind-preferences",
          { ...preference, kind: "synthetic" },
          "personal-assets",
        ),
      ),
    );
  });
  it("validates a captured record larger than one browser processing unit without returning its contents to the test client", async () => {
    const output = await database.sql(`BEGIN; ${seed}
      INSERT INTO public.import_batches(budget_id,source_account_key,source_kind,currency,options)
        VALUES('${budget}','synthetic-large','manual','JPY',jsonb_build_object('value',repeat('x',5*1024*1024)));
      ${remember}
      SELECT length((eb_private.fn_portable_row_validate(entity,'budget',payload)->>'options')::jsonb->>'value')
        FROM eb_private.backup_snapshot_rows WHERE entity='import-batch';
      ROLLBACK;`);
    expect(output.split("\n").slice(-2)).toEqual([
      String(5 * 1024 * 1024),
      "ROLLBACK",
    ]);
    expect(
      await database.sql("SELECT count(*) FROM public.import_batches"),
    ).toBe("0");
  });
  it("keeps all helpers private and non-definer under a hardened search path", async () => {
    expect(
      await database.sql(`SELECT count(*),bool_and(NOT p.prosecdef),bool_and(p.proconfig @> ARRAY['search_path=pg_catalog'])
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='eb_private' AND p.proname IN ('fn_portable_row_profile','fn_portable_scalar_valid','fn_portable_row_validate')`),
    ).toBe("3|t|t");
    for (const role of ["anon", "authenticated", "service_role"])
      expect(
        await database.sql(
          `SELECT bool_or(has_function_privilege(${quote(role)},p.oid,'EXECUTE')) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='eb_private' AND p.proname IN ('fn_portable_row_profile','fn_portable_scalar_valid','fn_portable_row_validate')`,
        ),
      ).toBe("f");
  });
});

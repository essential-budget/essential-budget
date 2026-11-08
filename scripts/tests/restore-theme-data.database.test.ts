import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  appearanceColorSchema,
  namedAppearanceColors,
} from "../../packages/core/src/appearance-values.js";
import {
  themeDataSchema,
  themeStylePresetSchema,
} from "../../packages/core/src/theme-data.js";
import { themeDataFixture } from "../../packages/core/tests/theme-data-fixture.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture, id, json } from "./mutation-fixture.js";
import { refuse } from "./backup-snapshot-fixture.js";
import {
  auth,
  invalid,
  runRestoreControl,
  stage,
  target,
  theme,
} from "./portable-restore-fixture.js";

const selected = (rows: Record<string, unknown>[] = [theme]) =>
  `${stage({ "user-theme": rows }, true)}SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);`;
const project = `eb_private.fn_portable_restore_project_personal_row(${target},'user-theme',${json([theme.id])})`;
const step = `eb_private.fn_portable_restore_project_step(${target},0)`;
const validate = `eb_private.fn_portable_restore_validate_projected_selection(${target})`;
const current = `SELECT (SELECT count(*) FROM public.user_themes),(SELECT count(*) FROM public.users),(SELECT count(*) FROM public.budget_access),(SELECT count(*) FROM pg_class WHERE relnamespace=pg_my_temp_schema() AND (relname LIKE 'portable_projected_%' OR relname LIKE 'portable_native_%'));`;

describe("retained theme appearance and exact native values", () => {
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
  it("agrees on all named colors, hex lengths, exact functional values and invalid CSS", async () => {
    const values = [
      ...namedAppearanceColors.flatMap((name) => [
        name,
        ` \t${name.toUpperCase()}\r\n`,
      ]),
      "#123",
      "#1234",
      "#123456",
      "#12345678",
      "#12345",
      "#1234567",
      "#123456789",
      "#GGG",
      "#abc\nx",
      null,
      {},
      [],
      "",
      "constructor",
      "__proto__",
      "blacK",
      "İNDIGO",
      "rgb(0,255,1)",
      "rgba(0,0,0)",
      "rgb(100%,0%,10%,.5)",
      "rgb(256,0,0)",
      "rgb(101%,0%,0%)",
      "rgb(10%,0,0)",
      "rgb(0,0,0,0,0)",
      "rgb()",
      "rgb(0 0 0)",
      "rgba(0,0,0,.)",
      "rgba(0,0,0,1.)",
      "rgba(0,0,0,.1.2)",
      "rgba(0,0,0,1.00000000000000000001)",
      "rgba(0,0,0,100.000000000000000001%)",
      "rgba(0,0,0,0.12345678901234567890)",
      "hsl(360,100%,0%)",
      "hsl(360.000000000000000001,0%,0%)",
      "hsl(0,100.000000000000000001%,0%)",
      "hsla(0,0%,100%,100%)",
      "hsl(0,0%,0%,.5)",
      "hsl(0,0%,0%,101%)",
      "hsl(0,0%,0%,1..2)",
      "hsl(0%,0%,0%)",
      "hsl(0,0,0%)",
      "hsl(0,0%,0)",
      "hsl(0,0%,.5%)",
      "var(--color)",
      "url(https://example.invalid/)",
      "red;body{}",
      "rgb(0,0,0)\nx",
    ];
    expect(
      JSON.parse(
        await database.sql(
          `SELECT jsonb_agg(eb_private.fn_appearance_color_valid(value) ORDER BY position) FROM jsonb_array_elements(${json(values)}) WITH ORDINALITY v(value,position);`,
        ),
      ),
    ).toEqual(
      values.map((value) => appearanceColorSchema.safeParse(value).success),
    );
    expect(
      await database.sql(
        "SELECT eb_private.fn_appearance_color_valid(NULL),eb_private.fn_theme_data_valid(NULL);",
      ),
    ).toBe("f|f");
  });
  it("agrees on whitespace while refusing font newlines and declaration escapes", async () => {
    const codes = [
      9,
      10,
      11,
      12,
      13,
      32,
      160,
      5760,
      ...Array.from({ length: 11 }, (_, n) => 8192 + n),
      8232,
      8233,
      8239,
      8287,
      12288,
      65279,
      133,
      8203,
    ];
    const values = codes.flatMap((code) => {
      const space = String.fromCodePoint(code);
      return [`${space}RED${space}`, `rgb(${space}0${space},0,0)`];
    });
    expect(
      JSON.parse(
        await database.sql(
          `SELECT jsonb_agg(eb_private.fn_appearance_color_valid(value) ORDER BY position) FROM jsonb_array_elements(${json(values)}) WITH ORDINALITY v(value,position);`,
        ),
      ),
    ).toEqual(
      values.map((value) => appearanceColorSchema.safeParse(value).success),
    );
    const themes = [
      "Open Sans",
      "system-ui",
      "a".repeat(50),
      "a".repeat(51),
      "",
      " ",
      "A\n",
      "A\r\n",
      "A;",
      "A'",
      'A"',
      "A\\",
      "A{}",
      "A()",
      "A<>",
      "A\t",
      "á",
      "🌲",
    ].map((font) => {
      const value = themeDataFixture();
      value.dark.typography.body = font;
      return value;
    });
    expect(
      JSON.parse(
        await database.sql(
          `SELECT jsonb_agg(eb_private.fn_theme_data_valid(value) ORDER BY position) FROM jsonb_array_elements(${json(themes)}) WITH ORDINALITY v(value,position);`,
        ),
      ),
    ).toEqual(themes.map((value) => themeDataSchema.safeParse(value).success));
  });
  it("agrees on complete variants, optional values, malformed shapes and all required colors", async () => {
    const value = themeDataFixture();
    const full = themeDataFixture();
    Object.assign(full.dark.colors, {
      disabled: "gray",
      disabledContrast: "white",
      income: "green",
      palette: Array<string>(12).fill("#abcd"),
    });
    Object.assign(full.dark.typography, {
      headingSize: 75,
      bodySize: 125,
      headingWeight: 100.125,
      bodyWeight: 900,
    });
    Object.assign(full.light.grid, {
      row: "red",
      rowBorder: "black",
      col: "transparent",
      colBorder: "blue",
    });
    const values: unknown[] = [
      value,
      full,
      null,
      [],
      {},
      { ...value, version: "1" },
      { ...value, version: 2 },
      { ...value, dark: null },
      { ...value, extra: true },
    ];
    for (const part of ["colors", "typography", "grid"] as const)
      values.push(
        { ...value, light: { ...value.light, [part]: null } },
        {
          ...value,
          dark: { ...value.dark, [part]: { ...value.dark[part], extra: "x" } },
        },
      );
    for (const key of Object.keys(value.light.colors))
      values.push({
        ...value,
        light: {
          ...value.light,
          colors: { ...value.light.colors, [key]: null },
        },
      });
    for (const palette of [
      null,
      Array<string>(7).fill("red"),
      Array<string>(8).fill("red"),
      Array<string>(13).fill("red"),
      [...Array<string>(7).fill("red"), "var(--color)"],
    ])
      values.push({
        ...value,
        light: { ...value.light, colors: { ...value.light.colors, palette } },
      });
    for (const [key, minimum, maximum] of [
      ["headingSize", 75, 125],
      ["bodySize", 75, 125],
      ["headingWeight", 100, 900],
      ["bodyWeight", 100, 900],
    ] as const)
      for (const n of [
        null,
        String(minimum),
        minimum - 0.1,
        minimum,
        minimum + 0.125,
        maximum,
        maximum + 0.1,
      ])
        values.push({
          ...value,
          dark: {
            ...value.dark,
            typography: { ...value.dark.typography, [key]: n },
          },
        });
    expect(
      JSON.parse(
        await database.sql(
          `SELECT jsonb_agg(eb_private.fn_theme_data_valid(value) ORDER BY position) FROM jsonb_array_elements(${json(values)}) WITH ORDINALITY v(value,position);`,
        ),
      ),
    ).toEqual(values.map((item) => themeDataSchema.safeParse(item).success));
    expect(
      await database.sql(
        `SELECT eb_private.fn_theme_data_valid(jsonb_set(${json(value)},'{light,typography,headingSize}','125.000000000000000001')),eb_private.fn_theme_data_valid(jsonb_set(${json(value)},'{dark,typography,bodyWeight}','99.999999999999999999'));`,
      ),
    ).toBe("f|f");
  });
  it("retains nullable and all twenty recognized presets and rejects unsupported choices", async () => {
    for (const preset of [null, ...themeStylePresetSchema.options])
      expect(
        await last(
          `${selected([{ ...theme, style_preset: preset }])}SELECT ${project}->'style_preset'=${json(preset)};`,
        ),
      ).toBe("t");
    for (const preset of ["", "CLASSIC", "classic ", "custom", "<style>"])
      expect(
        await last(
          `${selected([{ ...theme, style_preset: preset }])}${invalid(step)}SELECT count(projected_payload) FROM eb_private.portable_restore_rows;`,
        ),
      ).toBe("0");
  });
  it("preserves exact eligible theme decimals and inert prompt JSON through actual native constraints", async () => {
    const value = themeDataFixture();
    value.light.typography.bodyWeight = 100.125;
    const exact = JSON.stringify(value).replace(
      '"bodyWeight":100.125',
      '"bodyWeight":100.12345678901234567890',
    );
    const prompts =
      '{"original":90071992547409931234567890,"note":"<em>inert</em>"}';
    const constraint = `ALTER TABLE public.user_themes ADD CONSTRAINT synthetic_theme_exact CHECK(theme_data#>'{light,typography,bodyWeight}'='100.12345678901234567890'::jsonb AND prompts->'original'='90071992547409931234567890'::jsonb);`;
    expect(
      await last(
        `${constraint}${selected([{ ...theme, theme_data: exact, prompts }])}SELECT ${step};SELECT ${validate}->>'sourceRows',${project}->>'theme_data'=${json(exact)}#>>'{}',${project}->>'prompts'=${json(prompts)}#>>'{}';`,
      ),
    ).toBe("2|t|t");
    const rounded = JSON.stringify(JSON.parse(exact));
    expect(rounded).not.toBe(exact);
    expect(
      await last(
        `${selected([{ ...theme, theme_data: rounded, prompts }])}SELECT ${step};${constraint}${invalid(validate)}${current}`,
      ),
    ).toBe("0|6|4|0");
  });
  it("retains arbitrary original JSON losslessly but refuses semantically ineligible themes", async () => {
    const raw = '{"wide":9007199254740993,"exact":0.12345678901234567890}';
    expect(
      await last(
        `${selected([{ ...theme, theme_data: raw }])}${invalid(step)}SELECT (SELECT count(projected_payload) FROM eb_private.portable_restore_rows),payload->>'theme_data'=${json(raw)}#>>'{}' FROM eb_private.portable_restore_rows WHERE entity='user-theme';`,
      ),
    ).toBe("0|t");
  });
  it("replays complete batches and leaves current assets/settings unchanged", async () => {
    expect(
      await last(
        `${selected()}SELECT set_config('synthetic.theme_receipt',${step}::text,true);SELECT ${step}=current_setting('synthetic.theme_receipt')::jsonb,${validate}->>'sourceRows';`,
      ),
    ).toBe("t|2");
    expect(
      await last(`${selected()}SELECT ${step};SELECT ${validate};${current}`),
    ).toBe("0|6|4|0");
  });
  it("rolls back a later malicious theme without publishing any earlier row", async () => {
    const value = themeDataFixture();
    value.dark.typography.body =
      'Font";background:url(https://example.invalid/)';
    expect(
      await last(
        `${selected([theme, { ...theme, id: id(29800), theme_data: JSON.stringify(value) }])}${invalid(step)}SELECT (SELECT count(projected_payload) FROM eb_private.portable_restore_rows),(SELECT projection_offset FROM eb_private.portable_restore_sessions WHERE id=${target});`,
      ),
    ).toBe("0|0");
  });
  it("recomputes raw and projected theme validity before native acceptance", async () => {
    for (const column of ["payload", "projected_payload"])
      expect(
        await last(
          `${selected()}SELECT ${step};UPDATE eb_private.portable_restore_rows SET ${column}=jsonb_set(${column},'{theme_data}',to_jsonb('{"version":2}'::text)) WHERE stage_id=${target} AND entity='user-theme';${invalid(validate)}${current}`,
        ),
      ).toBe("0|6|4|0");
  });
  it("refuses foreign actors and rolls back late expiry", async () => {
    expect(
      await last(`${selected()}${auth(2)}${refuse(`PERFORM ${project}`, "42501", "EB_DENIED")}${auth()}
      CREATE FUNCTION pg_temp.expire_theme_projection() RETURNS trigger LANGUAGE plpgsql AS $late$ BEGIN UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=NEW.stage_id;RETURN NEW;END $late$;
      CREATE TRIGGER synthetic_theme_expiry AFTER UPDATE OF projected_payload ON eb_private.portable_restore_rows FOR EACH ROW EXECUTE FUNCTION pg_temp.expire_theme_projection();
      ${refuse(`PERFORM ${step}`, "55000", "EB_RECOVERY_FAILED")}
      SELECT (SELECT count(projected_payload) FROM eb_private.portable_restore_rows),(SELECT bool_and(expires_at>clock_timestamp()) FROM eb_private.portable_restore_sessions);`),
    ).toBe("0|t");
  });
  it("keeps both immutable validators private and hardened", async () => {
    for (const name of ["fn_appearance_color_valid", "fn_theme_data_valid"])
      expect(
        await database.sql(
          `SELECT NOT prosecdef,provolatile='i',proconfig=ARRAY['search_path=pg_catalog'],has_function_privilege('anon',oid,'EXECUTE'),has_function_privilege('authenticated',oid,'EXECUTE'),has_function_privilege('service_role',oid,'EXECUTE') FROM pg_proc WHERE oid='eb_private.${name}(jsonb)'::regprocedure;`,
        ),
      ).toBe("t|t|t|f|f|f");
  });
});

import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { portableSchemaInventorySchema } from "../policy/portable-schema.js";
import { budget, fixture, id, json } from "./mutation-fixture.js";
import {
  accountSeed,
  seed,
  remember,
  refuse,
} from "./backup-snapshot-fixture.js";
import {
  account,
  append,
  auth,
  begin,
  encodedRow,
  invalid,
  manifest,
  runRestoreControl,
  target,
} from "./portable-restore-fixture.js";

const budgetRow = {
  id: budget,
  name: "Synthetic source",
  currency: "JPY",
  receipts_first: false,
  share_details_visible_to_all: false,
  is_ai_generated: false,
  theme_id: null,
  icon_set_id: null,
  created_at: account.created_at,
  updated_at: account.updated_at,
  version: "1",
};
const settings = {
  user_id: id(1),
  interface_language: "en",
  format_locale: "en-US",
  timezone: "UTC",
  appearance: "device",
  search_language: "english",
  last_selected_budget_id: null,
  date_format: "locale",
  single_tap_edit: false,
  theme_id: null,
  icon_set_id: null,
  planner_preferences: "{}",
  chart_preferences: "{}",
  provider_preferences: "{}",
  planner_header_type: 0,
  max_events_per_day: null,
  ai_enabled: false,
  ai_reasoning_level: "low",
  welcome_complete: false,
  updated_at: account.updated_at,
  version: "1",
  display_preferences: "{}",
};
const theme = {
  id: id(3000),
  owner_user_id: id(1),
  name: "Synthetic theme",
  description: null,
  theme_data: '{"wide":9007199254740993,"exact":0.12345678901234567890}',
  prompts: "null",
  style_preset: null,
  is_ai_generated: false,
  search_language: "english",
  search_text: "",
  created_at: account.created_at,
  updated_at: account.updated_at,
  version: "1",
};
const category = {
  id: id(3001),
  budget_id: budget,
  parent_id: null,
  type: "expense",
  name: "Synthetic category",
  description: null,
  icon_name: null,
  sort_order: "1",
  created_at: account.created_at,
  updated_at: account.updated_at,
  version: "1",
};
const product = {
  id: id(3002),
  owner_user_id: null,
  budget_id: budget,
  gtin: "00000000000017",
  gtin_provenance: "typed",
  name: null,
  name_provenance: null,
  size_quantity: null,
  size_unit: null,
  pack_count: null,
  size_provenance: null,
  photo_id: null,
  photo_provenance: null,
  created_at: account.created_at,
  updated_at: account.updated_at,
  version: "1",
};
const pairing = {
  id: id(3003),
  owner_user_id: null,
  budget_id: budget,
  merchant_key: "synthetic",
  abbreviation: "item",
  gtin: product.gtin,
  provenance: "typed",
  created_at: account.created_at,
  updated_at: account.updated_at,
  version: "1",
};
const stage = (
  rows: Record<string, unknown[]> = {},
  personal = false,
  requestId = id(3100),
) => {
  const records: Record<string, unknown[]> = personal
    ? { "user-settings": [settings], ...rows }
    : {
        budget: [budgetRow],
        "budget-guard": [{ budget_id: budget, currency_locked: false }],
        ...rows,
      };
  const root = manifest(
    Object.fromEntries(
      Object.entries(records).map(([kind, values]) => [kind, values.length]),
    ),
    personal,
  );
  let sql = `SELECT set_config('synthetic.restore',(${begin(root, requestId)}->>'stageId'),true);`;
  for (const [kind, values] of Object.entries(records)) {
    let offset = 0;
    for (const value of values) {
      const bytes = encodedRow(value);
      sql += `SELECT ${append(kind, offset, bytes)};`;
      offset += bytes.length;
    }
  }
  return sql + `SELECT eb_private.fn_portable_restore_rows_finish(${target});`;
};
const validate = (selection = `ARRAY[${target}]`) =>
  `eb_private.fn_portable_restore_validate(${target},${selection})`;
const missing = (expression: string) =>
  refuse(`PERFORM ${expression}`, "23503", "EB_DEPENDENCY_CONFLICT");
const noCopies =
  "SELECT count(*) FROM pg_class WHERE relnamespace=pg_my_temp_schema() AND relname LIKE 'portable_check_%';";
const referenceFields = {
  name: z.string(),
  sourceColumns: z.array(z.string()),
  targetSchema: z.string(),
  targetTable: z.string(),
  targetColumns: z.array(z.string()),
  match: z.literal("s"),
};
const profileSchema = z.array(
  z.strictObject({
    ...referenceFields,
    source: z.string(),
    target: z.string(),
    mode: z.enum([
      "retained",
      "ownership",
      "attribution",
      "inert-invitation",
      "currency",
      "budget-selection",
    ]),
  }),
);

describe("native portable constraints and selected source references", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest: migrations, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(migrations, "hosted", sources));
    await database.sql(fixture);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  const last = (sql: string) => runRestoreControl(database, sql);

  it("binds all 127 retained foreign keys to actual columns and explicit identity dispositions", async () => {
    const inventory = portableSchemaInventorySchema.parse(
      JSON.parse(readFileSync("supabase/portable-inventory.json", "utf8")),
    );
    const tables = new Map(
      inventory.tables.map((table) => [
        table.schema + "." + table.table,
        table,
      ]),
    );
    const retained = inventory.tables.filter(
      (table) => table.scope !== "excluded",
    );
    const sources = new Map<string, (typeof retained)[number]>(
      retained.map((table) => [table.entity, table]),
    );
    const actualSchema = z.array(
      z.strictObject({
        ...referenceFields,
        sourceSchema: z.string(),
        sourceTable: z.string(),
      }),
    );
    const actual = actualSchema.parse(
      JSON.parse(
        await database.sql(`SELECT jsonb_agg(jsonb_build_object(
      'sourceSchema',ns.nspname,'sourceTable',s.relname,'name',c.conname,'targetSchema',nt.nspname,'targetTable',t.relname,'match',c.confmatchtype,
      'sourceColumns',(SELECT jsonb_agg(a.attname ORDER BY k.ord) FROM unnest(c.conkey) WITH ORDINALITY k(num,ord) JOIN pg_attribute a ON a.attrelid=s.oid AND a.attnum=k.num),
      'targetColumns',(SELECT jsonb_agg(a.attname ORDER BY k.ord) FROM unnest(c.confkey) WITH ORDINALITY k(num,ord) JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=k.num))
      ORDER BY ns.nspname,s.relname,c.conname)
      FROM pg_constraint c JOIN pg_class s ON s.oid=c.conrelid JOIN pg_namespace ns ON ns.oid=s.relnamespace
      JOIN pg_class t ON t.oid=c.confrelid JOIN pg_namespace nt ON nt.oid=t.relnamespace
      WHERE c.contype='f' AND ns.nspname IN ('public','eb_private')`),
      ),
    );
    const expected = actual
      .flatMap((reference) => {
        const source = tables.get(
          reference.sourceSchema + "." + reference.sourceTable,
        )!;
        return source.scope === "excluded"
          ? []
          : [
              {
                source: source.entity,
                name: reference.name,
                sourceColumns: reference.sourceColumns,
                targetSchema: reference.targetSchema,
                targetTable: reference.targetTable,
                targetColumns: reference.targetColumns,
                match: reference.match,
              },
            ];
      })
      .sort(
        (a, b) =>
          a.source.localeCompare(b.source) || a.name.localeCompare(b.name),
      );
    const profile = profileSchema.parse(
      JSON.parse(
        await database.sql("SELECT eb_private.fn_portable_reference_profile()"),
      ),
    );
    expect(
      profile.map((reference) => ({
        source: reference.source,
        name: reference.name,
        sourceColumns: reference.sourceColumns,
        targetSchema: reference.targetSchema,
        targetTable: reference.targetTable,
        targetColumns: reference.targetColumns,
        match: reference.match,
      })),
    ).toEqual(expected);
    expect(profile).toHaveLength(127);
    const alternate: string[] = [];
    for (const reference of profile) {
      const source = sources.get(reference.source)!;
      expect(
        reference.sourceColumns.every(
          (column) =>
            Object.hasOwn(source.columns, column) &&
            !Object.hasOwn(source.omit, column),
        ),
      ).toBe(true);
      const destination = tables.get(
        reference.targetSchema + "." + reference.targetTable,
      )!;
      if (destination.scope !== "excluded") {
        expect(reference).toMatchObject({
          mode: "retained",
          target: destination.entity,
        });
        for (const [index, column] of reference.sourceColumns.entries()) {
          const type = source.columns[column]!.replace("?", "");
          expect(["text", "uuid", "int8"]).toContain(type);
          expect(
            destination.columns[reference.targetColumns[index]!]!.replace(
              "?",
              "",
            ),
          ).toBe(type);
        }
        if (
          !destination.key.every((key) => reference.targetColumns.includes(key))
        )
          alternate.push(reference.name);
      } else if (reference.targetTable === "users") {
        expect(reference.sourceColumns).toHaveLength(1);
        const column = reference.sourceColumns[0]!;
        expect(reference.mode).toBe(
          source.ownership.includes(column) ? "ownership" : "attribution",
        );
        expect([...source.ownership, ...source.attribution]).toContain(column);
      } else if (reference.targetTable === "currencies") {
        expect(reference).toMatchObject({
          source: "budget",
          sourceColumns: ["currency"],
          mode: "currency",
        });
      } else if (reference.targetTable === "invitations") {
        expect(reference).toMatchObject({
          source: "notification",
          sourceColumns: ["invitation_id"],
          mode: "inert-invitation",
        });
      } else {
        expect(reference.targetTable).toBe("budget_access");
        if (reference.source === "shopping-item") {
          expect(reference.mode).toBe("attribution");
          expect(source.attribution).toContain(reference.sourceColumns[1]);
        } else {
          expect(["user-settings", "user-budget-sort"]).toContain(
            reference.source,
          );
          expect(reference.mode).toBe("budget-selection");
          expect(source.ownership).toContain(reference.sourceColumns[1]);
        }
      }
    }
    expect(alternate.sort()).toEqual([
      "fk_product_pairings_budget",
      "fk_product_pairings_personal",
    ]);
  });

  it("validates actual captured rows repeatedly without publishing data or retaining native copies", async () => {
    const root = manifest({ account: 1 });
    expect(
      await last(`${seed}${accountSeed}${remember}
      SELECT set_config('synthetic.restore',(eb_private.fn_portable_restore_begin(jsonb_build_object('requestId','${id(3100)}','manifest',
        jsonb_set(${json(root)},'{currencyLocked}',(SELECT to_jsonb(currency_locked) FROM eb_private.budget_guards WHERE budget_id='${budget}'))))->>'stageId'),true);
      DO $copy$ DECLARE r record; BEGIN FOR r IN SELECT * FROM eb_private.backup_snapshot_rows ORDER BY entity LOOP
        PERFORM eb_private.fn_portable_restore_append(${target},r.entity,0,replace(encode(convert_to(r.payload,'UTF8'),'base64'),E'\n',''));
      END LOOP;END $copy$;
      SELECT eb_private.fn_portable_restore_rows_finish(${target});
      SELECT ${validate()};
      SELECT ${validate()}=jsonb_build_object('stageId',${target},'selectedStages',1,'rows',3,'references',3),
        (SELECT count(*) FROM public.accounts),(SELECT state FROM eb_private.portable_restore_sessions WHERE id=${target}),
        (SELECT count(*) FROM pg_class WHERE relnamespace=pg_my_temp_schema() AND relname LIKE 'portable_check_%');`),
    ).toBe("t|1|rows-ready|0");
  });

  it("enforces actual table CHECKs after field validation and cleans failed native copies", async () => {
    for (const patch of [{ name: " " }, { type: "foreign" }]) {
      expect(
        await last(`${stage({ account: [{ ...account, ...patch }] })}
        ${invalid(validate())}${noCopies}`),
      ).toBe("0");
    }
    expect(
      await last(`${stage({ account: [account] })}
      ALTER TABLE public.accounts ADD CONSTRAINT synthetic_native_rule CHECK(name<>'${account.name}');
      ${invalid(validate())}${noCopies}`),
    ).toBe("0");
  });

  it("uses native uniqueness for distinct source primary keys", async () => {
    const first = { ...account, bank_account_id: id(3200) };
    const second = {
      ...account,
      id: id(3201),
      name: "Synthetic second",
      bank_account_id: id(3202),
    };
    expect(
      await last(`${stage({ account: [first, second] })}
      SELECT eb_private.fn_portable_restore_native_rows(${target})->>'rows';`),
    ).toBe("4");
    expect(
      await last(`${stage({ account: [first, { ...second, bank_account_id: first.bank_account_id }] })}
      ${invalid(`eb_private.fn_portable_restore_native_rows(${target})`)}${noCopies}`),
    ).toBe("0");
  });

  it("enforces native case-insensitive name indexes without folding source text", async () => {
    expect(
      await last(`${stage({ account: [account, { ...account, id: id(3204), name: account.name.toUpperCase() }] })}
      ${invalid(`eb_private.fn_portable_restore_native_rows(${target})`)}${noCopies}`),
    ).toBe("0");
  });

  it("refuses native numeric typmod rounding instead of accepting changed quantities", async () => {
    const quantity = {
      ...product,
      size_quantity: "0.123456789",
      size_unit: "g",
      size_provenance: "typed",
    };
    expect(
      await database.sql(
        `SELECT (jsonb_populate_record(NULL::public.product_records,${json(quantity)})).size_quantity::text`,
      ),
    ).toBe("0.12345679");
    expect(
      await last(`${stage({ "product-record": [quantity] })}
      ${invalid(validate())}${noCopies}`),
    ).toBe("0");
    for (const exact of ["0.12345678", "0.123456780", "1", "1.000000000"]) {
      expect(
        await last(`${stage({ "product-record": [{ ...quantity, size_quantity: exact }] })}
        SELECT ${validate()}->>'rows';${noCopies}`),
      ).toBe("0");
    }
  });

  it("preserves JSON null and arbitrary JSONB precision through native checks", async () => {
    const constraint = `ALTER TABLE public.user_themes ADD CONSTRAINT synthetic_json_value CHECK(prompts IS NOT NULL
      AND theme_data->>'wide'='9007199254740993' AND theme_data->>'exact'='0.12345678901234567890');`;
    expect(
      await last(`${stage({ "user-theme": [theme] }, true)}${constraint}
      SELECT ${validate()};${noCopies}`),
    ).toBe("0");
    expect(
      await last(`${stage({ "user-theme": [{ ...theme, prompts: null }] }, true)}${constraint}
      ${invalid(validate())}${noCopies}`),
    ).toBe("0");
  });

  it("refuses a live destination row as a substitute for a missing source reference", async () => {
    const child = {
      ...category,
      id: id(3300),
      name: "Synthetic child",
      parent_id: category.id,
    };
    expect(
      await last(`INSERT INTO public.categories(id,budget_id,type,name) VALUES('${category.id}','${budget}','expense','Synthetic live only');
      ${stage({ category: [child] })}${missing(validate())}
      SELECT count(*) FROM public.categories;`),
    ).toBe("1");
    expect(
      await last(`${stage({ category: [category, child] })}
      SELECT ${validate()}->>'rows';`),
    ).toBe("4");
    expect(
      await last(`${stage({ category: [category, { ...child, type: "income" }] })}
      ${missing(validate())}${noCopies}`),
    ).toBe("0");
  });

  it("resolves required personal assets only from explicitly selected sources", async () => {
    const setup = `${stage({ budget: [{ ...budgetRow, theme_id: theme.id }] })}
      SELECT set_config('synthetic.budget_stage',${target}::text,true);
      ${stage({ "user-theme": [theme] }, true, id(3101))}
      SELECT set_config('synthetic.personal_stage',${target}::text,true);
      SELECT set_config('synthetic.restore',current_setting('synthetic.budget_stage'),true);`;
    expect(
      await last(`${setup}${missing(validate())}
      SELECT ${validate(`ARRAY[${target},current_setting('synthetic.personal_stage')::uuid]`)}->>'rows';`),
    ).toBe("4");
  });

  it("requires selected budgets for personal ordering and last-selected references", async () => {
    const setup = `${stage()}
      SELECT set_config('synthetic.budget_stage',${target}::text,true);
      ${stage({ "user-settings": [{ ...settings, last_selected_budget_id: budget }], "user-budget-sort": [{ user_id: id(1), budget_id: budget, sort_order: "1", version: "1" }] }, true, id(3101))}`;
    expect(
      await last(`${setup}${missing(validate())}
      SELECT ${validate(`ARRAY[${target},current_setting('synthetic.budget_stage')::uuid]`)}->>'rows';`),
    ).toBe("4");
  });

  it("checks scoped GTIN alternate keys for budget and personal evidence", async () => {
    for (const personal of [false, true]) {
      const ownership = personal
        ? { owner_user_id: id(1), budget_id: null }
        : { owner_user_id: null, budget_id: budget };
      expect(
        await last(`${stage({ "product-record": [{ ...product, ...ownership }], "product-pairing": [{ ...pairing, ...ownership }] }, personal)}
        SELECT ${validate()}->>'rows';`),
      ).toBe(personal ? "3" : "4");
      expect(
        await last(`${stage({ "product-pairing": [{ ...pairing, ...ownership }] }, personal)}
        ${missing(validate())}${noCopies}`),
      ).toBe("0");
    }
  });

  it("keeps historical identities inert instead of importing users or permissions", async () => {
    expect(
      await last(`${stage({ account: [{ ...account, last_modified_by: id(9999) }] })}
      SELECT ${validate()};
      SELECT (SELECT count(*) FROM public.users),(SELECT count(*) FROM public.budget_access),
        (SELECT count(*) FROM public.users WHERE id='${id(9999)}');`),
    ).toBe("6|4|0");
  });

  it("refuses duplicate or incomplete selections and authorizes every selected stage", async () => {
    for (const selection of [
      "NULL",
      "ARRAY[]::uuid[]",
      `ARRAY[${target},${target}]`,
      `ARRAY[${target},NULL]`,
      `ARRAY[ARRAY[${target}]]`,
      `ARRAY['${id(9999)}'::uuid]`,
    ]) {
      expect(
        await last(`${stage()}${invalid(validate(selection))}${noCopies}`),
      ).toBe("0");
    }
    expect(
      await last(`${stage()}
      SELECT set_config('synthetic.first_stage',${target}::text,true);
      ${stage({}, false, id(3101))}
      ${invalid(validate(`ARRAY[${target},current_setting('synthetic.first_stage')::uuid]`))}${noCopies}`),
    ).toBe("0");
    const setup = `${stage()}
      SELECT set_config('synthetic.first_stage',${target}::text,true);
      ${auth(2)}${stage({}, true, id(3101))}
      SELECT set_config('synthetic.second_stage',${target}::text,true);
      ${auth(1)}SELECT set_config('synthetic.restore',current_setting('synthetic.first_stage'),true);`;
    expect(
      await last(`${setup}
      ${refuse(`PERFORM ${validate(`ARRAY[${target},current_setting('synthetic.second_stage')::uuid]`)}`, "42501", "EB_DENIED")}${noCopies}`),
    ).toBe("0");
  });

  it("rejects incomplete rows and rolls back temporary constraint effects on late expiry", async () => {
    expect(
      await last(`SELECT set_config('synthetic.restore',(${begin()}->>'stageId'),true);
      ${invalid(validate())}${noCopies}`),
    ).toBe("0");
    expect(
      await last(`${stage({ account: [account] })}
      CREATE FUNCTION pg_temp.expire_constraint() RETURNS boolean LANGUAGE plpgsql AS $late$ BEGIN
        UPDATE eb_private.portable_restore_sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE id=${target};RETURN true;END $late$;
      ALTER TABLE public.accounts ADD CONSTRAINT synthetic_late_constraint CHECK(pg_temp.expire_constraint());
      ${refuse(`PERFORM ${validate()}`, "55000", "EB_RECOVERY_FAILED")}
      SELECT (SELECT expires_at>clock_timestamp() FROM eb_private.portable_restore_sessions WHERE id=${target}),
        (SELECT count(*) FROM pg_class WHERE relnamespace=pg_my_temp_schema() AND relname LIKE 'portable_check_%');`),
    ).toBe("t|0");
  });

  it("ignores unrelated temporary names and exposes no new application privileges", async () => {
    expect(
      await last(`CREATE TEMP TABLE accounts(unrelated text) ON COMMIT DROP;
      ${stage({ account: [account] })}SELECT ${validate()}->>'rows';`),
    ).toBe("3");
    expect(
      await database.sql(`SELECT count(*),bool_and(NOT p.prosecdef),bool_and(p.proconfig @> ARRAY['search_path=pg_catalog'])
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='eb_private'
      AND p.proname IN ('fn_portable_reference_profile','fn_portable_restore_native_rows','fn_portable_restore_validate')`),
    ).toBe("3|t|t");
    for (const role of ["anon", "authenticated", "service_role"])
      expect(
        await database.sql(`SELECT bool_or(has_function_privilege('${role}',p.oid,'EXECUTE')) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname='eb_private' AND p.proname IN ('fn_portable_reference_profile','fn_portable_restore_native_rows','fn_portable_restore_validate')`),
      ).toBe("f");
  });
});

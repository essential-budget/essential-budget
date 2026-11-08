import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { fixture as historyFixture, budget, id } from "./history-fixture.js";

const quote = (value: string | null) =>
  value === null ? "NULL" : `'${value.replaceAll("'", "''")}'`;
const fixture = `
  INSERT INTO auth.users(id) VALUES ('${id(500)}');
  INSERT INTO public.users(id) VALUES ('${id(500)}') ON CONFLICT DO NOTHING;
  ${historyFixture}
  INSERT INTO public.user_themes(owner_user_id,name,theme_data)
    VALUES ('${id(500)}','Running payments','{}');
  INSERT INTO public.icon_sets(owner_user_id,name) VALUES ('${id(500)}','Running payments');
  INSERT INTO public.receipt_lines(budget_id,receipt_id,line_number,raw_text,total_price)
    VALUES ('${budget}','${id(90)}',1,'Running payments',100);
  INSERT INTO public.recipes(id,budget_id,title) VALUES ('${id(501)}','${budget}','Running payments');
  INSERT INTO public.recipe_ingredients(budget_id,recipe_id,name)
    VALUES ('${budget}','${id(501)}','Running payments');
  UPDATE public.history SET name='Running payments';
  UPDATE public.receipts SET merchant_raw='Running payments';`;

const documents = [
  { table: "history", field: "name", partial: "idx_history_partial" },
  { table: "user_themes", field: "name", partial: "idx_user_themes_partial" },
  { table: "icon_sets", field: "name", partial: "idx_icon_sets_partial" },
  {
    table: "receipts",
    field: "merchant_raw",
    partial: "idx_receipts_document_partial",
  },
  {
    table: "receipt_lines",
    field: "raw_text",
    partial: "idx_receipt_lines_partial",
  },
  { table: "recipes", field: "title", partial: "idx_recipes_document_partial" },
  {
    table: "recipe_ingredients",
    field: "name",
    partial: "idx_recipe_ingredients_partial",
  },
];

describe.each(["local", "hosted"] as const)(
  "%s maintained search documents",
  (mode) => {
    let database: DisposableDatabase;
    const sql = (statement: string) =>
      database.sql("\\set QUIET on\n" + statement);
    beforeAll(async () => {
      database = await DisposableDatabase.create();
      await sql(readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"));
      const { manifest, sources } = readMigrations(process.cwd());
      await sql(migrationTransaction(manifest, mode, sources));
    });
    afterAll(async () => {
      if (database) await database.dispose();
    });

    it("uses explicit catalog dictionaries and portable language names with a nonstemming fallback", async () => {
      for (const [input, expected] of [
        ["en", "english"],
        [" EN-US ", "english"],
        ["en-gb", "english"],
        ["English", "english"],
        ["es", "spanish"],
        ["ES-es", "spanish"],
        ["es-mx", "spanish"],
        ["Spanish", "spanish"],
        ["simple", "simple"],
        ["中文", "simple"],
        ["ar", "simple"],
        [null, "simple"],
        ["", "simple"],
        ["public.english", "simple"],
        ["english'; DROP TABLE public.users;--", "simple"],
      ]) {
        expect(
          await sql(
            `SELECT eb_private.fn_search_language(${quote(input ?? null)})`,
          ),
        ).toBe(expected);
        expect(
          await sql(`SELECT n.nspname || '.' || c.cfgname FROM pg_ts_config c
        JOIN pg_namespace n ON n.oid=c.cfgnamespace
        WHERE c.oid=eb_private.fn_search_configuration(${quote(input ?? null)})::regconfig`),
        ).toBe(`pg_catalog.${expected}`);
      }
      expect(
        await sql(`SELECT count(*) FROM information_schema.columns
      WHERE table_schema='public' AND column_name='search_language' AND data_type='text'`),
      ).toBe("8");
    });

    for (const { table, field, partial } of documents) {
      it(`derives ${table} on insert, content/language updates and forged metadata writes`, async () => {
        expect(
          await sql(`BEGIN; ${fixture}
        SELECT search_language='english' AND search_vector @@ plainto_tsquery('pg_catalog.english','run payment')
        FROM public.${table}; ROLLBACK;`),
        ).toBe("t");
        expect(
          await sql(`BEGIN; ${fixture}
        UPDATE public.${table} SET ${field}='Gatos pequeños',search_language=' ES-MX ',
          search_text='forged',search_vector='forged'::tsvector;
        SELECT search_language='spanish' AND search_vector @@ plainto_tsquery('pg_catalog.spanish','gato pequeño')
          AND NOT search_vector @@ plainto_tsquery('pg_catalog.simple','forged')
          AND search_text LIKE '%Gatos pequeños%' FROM public.${table};
        UPDATE public.${table} SET search_text='forged',search_vector=NULL;
        SELECT search_vector IS NOT NULL AND search_text NOT LIKE '%forged%' FROM public.${table};
        ROLLBACK;`),
        ).toBe("t\nt");
        expect(
          await sql(`BEGIN; ${fixture}
        UPDATE public.${table} SET ${field}='東京 食材 বাজার',search_language='zh';
        SELECT search_language='simple' AND search_vector @@ plainto_tsquery('pg_catalog.simple','食材')
          AND search_text ILIKE eb_private.fn_search_literal_pattern('食材') FROM public.${table};
        ROLLBACK;`),
        ).toBe("t");
      });

      it(`keeps ${table} full-text and trigram indexes eligible`, async () => {
        const plans = await sql(`BEGIN; ${fixture} SET LOCAL enable_seqscan=off;
        EXPLAIN (FORMAT JSON) SELECT id FROM public.${table} WHERE search_vector @@ plainto_tsquery('pg_catalog.english','payment');
        EXPLAIN (FORMAT JSON) SELECT id FROM public.${table} WHERE search_text ILIKE eb_private.fn_search_literal_pattern('paym');
        ROLLBACK;`);
        expect(plans).toContain(`"Index Name": "idx_${table}_search"`);
        expect(plans).toContain(`"Index Name": "${partial}"`);
      });
    }

    it("indexes retained history labels independently of live renames and includes optional search fields", async () => {
      expect(
        await sql(`BEGIN; ${fixture}
      UPDATE public.accounts SET name='Unrelated replacement';
      UPDATE public.categories SET name='Unrelated replacement';
      SELECT search_text LIKE '%Synthetic original account%' AND search_text LIKE '%Synthetic original category%'
        AND search_text NOT LIKE '%Unrelated replacement%' FROM public.history;
      UPDATE public.history SET description='Archived description';
      UPDATE public.user_themes SET description='Quiet gardens',style_preset='Botanical';
      UPDATE public.icon_sets SET description='Hand drawn',icon_style='Geometric';
      UPDATE public.receipts SET merchant_normalized='Mercado',store_address_raw='Main street',store_city='Madrid',store_postal='28001';
      UPDATE public.receipt_lines SET name='Apples',brand='Orchard',printed_product_code='AB123',category_hint='Fruit';
      UPDATE public.recipes SET instructions='Stir gently';
      UPDATE public.recipe_ingredients SET raw_input='Three apples',brand='Orchard',category_hint='Fruit',note='Peeled';
      SELECT jsonb_build_array(
        (SELECT search_text LIKE '%Archived description%' FROM public.history),
        (SELECT search_text LIKE '%Quiet gardens Botanical%' FROM public.user_themes),
        (SELECT search_text LIKE '%Hand drawn Geometric%' FROM public.icon_sets),
        (SELECT search_text LIKE '%Mercado Main street Madrid 28001%' FROM public.receipts),
        (SELECT search_text LIKE '%Apples Orchard AB123 Fruit%' FROM public.receipt_lines),
        (SELECT search_text LIKE '%Stir gently%' FROM public.recipes),
        (SELECT search_text LIKE '%Three apples Orchard Fruit Peeled%' FROM public.recipe_ingredients));
      ROLLBACK;`),
      ).toBe("t\n[true, true, true, true, true, true, true]");
    });

    it("treats partial-query wildcard bytes literally and refuses empty match-all patterns", async () => {
      for (const input of [
        "50%",
        "_code",
        "a\\b",
        "' OR true --",
        "Café",
        "東京",
      ])
        expect(
          await sql(
            `SELECT ${quote(`before ${input} after`)} ILIKE eb_private.fn_search_literal_pattern(${quote(input)})`,
          ),
        ).toBe("t");
      expect(
        await sql(`SELECT '500' ILIKE eb_private.fn_search_literal_pattern('50%'),
      'xcode' ILIKE eb_private.fn_search_literal_pattern('_code'),
      eb_private.fn_search_literal_pattern(NULL) IS NULL,
      eb_private.fn_search_literal_pattern('   ') IS NULL`),
      ).toBe("f|f|t|t");
    });

    it("retains exact currency, amount, date-only and translated status search terms", async () => {
      expect(
        await sql("SELECT eb_private.fn_search_money(1,'ZZZ') IS NULL"),
      ).toBe("t");
      for (const [amount, currency, major, whole, fraction] of [
        [12500, "USD", "125.00", "125", "00"],
        [-12545, "USD", "125.45", "125", "45"],
        [1234, "JPY", "1234", "1234", null],
        [-1001, "BHD", "1.001", "1", "001"],
        [1, "ZZZ", "0.0001", "0", "0001"],
        [0, "USD", "0.00", "0", "00"],
        [9007199254740991, "JPY", "9007199254740991", "9007199254740991", null],
        [-9007199254740991, "USD", "90071992547409.91", "90071992547409", "91"],
      ] as const) {
        const tokens = (
          await sql(
            `BEGIN; INSERT INTO public.currencies(code,minor_digits) VALUES ('ZZZ',4);
              SELECT eb_private.fn_search_money(${amount},${quote(currency)}); ROLLBACK;`,
          )
        ).split(" ");
        for (const expected of [
          currency,
          String(amount),
          major,
          whole,
          fraction,
        ])
          if (expected !== null) expect(tokens).toContain(expected);
      }
      expect(
        await sql(`BEGIN; ${fixture}
        UPDATE public.history SET paid_date='2026-10-03',pay_on_date='2026-10-02',created_at='2001-02-03T12:00:00Z';
        SELECT search_text LIKE '%JPY -100 100%' AND search_text LIKE '%2026-10-01 2026-10-02 2026-10-03%'
          AND search_text LIKE '%resolved resuelto%' AND search_text NOT LIKE '%2001-02-03%' FROM public.history;
        UPDATE public.history SET status='deleted';
        SELECT search_text LIKE '%deleted eliminado%' AND search_text NOT LIKE '%resolved resuelto%' FROM public.history;
        ROLLBACK;`),
      ).toBe("t\nt");
    });

    it("ignores caller dictionary defaults and names shadowed in another schema", async () => {
      expect(
        await sql(`BEGIN;
        CREATE TEXT SEARCH CONFIGURATION eb_fixture.english (COPY=pg_catalog.simple);
        SET LOCAL search_path=eb_fixture,public;
        SET LOCAL default_text_search_config='eb_fixture.english';
        ${fixture}
        SELECT search_vector @@ plainto_tsquery('pg_catalog.english','run payment') FROM public.recipes;
        ROLLBACK;`),
      ).toBe("t");
    });

    it("preserves phrase, OR and negation query behavior without interpolating query syntax", async () => {
      expect(
        await sql(`BEGIN; ${fixture}
        UPDATE public.recipes SET title='Pumpkin pie',instructions='Sweet cinnamon';
        SELECT search_vector @@ websearch_to_tsquery('pg_catalog.english','"pumpkin pie"'),
          search_vector @@ websearch_to_tsquery('pg_catalog.english','apple OR pumpkin'),
          search_vector @@ websearch_to_tsquery('pg_catalog.english','pumpkin -cinnamon'),
          search_text ILIKE eb_private.fn_search_literal_pattern('Pum') FROM public.recipes;
        ROLLBACK;`),
      ).toBe("t|t|f|t");
    });

    it("does not expose search helpers, documents or raw writes to a client role", async () => {
      for (const role of mode === "local"
        ? ["eb_local_app"]
        : ["anon", "authenticated", "service_role"]) {
        expect(
          await sql(`SELECT bool_and(NOT has_function_privilege(${quote(role)},p.oid,'EXECUTE'))
        FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname='eb_private' AND p.proname LIKE 'fn_search_%'`),
        ).toBe("t");
        await sql(`BEGIN; ${fixture} SET LOCAL ROLE ${role};
        DO $deny$ BEGIN
          BEGIN PERFORM 1 FROM public.history; RAISE EXCEPTION 'Expected denied read';
          EXCEPTION WHEN insufficient_privilege THEN NULL; END;
          BEGIN UPDATE public.recipes SET search_text='forged'; RAISE EXCEPTION 'Expected denied write';
          EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        END $deny$; ROLLBACK;`);
      }
    });

    it("refuses installation on an unknown row shape", async () => {
      await sql(`BEGIN;
      CREATE TEMP TABLE unsupported_search(search_language text,search_text text,search_vector tsvector);
      CREATE TRIGGER tr_search_document BEFORE INSERT ON unsupported_search
        FOR EACH ROW EXECUTE FUNCTION eb_private.fn_search_document();
      DO $reject$ BEGIN
        BEGIN INSERT INTO unsupported_search(search_language) VALUES ('en');
        EXCEPTION WHEN invalid_parameter_value THEN
          IF SQLERRM='EB_SEARCH_RESOURCE' THEN RETURN; END IF; RAISE;
        END;
        RAISE EXCEPTION 'Expected unknown resource rejection';
      END $reject$; ROLLBACK;`);
    });
  },
);

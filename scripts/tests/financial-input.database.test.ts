import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decimalStringSchema } from "../../packages/core/src/primitives.js";
import { generateSortValues } from "../../packages/core/src/order.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { synchronizedSql } from "./database-race.js";

const budget = "00000000-0000-4000-8000-000000000001";
const list = "00000000-0000-4000-8000-000000000002";
const fixture = `INSERT INTO public.budgets (id, name, currency) VALUES ('${budget}', 'Synthetic financial budget', 'JPY');`;
const account = `INSERT INTO public.accounts (budget_id, name, type, balance) VALUES ('${budget}', 'Synthetic account', 'checking', 100)`;
const reject = (
  statement: string,
  condition: string,
  message: string,
) => `DO $assert$ BEGIN
  BEGIN ${statement}; EXCEPTION WHEN ${condition} THEN IF SQLERRM = '${message}' THEN RETURN; END IF; RAISE; END;
  RAISE EXCEPTION 'Expected exact financial rejection'; END $assert$;`;

describe("exact financial input and immutable currency", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "local", sources));
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  it("accepts only exact safe integer JSON money before storage conversion", async () => {
    expect(
      await database.sql(`SELECT ARRAY[
      eb_private.fn_json_minor_units('0'), eb_private.fn_json_minor_units('-0'),
      eb_private.fn_json_minor_units('1.000'), eb_private.fn_json_minor_units('1e3'),
      eb_private.fn_json_minor_units('-9007199254740991'), eb_private.fn_json_minor_units('9007199254740991')]::text`),
    ).toBe("{0,0,1,1000,-9007199254740991,9007199254740991}");
    for (const value of ["null", "true", "[]", "{}", '"1"', '"NaN"'])
      await database.sql(
        reject(
          `PERFORM eb_private.fn_json_minor_units('${value}'::jsonb)`,
          "invalid_parameter_value",
          "EB_INVALID_MONEY",
        ),
      );
    await database.sql(
      reject(
        "PERFORM eb_private.fn_json_minor_units(NULL)",
        "invalid_parameter_value",
        "EB_INVALID_MONEY",
      ),
    );
    for (const value of ["0.1", "-1.5", "1e-3"])
      await database.sql(
        reject(
          `PERFORM eb_private.fn_json_minor_units('${value}')`,
          "invalid_parameter_value",
          "EB_FRACTIONAL_MINOR_UNITS",
        ),
      );
    for (const value of ["9007199254740992", "-9007199254740992", "1e100"])
      await database.sql(
        reject(
          `PERFORM eb_private.fn_json_minor_units('${value}')`,
          "numeric_value_out_of_range",
          "EB_AMOUNT_OVERFLOW",
        ),
      );
  });

  it("matches the shared canonical decimal-string contract before conversion", async () => {
    const values = [
      "0",
      "1",
      "-1",
      "0.125",
      "-0.125",
      "9".repeat(80),
      "-0",
      "01",
      "1.0",
      "1e3",
      "+1",
      "1.",
      ".5",
      " 1",
      "1\n",
      "NaN",
      "Infinity",
      "9".repeat(81),
      "",
      "1'",
      1,
      null,
      true,
      [],
      {},
    ];
    for (const value of values) {
      const input = JSON.stringify(value).replaceAll("'", "''");
      if (decimalStringSchema.safeParse(value).success) {
        expect(
          await database.sql(
            `SELECT eb_private.fn_json_decimal('${input}'::jsonb)::text`,
          ),
        ).toBe(value);
      } else {
        await database.sql(
          reject(
            `PERFORM eb_private.fn_json_decimal('${input}'::jsonb)`,
            "invalid_parameter_value",
            "EB_INVALID_DECIMAL",
          ),
        );
      }
    }
    await database.sql(
      reject(
        "PERFORM eb_private.fn_json_decimal(NULL)",
        "invalid_parameter_value",
        "EB_INVALID_DECIMAL",
      ),
    );
  });

  it("retains exact string quantities and rejects unsupported scale before assignment", async () => {
    const values = [
      "0.00000001",
      "1.12345678",
      "9007199254740990.00000001",
      "9007199254740991",
    ];
    expect(
      await database.sql(
        `SELECT ARRAY[${values.map((value) => `eb_private.fn_json_quantity('"${value}"')::public.positive_quantity`).join(",")}]::text`,
      ),
    ).toBe(
      "{0.00000001,1.12345678,9007199254740990.00000001,9007199254740991.00000000}",
    );
    for (const value of ["0", "-1", "9007199254740992"]) {
      await database.sql(
        reject(
          `PERFORM eb_private.fn_json_quantity('"${value}"')`,
          "invalid_parameter_value",
          "EB_INVALID_QUANTITY",
        ),
      );
    }
    for (const value of ["0.000000001", "1.123456789"]) {
      await database.sql(
        reject(
          `PERFORM eb_private.fn_json_quantity('"${value}"')`,
          "invalid_parameter_value",
          "EB_QUANTITY_PRECISION",
        ),
      );
    }
    for (const input of [
      "1",
      "null",
      "true",
      "[]",
      "{}",
      '"1.00000000"',
      '"1e0"',
    ]) {
      await database.sql(
        reject(
          `PERFORM eb_private.fn_json_quantity('${input}')`,
          "invalid_parameter_value",
          "EB_INVALID_DECIMAL",
        ),
      );
    }
    await database.sql(
      reject(
        "PERFORM eb_private.fn_json_quantity(NULL)",
        "invalid_parameter_value",
        "EB_INVALID_DECIMAL",
      ),
    );
  });

  it("persists generated ranks exactly and rejects storage overflow without rounding", async () => {
    for (const [lower, upper] of [
      ["0", "0.00000001"],
      ["0", "0.000000001"],
      ["-1", "-0.99999999"],
      ["10", "20"],
    ]) {
      const ranks = generateSortValues(2, lower!, upper!);
      const output = await database.sql(`BEGIN; ${fixture}
        INSERT INTO public.categories (budget_id, name, type, sort_order) VALUES
          ${ranks.map((rank, index) => `('${budget}', 'Synthetic rank ${index}', 'expense', eb_private.fn_json_sort_rank('"${rank}"'))`).join(",")};
        SELECT jsonb_agg(sort_order::text ORDER BY sort_order) FROM public.categories;
        ROLLBACK;`);
      expect(JSON.parse(output.split("\n").at(-2) ?? "")).toEqual(ranks);
    }
    for (const value of [
      "0." + "0".repeat(60) + "1",
      "9".repeat(81),
      "NaN",
      "Infinity",
      "-Infinity",
    ]) {
      const constraint = ["NaN", "Infinity", "-Infinity"].includes(value)
        ? "ck_sort_rank_finite"
        : "ck_sort_rank_precision";
      await database.sql(`DO $assert$ DECLARE rejected_constraint text; BEGIN
        BEGIN PERFORM '${value}'::public.sort_rank;
          EXCEPTION WHEN check_violation THEN GET STACKED DIAGNOSTICS rejected_constraint = CONSTRAINT_NAME;
            IF rejected_constraint = '${constraint}' THEN RETURN; END IF; RAISE;
        END; RAISE EXCEPTION 'Expected exact rank storage rejection'; END $assert$;`);
    }
    await database.sql(
      reject(
        `PERFORM eb_private.fn_json_sort_rank('"0.${"0".repeat(60)}1"')`,
        "invalid_parameter_value",
        "EB_SORT_PRECISION",
      ),
    );
    await database.sql(
      reject(
        "PERFORM eb_private.fn_json_sort_rank('1')",
        "invalid_parameter_value",
        "EB_INVALID_DECIMAL",
      ),
    );
    expect(
      await database.sql(
        "SELECT count(*) FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND a.attname = 'sort_order' AND a.atttypid = 'public.sort_rank'::regtype AND a.atttypmod = -1",
      ),
    ).toBe("9");
  });

  it("allows initial currency choice and keeps it locked after financial rows are removed", async () => {
    await database.sql(`BEGIN; ${fixture}
      INSERT INTO public.categories (budget_id, name, type) VALUES ('${budget}', 'Synthetic nonfinancial category', 'expense');
      UPDATE public.budgets SET currency = 'BHD' WHERE id = '${budget}';
      INSERT INTO public.accounts (budget_id, name, type, balance) VALUES ('${budget}', 'Synthetic zero balance', 'checking', 0);
      ${reject(`UPDATE public.budgets SET currency = 'USD' WHERE id = '${budget}'`, "check_violation", "EB_CURRENCY_LOCKED")}
      DELETE FROM public.accounts WHERE budget_id = '${budget}';
      ${reject(`UPDATE public.budgets SET currency = 'JPY' WHERE id = '${budget}'`, "check_violation", "EB_CURRENCY_LOCKED")}
      ${reject(`UPDATE public.budgets SET id = '${list}' WHERE id = '${budget}'`, "check_violation", "EB_IMMUTABLE_IDENTITY")}
      UPDATE public.budgets SET currency = currency, name = 'Synthetic renamed' WHERE id = '${budget}';
      ROLLBACK;`);
  });

  it("does not latch currency on a rolled-back financial insert", async () => {
    await database.sql(`BEGIN; ${fixture}
      ${reject(`INSERT INTO public.accounts (budget_id, name, type) VALUES ('${budget}', '', 'checking')`, "check_violation", 'new row for relation "accounts" violates check constraint "ck_accounts_name"')}
      UPDATE public.budgets SET currency = 'BHD' WHERE id = '${budget}';
      DO $assert$ BEGIN
        IF EXISTS (SELECT 1 FROM eb_private.budget_guards WHERE budget_id = '${budget}' AND currency_locked) THEN RAISE EXCEPTION 'Rejected insert locked currency'; END IF;
      END $assert$; ROLLBACK;`);
  });

  it("distinguishes unpriced shopping content from explicit prices and financial documents", async () => {
    await database.sql(`BEGIN; ${fixture}
      INSERT INTO public.shopping_lists (id, budget_id, name) VALUES ('${list}', '${budget}', 'Synthetic list');
      INSERT INTO public.shopping_items (budget_id, list_id, name) VALUES ('${budget}', '${list}', 'Synthetic unpriced item');
      UPDATE public.budgets SET currency = 'BHD' WHERE id = '${budget}';
      UPDATE public.shopping_items SET manual_unit_price = 0 WHERE budget_id = '${budget}';
      ${reject(`UPDATE public.budgets SET currency = 'JPY' WHERE id = '${budget}'`, "check_violation", "EB_CURRENCY_LOCKED")}
      ROLLBACK;`);
    await database.sql(`BEGIN; ${fixture}
      INSERT INTO public.receipts (budget_id, currency) VALUES ('${budget}', 'JPY');
      DELETE FROM public.receipts WHERE budget_id = '${budget}';
      ${reject(`UPDATE public.budgets SET currency = 'BHD' WHERE id = '${budget}'`, "check_violation", "EB_CURRENCY_LOCKED")}
      ROLLBACK;`);
  });

  it.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
    "orders first financial entry against currency changes under %s",
    async (isolation) => {
      const isolated = await DisposableDatabase.create();
      try {
        const { manifest, sources } = readMigrations(process.cwd());
        await isolated.sql(migrationTransaction(manifest, "local", sources));
        await isolated.sql(fixture);
        const statements = [
          account,
          `UPDATE public.budgets SET currency = 'BHD' WHERE id = '${budget}'`,
        ];
        const results = await synchronizedSql(
          isolated,
          isolation,
          statements.map((statement, index) => ({
            prepare: `CREATE FUNCTION pg_temp.change_finance() RETURNS text LANGUAGE plpgsql AS $change$
          BEGIN ${statement}; RETURN '${index === 0 ? "entered" : "currency-changed"}';
          EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';
            WHEN check_violation THEN IF SQLERRM = 'EB_CURRENCY_LOCKED' THEN RETURN 'currency-locked'; END IF; RAISE;
          END $change$;`,
            run: "SELECT pg_temp.change_finance()",
          })),
        );
        if (results[0] === "entered") {
          expect([
            "currency-changed",
            "currency-locked",
            "stale-snapshot",
          ]).toContain(results[1]);
          expect(
            await isolated.sql(
              `SELECT currency_locked FROM eb_private.budget_guards WHERE budget_id = '${budget}'`,
            ),
          ).toBe("t");
          await isolated.sql(
            reject(
              `UPDATE public.budgets SET currency = 'USD' WHERE id = '${budget}'`,
              "check_violation",
              "EB_CURRENCY_LOCKED",
            ),
          );
        } else {
          expect(isolation).toBe("REPEATABLE READ");
          expect(results).toEqual(["stale-snapshot", "currency-changed"]);
          expect(
            await isolated.sql("SELECT count(*) FROM public.accounts"),
          ).toBe("0");
        }
        expect(
          await isolated.sql(
            `SELECT currency FROM public.budgets WHERE id = '${budget}'`,
          ),
        ).toBe(results[1] === "currency-changed" ? "BHD" : "JPY");
      } finally {
        await isolated.dispose();
      }
    },
  );
});

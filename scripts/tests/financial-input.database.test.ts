import { afterAll, beforeAll, describe, expect, it } from "vitest";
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

  it("rejects quantity rounding before assignment to eight-decimal storage", async () => {
    expect(
      await database.sql(`SELECT ARRAY[
      eb_private.fn_json_quantity('0.00000001')::public.positive_quantity,
      eb_private.fn_json_quantity('1.12345678')::public.positive_quantity,
      eb_private.fn_json_quantity('1.0000000000')::public.positive_quantity,
      eb_private.fn_json_quantity('9007199254740991')::public.positive_quantity]::text`),
    ).toBe("{0.00000001,1.12345678,1.00000000,9007199254740991.00000000}");
    for (const value of [
      "null",
      "true",
      "[]",
      "{}",
      '"1"',
      '"Infinity"',
      "0",
      "-1",
      "9007199254740992",
    ])
      await database.sql(
        reject(
          `PERFORM eb_private.fn_json_quantity('${value}'::jsonb)`,
          "invalid_parameter_value",
          "EB_INVALID_QUANTITY",
        ),
      );
    await database.sql(
      reject(
        "PERFORM eb_private.fn_json_quantity(NULL)",
        "invalid_parameter_value",
        "EB_INVALID_QUANTITY",
      ),
    );
    for (const value of ["0.000000001", "1.123456789"])
      await database.sql(
        reject(
          `PERFORM eb_private.fn_json_quantity('${value}')`,
          "invalid_parameter_value",
          "EB_QUANTITY_PRECISION",
        ),
      );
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

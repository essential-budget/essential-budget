import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { synchronizedSql } from "./database-race.js";

const budget = "00000000-0000-4000-8000-000000000001";
const foreignBudget = "00000000-0000-4000-8000-000000000002";
const account = "00000000-0000-4000-8000-000000000010";
const destination = "00000000-0000-4000-8000-000000000011";
const foreignAccount = "00000000-0000-4000-8000-000000000012";
const category = "00000000-0000-4000-8000-000000000020";
const transfer = "00000000-0000-4000-8000-000000000021";
const foreignCategory = "00000000-0000-4000-8000-000000000022";
const flow = "00000000-0000-4000-8000-000000000030";
const fixture = `
  INSERT INTO public.budgets (id, name, currency) VALUES
    ('${budget}', 'Synthetic flow budget', 'JPY'), ('${foreignBudget}', 'Synthetic other budget', 'JPY');
  INSERT INTO public.accounts (id, budget_id, name, type) VALUES
    ('${account}', '${budget}', 'Synthetic source', 'checking'),
    ('${destination}', '${budget}', 'Synthetic destination', 'savings'),
    ('${foreignAccount}', '${foreignBudget}', 'Synthetic foreign account', 'checking');
  INSERT INTO public.categories (id, budget_id, name, type) VALUES
    ('${category}', '${budget}', 'Synthetic ordinary', 'expense'),
    ('${transfer}', '${budget}', 'Synthetic transfer', 'transfer'),
    ('${foreignCategory}', '${foreignBudget}', 'Synthetic foreign transfer', 'transfer');`;
const insertFlow = (categoryId: string, destinationId: string | null) =>
  `INSERT INTO public.flows (id, budget_id, account_id, category_id, transfer_to_account_id, name)
  VALUES ('${flow}', '${budget}', '${account}', '${categoryId}', ${destinationId ? `'${destinationId}'` : "NULL"}, 'Synthetic flow')`;
const reject = (
  statement: string,
  condition: string,
  constraint?: string,
) => `DO $assert$
  DECLARE rejected_constraint text;
  BEGIN
    BEGIN ${statement}; EXCEPTION WHEN ${condition} THEN
      GET STACKED DIAGNOSTICS rejected_constraint = CONSTRAINT_NAME;
      ${constraint ? `IF rejected_constraint <> '${constraint}' THEN RAISE; END IF;` : ""}
      RETURN;
    END;
    RAISE EXCEPTION 'Expected transfer rejection';
  END $assert$;`;

describe("authoritative transfer coherence", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "local", sources));
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  it("requires a distinct destination for transfers and none for income or expense", async () => {
    await database.sql(`BEGIN; ${fixture}
      ${reject(insertFlow(transfer, null), "check_violation", "ck_flows_category_kind")}
      ${reject(insertFlow(category, destination), "check_violation", "ck_flows_category_kind")}
      ${reject(insertFlow(transfer, account), "check_violation", "ck_flows_transfer")}
      ${insertFlow(category, null)};
      UPDATE public.categories SET type = 'income' WHERE id = '${category}';
      ${reject(`UPDATE public.flows SET transfer_to_account_id = '${destination}' WHERE id = '${flow}'`, "check_violation", "ck_flows_category_kind")}
      UPDATE public.flows SET category_id = '${transfer}', transfer_to_account_id = '${destination}' WHERE id = '${flow}';
      UPDATE public.flows SET category_id = '${category}', transfer_to_account_id = NULL WHERE id = '${flow}';
      ROLLBACK;`);
  });

  it("rejects foreign accounts/categories and missing destinations without changing the existing flow", async () => {
    await database.sql(`BEGIN; ${fixture}
      ${reject(insertFlow(foreignCategory, destination), "foreign_key_violation")}
      ${reject(insertFlow(transfer, foreignAccount), "foreign_key_violation", "fk_flows_transfer")}
      ${reject(insertFlow(transfer, "00000000-0000-4000-8000-000000000099"), "foreign_key_violation", "fk_flows_transfer")}
      ${insertFlow(transfer, destination)};
      ${reject(`UPDATE public.flows SET account_id = '${foreignAccount}' WHERE id = '${flow}'`, "foreign_key_violation", "fk_flows_account")}
      ${reject(`UPDATE public.flows SET transfer_to_account_id = NULL WHERE id = '${flow}'`, "check_violation", "ck_flows_category_kind")}
      DO $assert$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM public.flows WHERE id = '${flow}' AND account_id = '${account}' AND transfer_to_account_id = '${destination}' AND category_type = 'transfer') THEN
          RAISE EXCEPTION 'Rejected change altered the flow'; END IF;
      END $assert$; ROLLBACK;`);
  });

  it("protects reverse category edits and derives its internal type from the referenced category", async () => {
    await database.sql(`BEGIN; ${fixture}
      ${insertFlow(transfer, destination)};
      ${reject(`UPDATE public.categories SET type = 'expense' WHERE id = '${transfer}'`, "check_violation", "ck_flows_category_kind")}
      UPDATE public.flows SET category_type = 'expense' WHERE id = '${flow}';
      DO $assert$ BEGIN
        IF (SELECT category_type FROM public.flows WHERE id = '${flow}') <> 'transfer' THEN RAISE EXCEPTION 'Forged category type persisted'; END IF;
      END $assert$;
      ${reject(`UPDATE public.flows SET category_type = 'expense', transfer_to_account_id = NULL WHERE id = '${flow}'`, "check_violation", "ck_flows_category_kind")}
      UPDATE public.categories SET name = 'Synthetic renamed transfer' WHERE id = '${transfer}';
      DELETE FROM public.flows WHERE id = '${flow}';
      UPDATE public.categories SET type = 'expense' WHERE id = '${transfer}';
      ${insertFlow(transfer, null)};
      ${reject(`UPDATE public.categories SET type = 'transfer' WHERE id = '${transfer}'`, "check_violation", "ck_flows_category_kind")}
      DELETE FROM public.budgets WHERE id = '${budget}';
      ROLLBACK;`);
  });

  it("keeps flow identity and budget stable while permitting ordinary edits", async () => {
    await database.sql(`BEGIN; ${fixture} ${insertFlow(category, null)};
      ${reject(`UPDATE public.flows SET id = '${destination}' WHERE id = '${flow}'`, "check_violation")}
      ${reject(`UPDATE public.flows SET budget_id = '${foreignBudget}', account_id = '${foreignAccount}', category_id = '${foreignCategory}' WHERE id = '${flow}'`, "check_violation")}
      UPDATE public.flows SET id = id, budget_id = budget_id, name = 'Synthetic renamed' WHERE id = '${flow}';
      ROLLBACK;`);
  });

  it.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
    "orders category changes against flow creation under %s",
    async (isolation) => {
      const isolated = await DisposableDatabase.create();
      try {
        const { manifest, sources } = readMigrations(process.cwd());
        await isolated.sql(migrationTransaction(manifest, "local", sources));
        await isolated.sql(fixture);
        const results = await synchronizedSql(
          isolated,
          isolation,
          [
            insertFlow(category, null),
            `UPDATE public.categories SET type = 'transfer' WHERE id = '${category}'`,
          ].map((statement, index) => ({
            prepare: `CREATE FUNCTION pg_temp.change_transfer() RETURNS text LANGUAGE plpgsql AS $change$
              DECLARE rejected_constraint text;
              BEGIN ${statement}; RETURN '${index === 0 ? "created" : "changed"}';
              EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';
                WHEN deadlock_detected THEN RETURN 'deadlock';
                WHEN check_violation OR foreign_key_violation THEN
                  GET STACKED DIAGNOSTICS rejected_constraint = CONSTRAINT_NAME;
                  IF rejected_constraint IN ('fk_flows_category_kind', 'ck_flows_category_kind') THEN RETURN 'rejected'; END IF; RAISE;
              END $change$;`,
            run: "SELECT pg_temp.change_transfer()",
          })),
        );
        if (results[0] === "created") {
          expect([
            "rejected",
            ...(isolation === "REPEATABLE READ" ? ["stale-snapshot"] : []),
          ]).toContain(results[1]);
          expect(
            await isolated.sql(
              `SELECT type FROM public.categories WHERE id = '${category}'`,
            ),
          ).toBe("expense");
        } else {
          expect(results[1]).toBe("changed");
          expect([
            "rejected",
            ...(isolation === "REPEATABLE READ" ? ["stale-snapshot"] : []),
          ]).toContain(results[0]);
          expect(await isolated.sql("SELECT count(*) FROM public.flows")).toBe(
            "0",
          );
        }
        expect(
          await isolated.sql(
            "SELECT count(*) FROM public.flows f JOIN public.categories c ON c.id = f.category_id WHERE f.category_type <> c.type OR (c.type = 'transfer') <> (f.transfer_to_account_id IS NOT NULL)",
          ),
        ).toBe("0");
      } finally {
        await isolated.dispose();
      }
    },
  );
});

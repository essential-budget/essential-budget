import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { synchronizedSql } from "./database-race.js";

const budget = "00000000-0000-4000-8000-000000000001";
const foreignBudget = "00000000-0000-4000-8000-000000000002";
const first = "00000000-0000-4000-8000-000000000010";
const second = "00000000-0000-4000-8000-000000000011";
const third = "00000000-0000-4000-8000-000000000012";
const foreign = "00000000-0000-4000-8000-000000000013";
const links = ["duplicate_of_id", "adjusts_receipt_id"] as const;
const fixture = `INSERT INTO public.budgets (id, name, currency) VALUES
  ('${budget}', 'Synthetic receipt links', 'JPY'), ('${foreignBudget}', 'Synthetic foreign receipt links', 'JPY');
  INSERT INTO public.receipts (id, budget_id, currency) VALUES
  ('${first}', '${budget}', 'JPY'), ('${second}', '${budget}', 'JPY'), ('${third}', '${budget}', 'JPY'), ('${foreign}', '${foreignBudget}', 'JPY');`;
const reject = (
  statement: string,
  condition: string,
  message?: string,
) => `DO $assert$ BEGIN
  BEGIN ${statement}; EXCEPTION WHEN ${condition} THEN
    ${message ? `IF SQLERRM <> '${message}' THEN RAISE; END IF;` : ""}
    RETURN;
  END;
  RAISE EXCEPTION 'Expected receipt link rejection'; END $assert$;`;

describe("acyclic receipt duplicate and adjustment links", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "local", sources));
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  it.each(links)(
    "permits chains and detachment but rejects self and longer cycles for %s",
    async (link) => {
      await database.sql(`BEGIN; ${fixture}
      UPDATE public.receipts SET ${link} = '${first}' WHERE id = '${second}';
      UPDATE public.receipts SET ${link} = '${second}' WHERE id = '${third}';
      ${reject(`UPDATE public.receipts SET ${link} = '${first}' WHERE id = '${first}'`, "check_violation", "EB_RECEIPT_LINK_CYCLE")}
      ${reject(`UPDATE public.receipts SET ${link} = '${third}' WHERE id = '${first}'`, "check_violation", "EB_RECEIPT_LINK_CYCLE")}
      ${reject(`UPDATE public.receipts SET ${link} = '${third}' WHERE id = '${second}'`, "check_violation", "EB_RECEIPT_LINK_CYCLE")}
      UPDATE public.receipts SET ${link} = NULL WHERE id = '${second}';
      UPDATE public.receipts SET ${link} = '${third}' WHERE id = '${first}';
      UPDATE public.receipts SET merchant_raw = 'Synthetic renamed evidence' WHERE id = '${first}';
      ROLLBACK;`);
    },
  );

  it("preserves receipt identity, scope and existing foreign-reference protections", async () => {
    await database.sql(`BEGIN; ${fixture}
      ${reject(`UPDATE public.receipts SET id = '00000000-0000-4000-8000-000000000099' WHERE id = '${first}'`, "check_violation", "EB_IMMUTABLE_IDENTITY")}
      ${reject(`UPDATE public.receipts SET budget_id = '${foreignBudget}' WHERE id = '${first}'`, "check_violation", "EB_IMMUTABLE_IDENTITY")}
      ${links.map((link) => reject(`UPDATE public.receipts SET ${link} = '${foreign}' WHERE id = '${first}'`, "foreign_key_violation")).join("\n")}
      ${links.map((link) => reject(`UPDATE public.receipts SET ${link} = '00000000-0000-4000-8000-000000000099' WHERE id = '${first}'`, "foreign_key_violation")).join("\n")}
      UPDATE public.receipts SET id = id, budget_id = budget_id WHERE id = '${first}';
      ROLLBACK;`);
  });

  it("detaches deleted originals and allows explicit deletion of the whole budget", async () => {
    await database.sql(`BEGIN; ${fixture}
      UPDATE public.receipts SET duplicate_of_id = '${first}', adjusts_receipt_id = '${first}' WHERE id = '${second}';
      UPDATE public.receipts SET duplicate_of_id = '${second}', adjusts_receipt_id = '${second}' WHERE id = '${third}';
      DELETE FROM public.receipts WHERE id = '${first}';
      DO $assert$ BEGIN
        IF EXISTS (SELECT 1 FROM public.receipts WHERE id = '${second}' AND (duplicate_of_id IS NOT NULL OR adjusts_receipt_id IS NOT NULL)) THEN
          RAISE EXCEPTION 'Deleted original left live link'; END IF;
        IF NOT EXISTS (SELECT 1 FROM public.receipts WHERE id = '${third}' AND duplicate_of_id = '${second}' AND adjusts_receipt_id = '${second}') THEN
          RAISE EXCEPTION 'Deletion damaged unrelated ancestry'; END IF;
      END $assert$;
      DELETE FROM public.budgets WHERE id = '${budget}';
      DO $assert$ BEGIN IF EXISTS (SELECT 1 FROM public.receipts WHERE budget_id = '${budget}') THEN RAISE EXCEPTION 'Budget deletion retained receipts'; END IF; END $assert$;
      ROLLBACK;`);
  });

  it.each(
    links.flatMap((link) =>
      (["READ COMMITTED", "REPEATABLE READ"] as const).map((isolation) => ({
        link,
        isolation,
      })),
    ),
  )(
    "rejects opposing $link changes under $isolation",
    async ({ link, isolation }) => {
      const isolated = await DisposableDatabase.create();
      try {
        const { manifest, sources } = readMigrations(process.cwd());
        await isolated.sql(migrationTransaction(manifest, "local", sources));
        await isolated.sql(fixture);
        const results = await synchronizedSql(
          isolated,
          isolation,
          [
            [first, second],
            [second, first],
          ].map(([id, parent]) => ({
            prepare: `CREATE FUNCTION pg_temp.link_receipt() RETURNS text LANGUAGE plpgsql AS $link$
          BEGIN UPDATE public.receipts SET ${link} = '${parent}' WHERE id = '${id}'; RETURN 'changed';
          EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';
            WHEN deadlock_detected THEN RETURN 'deadlock';
            WHEN check_violation THEN IF SQLERRM = 'EB_RECEIPT_LINK_CYCLE' THEN RETURN 'rejected'; END IF; RAISE;
          END $link$;`,
            run: "SELECT pg_temp.link_receipt()",
          })),
        );
        expect(results.sort()).toEqual([
          "changed",
          isolation === "READ COMMITTED" ? "rejected" : "stale-snapshot",
        ]);
        expect(
          await isolated.sql(
            `SELECT count(*) FROM public.receipts WHERE ${link} IS NOT NULL`,
          ),
        ).toBe("1");
        expect(
          await isolated.sql(
            `SELECT count(*) FROM public.receipts a JOIN public.receipts b ON a.${link} = b.id WHERE b.${link} = a.id`,
          ),
        ).toBe("0");
      } finally {
        await isolated.dispose();
      }
    },
  );
});

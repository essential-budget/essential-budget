import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { synchronizedSql } from "./database-race.js";

const budget = "00000000-0000-4000-8000-000000000001";
const root = "00000000-0000-4000-8000-000000000010";
const other = "00000000-0000-4000-8000-000000000011";
const child = "00000000-0000-4000-8000-000000000012";
const fixture = `INSERT INTO public.budgets (id, name, currency) VALUES ('${budget}', 'Synthetic category budget', 'JPY');
  INSERT INTO public.categories (id, budget_id, name, type) VALUES ('${root}', '${budget}', 'Synthetic root', 'expense'), ('${other}', '${budget}', 'Synthetic other root', 'expense');`;
const reject = (statement: string, message: string) => `DO $assert$ BEGIN
  BEGIN ${statement}; EXCEPTION WHEN check_violation THEN IF SQLERRM = '${message}' THEN RETURN; END IF; RAISE; END;
  RAISE EXCEPTION 'Expected category rejection'; END $assert$;`;

describe("authoritative two-level category tree", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "local", sources));
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  it("permits roots and children, but rejects third levels and nesting a parent with children", async () => {
    await database.sql(`BEGIN; ${fixture}
      INSERT INTO public.categories (id, budget_id, parent_id, name, type) VALUES ('${child}', '${budget}', '${root}', 'Synthetic child', 'expense');
      ${reject(`INSERT INTO public.categories (budget_id, parent_id, name, type) VALUES ('${budget}', '${child}', 'Synthetic grandchild', 'expense')`, "EB_CATEGORY_DEPTH")}
      ${reject(`UPDATE public.categories SET parent_id = '${other}' WHERE id = '${root}'`, "EB_CATEGORY_DEPTH")}
      ${reject(`UPDATE public.categories SET parent_id = '${child}' WHERE id = '${root}'`, "EB_CATEGORY_DEPTH")}
      ${reject(`UPDATE public.categories SET parent_id = id WHERE id = '${other}'`, "EB_CATEGORY_CYCLE")}
      UPDATE public.categories SET parent_id = '${other}' WHERE id = '${child}';
      UPDATE public.categories SET name = 'Synthetic renamed' WHERE id = '${child}';
      UPDATE public.categories SET parent_id = NULL WHERE id = '${child}';
      UPDATE public.categories SET parent_id = '${root}' WHERE id = '${other}';
      ROLLBACK;`);
  });

  it("preserves category identity and same-budget/type parent constraints", async () => {
    await database.sql(`BEGIN; ${fixture}
      INSERT INTO public.budgets (id, name, currency) VALUES ('00000000-0000-4000-8000-000000000002', 'Synthetic second budget', 'JPY');
      ${reject(`UPDATE public.categories SET id = '${child}' WHERE id = '${root}'`, "EB_IMMUTABLE_IDENTITY")}
      ${reject(`UPDATE public.categories SET budget_id = '00000000-0000-4000-8000-000000000002' WHERE id = '${root}'`, "EB_IMMUTABLE_IDENTITY")}
      DO $assert$ BEGIN
        BEGIN INSERT INTO public.categories (budget_id, parent_id, name, type) VALUES ('00000000-0000-4000-8000-000000000002', '${root}', 'Synthetic foreign parent', 'expense');
          EXCEPTION WHEN foreign_key_violation THEN IF SQLERRM = 'EB_CATEGORY_PARENT_NOT_FOUND' THEN RETURN; END IF; RAISE; END;
        RAISE EXCEPTION 'Expected foreign parent rejection'; END $assert$;
      DO $assert$ BEGIN
        BEGIN INSERT INTO public.categories (budget_id, parent_id, name, type) VALUES ('${budget}', '${root}', 'Synthetic mismatched type', 'income');
          EXCEPTION WHEN foreign_key_violation THEN RETURN; END;
        RAISE EXCEPTION 'Expected parent type rejection'; END $assert$;
      ROLLBACK;`);
  });

  it("retains a referenced parent and allows explicit deletion of the complete budget", async () => {
    await database.sql(`BEGIN; ${fixture}
      INSERT INTO public.categories (id, budget_id, parent_id, name, type) VALUES ('${child}', '${budget}', '${root}', 'Synthetic child', 'expense');
      DO $assert$ BEGIN
        BEGIN DELETE FROM public.categories WHERE id = '${root}'; EXCEPTION WHEN foreign_key_violation THEN RETURN; END;
        RAISE EXCEPTION 'Expected referenced parent retention'; END $assert$;
      DELETE FROM public.budgets WHERE id = '${budget}';
      DO $assert$ BEGIN
        IF EXISTS (SELECT 1 FROM public.categories WHERE budget_id = '${budget}') OR EXISTS (SELECT 1 FROM eb_private.budget_guards WHERE budget_id = '${budget}') THEN
          RAISE EXCEPTION 'Budget deletion left structural state'; END IF;
      END $assert$; ROLLBACK;`);
  });

  it.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
    "rejects competing cycle-forming moves under %s",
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
            [root, other],
            [other, root],
          ].map(([id, parent]) => ({
            prepare: `CREATE FUNCTION pg_temp.move_category() RETURNS text LANGUAGE plpgsql AS $move$
          BEGIN UPDATE public.categories SET parent_id = '${parent}' WHERE id = '${id}'; RETURN 'changed';
          EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';
            WHEN deadlock_detected THEN RETURN 'deadlock';
            WHEN check_violation THEN IF SQLERRM = 'EB_CATEGORY_DEPTH' THEN RETURN 'rejected'; END IF; RAISE;
          END $move$;`,
            run: "SELECT pg_temp.move_category()",
          })),
        );
        expect(results.sort()).toEqual([
          "changed",
          isolation === "READ COMMITTED" ? "rejected" : "stale-snapshot",
        ]);
        expect(
          await isolated.sql(
            "SELECT count(*) FROM public.categories WHERE parent_id IS NOT NULL",
          ),
        ).toBe("1");
        expect(
          await isolated.sql(
            "SELECT count(*) FROM public.categories c JOIN public.categories p ON p.id = c.parent_id WHERE p.parent_id IS NOT NULL",
          ),
        ).toBe("0");
      } finally {
        await isolated.dispose();
      }
    },
  );
});

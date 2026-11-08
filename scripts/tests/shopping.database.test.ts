import { afterAll, beforeAll, describe, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";

const fixture = `
  INSERT INTO public.users (id) VALUES ('00000000-0000-4000-8000-000000000001'), ('00000000-0000-4000-8000-000000000002');
  INSERT INTO public.budgets (id, name, currency) VALUES
    ('00000000-0000-4000-8000-000000000010', 'Synthetic shopping', 'JPY'),
    ('00000000-0000-4000-8000-000000000011', 'Synthetic foreign shopping', 'BHD');
  INSERT INTO public.budget_access (budget_id, user_id, role) VALUES ('00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000001', 'edit');
  INSERT INTO public.shopping_lists (id, budget_id, name) VALUES ('00000000-0000-4000-8000-000000000020', '00000000-0000-4000-8000-000000000010', 'Synthetic groceries');
  INSERT INTO public.shopping_items (id, budget_id, list_id, name, quantity) VALUES ('00000000-0000-4000-8000-000000000030', '00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000020', 'Synthetic item', 0.125);
  INSERT INTO public.recipes (id, budget_id, title) VALUES
    ('00000000-0000-4000-8000-000000000040', '00000000-0000-4000-8000-000000000010', 'Synthetic recipe'),
    ('00000000-0000-4000-8000-000000000041', '00000000-0000-4000-8000-000000000011', 'Synthetic foreign recipe');
`;
const reject = (statement: string, condition: string) => `
  DO $assert$ BEGIN
    BEGIN ${statement}; EXCEPTION WHEN ${condition} THEN RETURN; END;
    RAISE EXCEPTION 'Expected constraint rejection';
  END $assert$;
`;

describe("shopping and recipe baseline", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "local", sources));
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  it("requires eligible assignees/checkers and clears their IDs after revocation", async () => {
    await database.sql(`BEGIN; ${fixture}
      ${reject("UPDATE public.shopping_items SET assigned_to = '00000000-0000-4000-8000-000000000002'", "foreign_key_violation")}
      ${reject("UPDATE public.shopping_items SET checked = true, checked_at = CURRENT_TIMESTAMP, checked_by = '00000000-0000-4000-8000-000000000002'", "foreign_key_violation")}
      ${reject("UPDATE public.shopping_items SET checked = true", "check_violation")}
      ${reject("UPDATE public.shopping_items SET checked_by = '00000000-0000-4000-8000-000000000001'", "check_violation")}
      ${reject("UPDATE public.shopping_items SET quantity = 0", "check_violation")}
      ${reject("UPDATE public.shopping_items SET manual_unit_price = -1", "check_violation")}
      ${reject("UPDATE public.shopping_items SET budget_id = '00000000-0000-4000-8000-000000000011'", "foreign_key_violation")}
      UPDATE public.shopping_items SET checked = true, checked_at = CURRENT_TIMESTAMP, checked_by = '00000000-0000-4000-8000-000000000001', assigned_to = '00000000-0000-4000-8000-000000000001';
      DELETE FROM public.budget_access;
      DO $assert$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM public.shopping_items WHERE checked AND checked_at IS NOT NULL AND checked_by IS NULL AND assigned_to IS NULL) THEN
          RAISE EXCEPTION 'Revocation retained assignment or erased completed state';
        END IF;
      END $assert$;
      ROLLBACK;`);
  });

  it("requires scoped closeout evidence and protects its receipt until coordination", async () => {
    await database.sql(`BEGIN; ${fixture}
      INSERT INTO public.receipts (id, budget_id, currency) VALUES
        ('00000000-0000-4000-8000-000000000050', '00000000-0000-4000-8000-000000000010', 'JPY'),
        ('00000000-0000-4000-8000-000000000051', '00000000-0000-4000-8000-000000000011', 'BHD');
      ${reject("UPDATE public.shopping_items SET actual_unit_price = 100", "check_violation")}
      ${reject("UPDATE public.shopping_items SET closed_out_receipt_id = '00000000-0000-4000-8000-000000000050'", "check_violation")}
      ${reject("UPDATE public.shopping_items SET closed_out_receipt_id = '00000000-0000-4000-8000-000000000051', closeout_snapshot = '{}'", "foreign_key_violation")}
      UPDATE public.shopping_items SET closed_out_receipt_id = '00000000-0000-4000-8000-000000000050', closeout_snapshot = '{"name":"Synthetic item","quantity":"0.125"}', actual_unit_price = 100, planned_unit_price = 125;
      ${reject("UPDATE public.shopping_items SET closeout_snapshot = '[]'", "check_violation")}
      ${reject("DELETE FROM public.receipts WHERE currency = 'JPY'", "foreign_key_violation")}
      ROLLBACK;`);
  });

  it("keeps ingredients/images in their recipe budget with at most one primary image", async () => {
    await database.sql(`BEGIN; ${fixture}
      INSERT INTO public.recipe_ingredients (budget_id, recipe_id, name, quantity) VALUES ('00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000040', 'Synthetic ingredient', 0.25);
      ${reject("UPDATE public.recipe_ingredients SET recipe_id = '00000000-0000-4000-8000-000000000041'", "foreign_key_violation")}
      ${reject("UPDATE public.recipe_ingredients SET quantity = 'NaN'", "check_violation")}
      ${reject("UPDATE public.recipes SET servings = 0", "check_violation")}
      ${reject("UPDATE public.recipes SET prep_minutes = -1", "check_violation")}
      INSERT INTO public.file_objects (id, budget_id, kind, mime_type, sha256, byte_size, width, height) VALUES
        ('00000000-0000-4000-8000-000000000060', '00000000-0000-4000-8000-000000000010', 'image', 'image/png', repeat('a',64), 512, 32, 32),
        ('00000000-0000-4000-8000-000000000061', '00000000-0000-4000-8000-000000000010', 'image', 'image/png', repeat('b',64), 512, 32, 32),
        ('00000000-0000-4000-8000-000000000062', '00000000-0000-4000-8000-000000000011', 'image', 'image/png', repeat('c',64), 512, 32, 32);
      UPDATE public.file_objects SET state='confirmed',confirmed_at=CURRENT_TIMESTAMP WHERE state='pending';
      INSERT INTO public.recipe_images (budget_id, recipe_id, object_id, is_primary) VALUES
        ('00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000040', '00000000-0000-4000-8000-000000000060', true),
        ('00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000040', '00000000-0000-4000-8000-000000000061', false);
      ${reject("UPDATE public.recipe_images SET is_primary = true", "unique_violation")}
      ${reject("UPDATE public.recipe_images SET object_id = '00000000-0000-4000-8000-000000000062' WHERE NOT is_primary", "foreign_key_violation")}
      ${reject("DELETE FROM public.file_objects WHERE id = '00000000-0000-4000-8000-000000000060'", "foreign_key_violation")}
      ROLLBACK;`);
  });
});

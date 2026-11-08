import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";

const fixture = `
  INSERT INTO public.users (id) VALUES ('00000000-0000-4000-8000-000000000001'), ('00000000-0000-4000-8000-000000000002');
  INSERT INTO public.budgets (id, name, currency) VALUES ('00000000-0000-4000-8000-000000000010', 'Synthetic product budget', 'JPY');
  INSERT INTO public.product_records (id, owner_user_id, gtin, gtin_provenance) VALUES
    ('00000000-0000-4000-8000-000000000020', '00000000-0000-4000-8000-000000000001', '00000000000017', 'typed');
`;
const reject = (statement: string, condition: string) => `
  DO $assert$ BEGIN
    BEGIN ${statement}; EXCEPTION WHEN ${condition} THEN RETURN; END;
    RAISE EXCEPTION 'Expected constraint rejection';
  END $assert$;
`;

describe("product evidence constraints", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "local", sources));
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  it("checks canonical GTIN digits without treating validity as decoding evidence", async () => {
    // Synthetic data digits have weighted sums 3, 1 and 109 respectively.
    expect(
      await database.sql(`SELECT jsonb_build_array(
        eb_private.fn_valid_gtin14('00000000000017'),
        eb_private.fn_valid_gtin14('00000000000109'),
        eb_private.fn_valid_gtin14('12345678901231'),
        eb_private.fn_valid_gtin14('00000000000000'),
        eb_private.fn_valid_gtin14('1234567890123'),
        eb_private.fn_valid_gtin14('123456789012345'),
        eb_private.fn_valid_gtin14('1234567890123x'),
        eb_private.fn_valid_gtin14(NULL))`),
    ).toBe("[true, true, true, false, false, false, false, null]");
    // Every one-digit substitution must fail, including a changed check digit.
    expect(
      await database.sql(`SELECT count(*) FROM generate_series(1,14) position CROSS JOIN generate_series(0,9) digit
        WHERE digit::text <> substr('12345678901231', position, 1)
        AND eb_private.fn_valid_gtin14(overlay('12345678901231' placing digit::text from position for 1))`),
    ).toBe("0");
    await database.sql(`BEGIN; ${fixture}
      ${reject("UPDATE public.product_records SET gtin = '00000000000018'", "check_violation")}
      ${reject("UPDATE public.product_records SET gtin_provenance = 'model_guessed'", "check_violation")}
      ROLLBACK;`);
  });

  it("requires coherent value/provenance pairs and bounded exact quantities", async () => {
    await database.sql(`BEGIN; ${fixture}
      UPDATE public.product_records SET name = 'Synthetic café', name_provenance = 'typed', size_quantity = 0.125, size_unit = 'kg', size_provenance = 'camera_read', pack_count = 2;
      DO $assert$ BEGIN
        IF (SELECT size_quantity FROM public.product_records) <> 0.125 THEN RAISE EXCEPTION 'Fractional quantity lost precision'; END IF;
      END $assert$;
      UPDATE public.product_records SET size_quantity = 9007199254740991;
      DO $assert$ BEGIN
        IF (SELECT size_quantity FROM public.product_records) <> 9007199254740991 THEN RAISE EXCEPTION 'Quantity upper bound lost precision'; END IF;
      END $assert$;
      UPDATE public.product_records SET size_quantity = 0.00000001;
      DO $assert$ BEGIN
        IF (SELECT size_quantity FROM public.product_records) <> 0.00000001 THEN RAISE EXCEPTION 'Quantity lower scale lost precision'; END IF;
      END $assert$;
      ${reject("UPDATE public.product_records SET name_provenance = NULL", "check_violation")}
      ${reject("UPDATE public.product_records SET size_unit = NULL", "check_violation")}
      ${reject("UPDATE public.product_records SET size_provenance = NULL", "check_violation")}
      ${reject("UPDATE public.product_records SET size_quantity = 0", "check_violation")}
      ${reject("UPDATE public.product_records SET size_quantity = 'NaN'", "check_violation")}
      ${reject("UPDATE public.product_records SET size_quantity = 9007199254740992", "check_violation")}
      ${reject("UPDATE public.product_records SET pack_count = 1", "check_violation")}
      ${reject("UPDATE public.product_records SET photo_provenance = 'camera_read'", "check_violation")}
      UPDATE public.product_records SET size_quantity = NULL, size_unit = NULL;
      ${reject("UPDATE public.product_records SET pack_count = NULL", "check_violation")}
      ROLLBACK;`);
  });

  it("isolates personal/budget evidence and cascades deletion without ownerless facts", async () => {
    await database.sql(`BEGIN; ${fixture}
      INSERT INTO public.product_records (budget_id, gtin, gtin_provenance) VALUES ('00000000-0000-4000-8000-000000000010', '00000000000017', 'remembered');
      INSERT INTO public.product_pairings (owner_user_id, merchant_key, abbreviation, gtin, provenance) VALUES
        ('00000000-0000-4000-8000-000000000001', 'SYNTHETIC MERCHANT', 'SYNTH ITEM', '00000000000017', 'typed');
      INSERT INTO public.product_names (owner_user_id, merchant_key, abbreviation, name, provenance) VALUES
        ('00000000-0000-4000-8000-000000000001', 'SYNTHETIC MERCHANT', 'SYNTH ITEM', 'Synthetic remembered item', 'typed');
      ${reject("UPDATE public.product_records SET owner_user_id = NULL WHERE budget_id IS NULL", "check_violation")}
      ${reject("UPDATE public.product_records SET budget_id = '00000000-0000-4000-8000-000000000010' WHERE owner_user_id IS NOT NULL", "check_violation")}
      ${reject("UPDATE public.product_pairings SET owner_user_id = '00000000-0000-4000-8000-000000000002'", "foreign_key_violation")}
      ${reject("INSERT INTO public.product_names (owner_user_id, merchant_key, abbreviation, name, provenance) SELECT owner_user_id, merchant_key, abbreviation, name, provenance FROM public.product_names", "unique_violation")}
      ${reject("UPDATE public.product_names SET abbreviation = NULL", "check_violation")}
      INSERT INTO public.file_objects (id, owner_user_id, kind, mime_type, sha256, byte_size, width, height) VALUES
        ('00000000-0000-4000-8000-000000000030', '00000000-0000-4000-8000-000000000002', 'image', 'image/png', repeat('a',64), 512, 32, 32);
      UPDATE public.file_objects SET state='confirmed',confirmed_at=CURRENT_TIMESTAMP WHERE state='pending';
      ${reject("UPDATE public.product_records SET photo_id = '00000000-0000-4000-8000-000000000030', photo_provenance = 'camera_read' WHERE owner_user_id IS NOT NULL", "foreign_key_violation")}
      DELETE FROM public.users WHERE id = '00000000-0000-4000-8000-000000000001';
      DO $assert$ BEGIN
        IF (SELECT count(*) FROM public.product_records) <> 1 OR EXISTS (SELECT 1 FROM public.product_records WHERE budget_id IS NULL)
          OR EXISTS (SELECT 1 FROM public.product_pairings) OR EXISTS (SELECT 1 FROM public.product_names) THEN
          RAISE EXCEPTION 'Personal evidence deletion leaked or removed unrelated facts';
        END IF;
      END $assert$;
      ROLLBACK;`);
  });
});

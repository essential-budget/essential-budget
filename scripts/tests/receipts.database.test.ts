import { afterAll, beforeAll, describe, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";

const fixture = `
  INSERT INTO public.budgets (id, name, currency) VALUES
    ('00000000-0000-4000-8000-000000000010', 'Synthetic receipts', 'JPY'),
    ('00000000-0000-4000-8000-000000000011', 'Synthetic foreign receipts', 'BHD');
  INSERT INTO public.receipts (id, budget_id, currency) VALUES
    ('00000000-0000-4000-8000-000000000020', '00000000-0000-4000-8000-000000000010', 'JPY'),
    ('00000000-0000-4000-8000-000000000021', '00000000-0000-4000-8000-000000000011', 'BHD');
  INSERT INTO public.receipt_lines (id, budget_id, receipt_id, line_number, raw_text, total_price) VALUES
    ('00000000-0000-4000-8000-000000000030', '00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000020', 1, 'Synthetic receipt line', 1250),
    ('00000000-0000-4000-8000-000000000031', '00000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000021', 1, 'Synthetic foreign line', 1250);
`;
const reject = (statement: string, condition: string) => `
  DO $assert$ BEGIN
    BEGIN ${statement}; EXCEPTION WHEN ${condition} THEN RETURN; END;
    RAISE EXCEPTION 'Expected constraint rejection';
  END $assert$;
`;

describe("receipt baseline boundaries", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "local", sources));
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  it("keeps incomplete parsing distinct and accepts signed refund evidence", async () => {
    await database.sql(`BEGIN; ${fixture}
      ${reject("UPDATE public.receipts SET parse_status = 'complete'", "check_violation")}
      UPDATE public.receipts SET parse_status = 'held';
      UPDATE public.receipts SET parse_status = 'complete', date = '2026-10-01', total = -1250, fingerprint = 'synthetic-refund';
      UPDATE public.receipt_lines SET total_price = -1250, printed_product_code = 'PRINTED-123';
      ${reject("UPDATE public.receipts SET currency = 'BHD' WHERE currency = 'JPY'", "foreign_key_violation")}
      ${reject("UPDATE public.receipts SET total = 9007199254740992", "check_violation")}
      ${reject("UPDATE public.receipts SET confidence = 'NaN'", "check_violation")}
      ${reject("UPDATE public.receipts SET duplicate_of_id = id", "check_violation")}
      ${reject("UPDATE public.receipts SET adjusts_receipt_id = id", "check_violation")}
      ${reject("UPDATE public.receipts SET adjusts_receipt_id = '00000000-0000-4000-8000-000000000021' WHERE id = '00000000-0000-4000-8000-000000000020'", "foreign_key_violation")}
      ${reject("UPDATE public.receipt_lines SET size_provenance = 'decoder_verified'", "check_violation")}
      ROLLBACK;`);
  });

  it("rejects foreign images, duplicate line order and mismatched posting composition", async () => {
    await database.sql(`BEGIN; ${fixture}
      INSERT INTO public.file_objects (id, budget_id, kind, mime_type, sha256, byte_size, width, height) VALUES
        ('00000000-0000-4000-8000-000000000040', '00000000-0000-4000-8000-000000000011', 'image', 'image/png', repeat('b',64), 512, 32, 32);
      UPDATE public.file_objects SET state='confirmed',confirmed_at=CURRENT_TIMESTAMP WHERE state='pending';
      ${reject("INSERT INTO public.receipt_images (receipt_id, budget_id, object_id, position) VALUES ('00000000-0000-4000-8000-000000000020', '00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000040', 1)", "foreign_key_violation")}
      ${reject("UPDATE public.receipts SET thumbnail_id = '00000000-0000-4000-8000-000000000040' WHERE currency = 'JPY'", "foreign_key_violation")}
      ${reject("INSERT INTO public.receipt_lines (budget_id, receipt_id, line_number, raw_text, total_price) SELECT budget_id, receipt_id, line_number, raw_text, total_price FROM public.receipt_lines", "unique_violation")}
      ${reject("UPDATE public.receipt_lines SET receipt_id = '00000000-0000-4000-8000-000000000021', line_number = 2 WHERE id = '00000000-0000-4000-8000-000000000030'", "foreign_key_violation")}
      INSERT INTO public.receipt_postings (id, budget_id, receipt_id, amount, state) VALUES
        ('00000000-0000-4000-8000-000000000050', '00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000020', 1250, 'inert');
      INSERT INTO public.receipt_posting_lines (posting_id, budget_id, receipt_id, line_id, amount) VALUES
        ('00000000-0000-4000-8000-000000000050', '00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000020', '00000000-0000-4000-8000-000000000030', 1250);
      ${reject("UPDATE public.receipt_posting_lines SET line_id = '00000000-0000-4000-8000-000000000031'", "foreign_key_violation")}
      ${reject("DELETE FROM public.receipt_lines WHERE id = '00000000-0000-4000-8000-000000000030'", "foreign_key_violation")}
      ${reject("DELETE FROM public.receipts WHERE id = '00000000-0000-4000-8000-000000000020'", "foreign_key_violation")}
      ROLLBACK;`);
  });

  it("requires paired occurrence identity and separates exclusions from merchant routing", async () => {
    await database.sql(`BEGIN; ${fixture}
      INSERT INTO public.accounts (id, budget_id, name, type) VALUES ('00000000-0000-4000-8000-000000000060', '00000000-0000-4000-8000-000000000010', 'Synthetic checking', 'checking');
      INSERT INTO public.categories (id, budget_id, name, type) VALUES ('00000000-0000-4000-8000-000000000061', '00000000-0000-4000-8000-000000000010', 'Synthetic expense', 'expense');
      INSERT INTO public.flows (id, budget_id, account_id, category_id, name) VALUES ('00000000-0000-4000-8000-000000000062', '00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000060', '00000000-0000-4000-8000-000000000061', 'Synthetic flow');
      INSERT INTO public.schedules (id, budget_id, flow_id, amount, kind, one_time_date) VALUES ('00000000-0000-4000-8000-000000000063', '00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000062', 1250, 'one-time', '2026-10-01');
      ${reject("UPDATE public.receipts SET position = 1 WHERE currency = 'JPY'", "check_violation")}
      ${reject("UPDATE public.receipts SET live_schedule_id = '00000000-0000-4000-8000-000000000063' WHERE currency = 'JPY'", "check_violation")}
      INSERT INTO public.receipt_postings (budget_id, receipt_id, amount, state) VALUES ('00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000020', 1250, 'inert');
      ${reject("UPDATE public.receipt_postings SET live_schedule_id = '00000000-0000-4000-8000-000000000063'", "check_violation")}
      UPDATE public.receipts SET schedule_id = '00000000-0000-4000-8000-000000000063', live_schedule_id = '00000000-0000-4000-8000-000000000063', position = 1 WHERE currency = 'JPY';
      DELETE FROM public.schedules;
      DO $assert$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM public.receipts WHERE currency = 'JPY' AND schedule_id = '00000000-0000-4000-8000-000000000063' AND position = 1 AND live_schedule_id IS NULL) THEN
          RAISE EXCEPTION 'Receipt lost original occurrence identity';
        END IF;
      END $assert$;
      INSERT INTO public.receipt_sync_rules (budget_id, kind, rule_key, taxonomy_version) VALUES ('00000000-0000-4000-8000-000000000010', 'product-exclusion', 'synthetic-product', 1);
      ${reject("UPDATE public.receipt_sync_rules SET flow_id = '00000000-0000-4000-8000-000000000062'", "check_violation")}
      ${reject("UPDATE public.receipt_sync_rules SET taxonomy_version = 0", "check_violation")}
      UPDATE public.receipt_sync_rules SET kind = 'merchant', taxonomy_version = 0, flow_id = '00000000-0000-4000-8000-000000000062';
      ${reject("INSERT INTO public.product_mappings (budget_id, product_key, flow_id) VALUES ('00000000-0000-4000-8000-000000000011', 'synthetic-product', '00000000-0000-4000-8000-000000000062')", "foreign_key_violation")}
      ROLLBACK;`);
  });
});

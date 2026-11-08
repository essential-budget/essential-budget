import { afterAll, beforeAll, describe, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";

const fixture = `
  INSERT INTO public.users (id) VALUES ('00000000-0000-4000-8000-000000000001'), ('00000000-0000-4000-8000-000000000002');
  INSERT INTO public.budgets (id, name, currency) VALUES
    ('00000000-0000-4000-8000-000000000010', 'Synthetic yen budget', 'JPY'),
    ('00000000-0000-4000-8000-000000000011', 'Synthetic dinar budget', 'BHD');
  INSERT INTO public.bank_connections (id, budget_id, owner_user_id) VALUES
    ('00000000-0000-4000-8000-000000000020', '00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000001'),
    ('00000000-0000-4000-8000-000000000021', '00000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000002');
  INSERT INTO public.bank_accounts (id, budget_id, connection_id, external_id, name, currency) VALUES
    ('00000000-0000-4000-8000-000000000030', '00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000020', 'same-source-id', 'Synthetic bank account', 'JPY'),
    ('00000000-0000-4000-8000-000000000031', '00000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000021', 'same-source-id', 'Synthetic second bank account', 'BHD');
  INSERT INTO public.accounts (id, budget_id, name, type, bank_account_id) VALUES
    ('00000000-0000-4000-8000-000000000040', '00000000-0000-4000-8000-000000000010', 'Synthetic linked account', 'checking', '00000000-0000-4000-8000-000000000030');
`;
const reject = (statement: string, condition: string) => `
  DO $assert$ BEGIN
    BEGIN ${statement}; EXCEPTION WHEN ${condition} THEN RETURN; END;
    RAISE EXCEPTION 'Expected constraint rejection';
  END $assert$;
`;

describe("banking baseline identity and scope", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "local", sources));
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  it("keeps external IDs connection-scoped and rejects cross-budget or currency bindings", async () => {
    await database.sql(`BEGIN; ${fixture}
      ${reject("UPDATE public.bank_accounts SET connection_id = '00000000-0000-4000-8000-000000000021', external_id = 'synthetic-unoccupied-id' WHERE id = '00000000-0000-4000-8000-000000000030'", "foreign_key_violation")}
      ${reject("UPDATE public.bank_accounts SET currency = 'BHD' WHERE id = '00000000-0000-4000-8000-000000000030'", "foreign_key_violation")}
      ${reject("UPDATE public.accounts SET bank_account_id = '00000000-0000-4000-8000-000000000031'", "foreign_key_violation")}
      ${reject("INSERT INTO public.accounts (budget_id, name, type, bank_account_id) VALUES ('00000000-0000-4000-8000-000000000010', 'Synthetic duplicate link', 'checking', '00000000-0000-4000-8000-000000000030')", "unique_violation")}
      ROLLBACK;`);
  });

  it("preserves legitimate identical transactions and durable source namespaces after account deletion", async () => {
    await database.sql(`BEGIN; ${fixture}
      INSERT INTO public.source_identities (id, budget_id, account_id, source, source_account_key, source_key, canonical_content) VALUES
        ('00000000-0000-4000-8000-000000000050', '00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000040', 'file', 'synthetic-account-a', 'synthetic-row-1', '{"amount":-1250}'),
        ('00000000-0000-4000-8000-000000000051', '00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000040', 'file', 'synthetic-account-a', 'synthetic-row-2', '{"amount":-1250}');
      INSERT INTO public.bank_transactions (budget_id, account_id, source_identity_id, source_kind, posted_date, description, amount, currency) VALUES
        ('00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000040', '00000000-0000-4000-8000-000000000050', 'file', '2026-10-01', 'Synthetic identical purchase', -1250, 'JPY'),
        ('00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000040', '00000000-0000-4000-8000-000000000051', 'file', '2026-10-01', 'Synthetic identical purchase', -1250, 'JPY');
      ${reject("INSERT INTO public.source_identities (budget_id, source, source_account_key, source_key) VALUES ('00000000-0000-4000-8000-000000000010', 'file', 'synthetic-account-a', 'synthetic-row-1')", "unique_violation")}
      ${reject("UPDATE public.bank_transactions SET source_identity_id = '00000000-0000-4000-8000-000000000050'", "unique_violation")}
      ${reject("UPDATE public.source_identities SET hash_version = 0", "check_violation")}
      DELETE FROM public.accounts WHERE id = '00000000-0000-4000-8000-000000000040';
      DO $assert$ BEGIN
        IF (SELECT count(*) FROM public.bank_transactions WHERE account_id IS NULL) <> 2
          OR (SELECT count(*) FROM public.source_identities WHERE account_id IS NULL AND source_account_key = 'synthetic-account-a') <> 2 THEN
          RAISE EXCEPTION 'Account deletion lost import identities';
        END IF;
      END $assert$;
      ROLLBACK;`);
  });

  it("requires disabling and clearing the credential reference before the owning user disappears", async () => {
    await database.sql(`BEGIN; ${fixture}
      ${reject("UPDATE public.bank_connections SET state = 'ready'", "check_violation")}
      ${reject("DELETE FROM public.users WHERE id = '00000000-0000-4000-8000-000000000001'", "check_violation")}
      UPDATE public.bank_connections SET state = 'disabled', secret_ref = NULL WHERE owner_user_id = '00000000-0000-4000-8000-000000000001';
      DELETE FROM public.users WHERE id = '00000000-0000-4000-8000-000000000001';
      DO $assert$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM public.bank_connections WHERE id = '00000000-0000-4000-8000-000000000020' AND owner_user_id IS NULL AND secret_ref IS NULL AND state = 'disabled') THEN
          RAISE EXCEPTION 'Connection cleanup state changed';
        END IF;
      END $assert$;
      ROLLBACK;`);
  });
});

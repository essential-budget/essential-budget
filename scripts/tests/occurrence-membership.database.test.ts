import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { synchronizedSql } from "./database-race.js";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const budget = id(1),
  account = id(10),
  category = id(20),
  flow = id(30),
  otherFlow = id(31);
const schedule = id(40),
  otherSchedule = id(41),
  history = id(50),
  change = id(60),
  source = id(70),
  transaction = id(80),
  receipt = id(90);
const fixture = `
  INSERT INTO public.budgets (id, name, currency) VALUES ('${budget}', 'Synthetic occurrence budget', 'JPY');
  INSERT INTO public.accounts (id, budget_id, name, type) VALUES ('${account}', '${budget}', 'Synthetic account', 'checking');
  INSERT INTO public.categories (id, budget_id, name, type) VALUES ('${category}', '${budget}', 'Synthetic category', 'expense');
  INSERT INTO public.flows (id, budget_id, account_id, category_id, name) VALUES
    ('${flow}', '${budget}', '${account}', '${category}', 'Synthetic flow'),
    ('${otherFlow}', '${budget}', '${account}', '${category}', 'Synthetic other flow');
  INSERT INTO public.schedules (id, budget_id, flow_id, amount, kind, one_time_date) VALUES
    ('${schedule}', '${budget}', '${flow}', 100, 'one-time', '2026-10-01'),
    ('${otherSchedule}', '${budget}', '${otherFlow}', 100, 'one-time', '2026-10-01');
  INSERT INTO public.occurrence_changes (id, budget_id, flow_id, schedule_id, position) VALUES ('${change}', '${budget}', '${flow}', '${schedule}', 1);
  INSERT INTO public.history (id, budget_id, flow_id, schedule_id, live_schedule_id, position, status, due_date, pay_on_date, paid_date,
    name, amount, account_id, category_id, change_id, account_snapshot, category_snapshot, schedule_snapshot)
    VALUES ('${history}', '${budget}', '${flow}', '${schedule}', '${schedule}', 1, 'resolved', '2026-10-01', '2026-10-01', '2026-10-01',
      'Synthetic history', -100, '${account}', '${category}', '${change}',
      '{"id":"${account}","name":"Synthetic original account"}', '{"id":"${category}","name":"Synthetic original category","type":"expense"}',
      '{"id":"${schedule}","kind":"one-time","date":"2026-10-01"}');
  INSERT INTO public.receipts (id, budget_id, currency) VALUES ('${receipt}', '${budget}', 'JPY');`;
const insertTransaction = (
  transactionId: string,
  sourceId: string | null = null,
) => `INSERT INTO public.transactions
  (id, budget_id, flow_id, schedule_id, live_schedule_id, position, date, amount, source, source_identity, history_id, balance_state)
  VALUES ('${transactionId}', '${budget}', '${flow}', '${schedule}', '${schedule}', 1, '2026-10-01', 100,
    '${sourceId ? "bank-reconciled" : "manual"}', ${sourceId ? `'${sourceId}'` : "NULL"}, '${history}', 'applied')`;
const insertIdentity = (
  sourceId: string,
  key: string,
) => `INSERT INTO public.source_identities (id, budget_id, account_id, source, source_account_key, source_key)
  VALUES ('${sourceId}', '${budget}', '${account}', 'synthetic-bank', 'synthetic-source-account', '${key}')`;
const reject = (
  statement: string,
  condition: string,
  constraint?: string,
) => `DO $assert$ DECLARE rejected_constraint text; BEGIN
  BEGIN ${statement}; EXCEPTION WHEN ${condition} THEN
    GET STACKED DIAGNOSTICS rejected_constraint = CONSTRAINT_NAME;
    ${constraint ? `IF rejected_constraint <> '${constraint}' THEN RAISE; END IF;` : ""}
    RETURN;
  END;
  RAISE EXCEPTION 'Expected occurrence membership rejection'; END $assert$;`;

describe("stable occurrence membership and durable source pairs", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "local", sources));
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });

  it("requires position state to match its history and preserves historical identity", async () => {
    const position = (
      scheduleId: string,
      ordinal: number,
      state: string,
    ) => `INSERT INTO public.schedule_positions (budget_id, schedule_id, position, state, history_id)
      VALUES ('${budget}', '${scheduleId}', ${ordinal}, '${state}', '${history}')`;
    await database.sql(`BEGIN; ${fixture}
      ${reject(position(otherSchedule, 1, "resolved"), "foreign_key_violation", "fk_schedule_positions_history")}
      ${reject(position(schedule, 2, "resolved"), "foreign_key_violation", "fk_schedule_positions_history")}
      ${reject(position(schedule, 1, "deleted"), "foreign_key_violation", "fk_schedule_positions_history")}
      ${position(schedule, 1, "resolved")};
      UPDATE public.history SET status = 'deleted' WHERE id = '${history}';
      DO $assert$ BEGIN IF NOT EXISTS (SELECT 1 FROM public.schedule_positions WHERE history_id = '${history}' AND state = 'deleted') THEN RAISE EXCEPTION 'Position state diverged'; END IF; END $assert$;
      ${reject(`UPDATE public.history SET id = '${id(51)}' WHERE id = '${history}'`, "check_violation")}
      ${reject(`UPDATE public.history SET schedule_id = '${otherSchedule}', live_schedule_id = '${otherSchedule}' WHERE id = '${history}'`, "check_violation")}
      ${reject(`UPDATE public.history SET position = 2 WHERE id = '${history}'`, "check_violation")}
      ${reject(`UPDATE public.history SET budget_id = '${id(2)}' WHERE id = '${history}'`, "check_violation")}
      UPDATE public.history SET id = id, budget_id = budget_id, schedule_id = schedule_id, position = position WHERE id = '${history}';
      ROLLBACK;`);
  });

  it("rejects same-budget but wrong occurrence, schedule-flow and change associations", async () => {
    await database.sql(`BEGIN; ${fixture} ${insertTransaction(transaction)};
      ${reject(`UPDATE public.transactions SET position = 2 WHERE id = '${transaction}'`, "foreign_key_violation", "fk_transactions_history")}
      ${reject(`UPDATE public.transactions SET schedule_id = '${otherSchedule}', live_schedule_id = '${otherSchedule}', flow_id = '${otherFlow}' WHERE id = '${transaction}'`, "foreign_key_violation", "fk_transactions_history")}
      ${reject(`UPDATE public.transactions SET flow_id = '${otherFlow}' WHERE id = '${transaction}'`, "foreign_key_violation", "fk_transactions_schedule_flow")}
      ${reject(`UPDATE public.history SET flow_id = '${otherFlow}' WHERE id = '${history}'`, "foreign_key_violation", "fk_history_schedule_flow")}
      INSERT INTO public.occurrence_changes (id, budget_id, flow_id, schedule_id, position) VALUES ('${id(61)}', '${budget}', '${flow}', '${schedule}', 2);
      ${reject(`UPDATE public.history SET change_id = '${id(61)}' WHERE id = '${history}'`, "foreign_key_violation", "fk_history_change")}
      ROLLBACK;`);
  });

  it("requires receipt history associations to identify the matching occurrence", async () => {
    await database.sql(`BEGIN; ${fixture}
      ${reject(`UPDATE public.receipts SET history_id = '${history}' WHERE id = '${receipt}'`, "check_violation", "ck_receipts_history_occurrence")}
      ${reject(`UPDATE public.receipts SET history_id = '${history}', schedule_id = '${schedule}', position = 2 WHERE id = '${receipt}'`, "foreign_key_violation", "fk_receipts_history")}
      ${reject(`UPDATE public.receipts SET history_id = '${history}', schedule_id = '${otherSchedule}', position = 1 WHERE id = '${receipt}'`, "foreign_key_violation", "fk_receipts_history")}
      UPDATE public.receipts SET history_id = '${history}', schedule_id = '${schedule}', live_schedule_id = '${schedule}', position = 1 WHERE id = '${receipt}';
      ROLLBACK;`);
  });

  it("retains history snapshots and stable occurrence IDs when live references disappear", async () => {
    await database.sql(`BEGIN; ${fixture} ${insertTransaction(transaction)};
      DELETE FROM public.flows;
      DELETE FROM public.accounts WHERE id = '${account}';
      DELETE FROM public.categories WHERE id = '${category}';
      DO $assert$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM public.history WHERE id = '${history}' AND schedule_id = '${schedule}' AND position = 1
          AND flow_id IS NULL AND live_schedule_id IS NULL AND account_id IS NULL AND category_id IS NULL AND change_id IS NULL
          AND account_snapshot->>'name' = 'Synthetic original account' AND category_snapshot->>'name' = 'Synthetic original category'
          AND schedule_snapshot->>'id' = '${schedule}' AND amount = -100) THEN RAISE EXCEPTION 'Historical evidence changed'; END IF;
        IF NOT EXISTS (SELECT 1 FROM public.transactions WHERE id = '${transaction}' AND schedule_id = '${schedule}' AND position = 1
          AND flow_id IS NULL AND live_schedule_id IS NULL AND history_id = '${history}' AND amount = 100) THEN RAISE EXCEPTION 'Transaction occurrence changed'; END IF;
      END $assert$; ROLLBACK;`);
  });

  it("atomically links a source pair, retains its identity after undo and permits distinct identical transactions", async () => {
    await database.sql(`BEGIN; ${fixture} ${insertIdentity(source, "synthetic-source-1")};
      ${insertTransaction(transaction, source)};
      UPDATE public.source_identities SET transaction_id = '${transaction}' WHERE id = '${source}';
      SET CONSTRAINTS ALL IMMEDIATE;
      ${reject(insertTransaction(id(81), source), "unique_violation", "idx_transactions_source_identity")}
      ${reject(insertIdentity(id(71), "synthetic-source-1"), "unique_violation", "idx_source_identities_key")}
      ${insertTransaction(id(82))}; ${insertTransaction(id(83))};
      DELETE FROM public.transactions WHERE id = '${transaction}';
      DO $assert$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM public.source_identities WHERE id = '${source}' AND transaction_id IS NULL AND source_key = 'synthetic-source-1') THEN RAISE EXCEPTION 'Undo lost source identity'; END IF;
        IF (SELECT count(*) FROM public.transactions) <> 2 THEN RAISE EXCEPTION 'Legitimate identical entries collapsed'; END IF;
      END $assert$; ROLLBACK;`);
  });

  it("rejects missing and mismatched reverse source links at the transaction boundary", async () => {
    await database.sql(`BEGIN; ${fixture} ${insertIdentity(source, "synthetic-source-1")}; ${insertIdentity(id(71), "synthetic-source-2")};
      ${reject(`${insertTransaction(transaction, source)}; SET CONSTRAINTS ALL IMMEDIATE`, "foreign_key_violation", "fk_transactions_source_pair")}
      ${insertTransaction(transaction)};
      ${reject(`UPDATE public.source_identities SET transaction_id = '${transaction}' WHERE id = '${source}'; SET CONSTRAINTS ALL IMMEDIATE`, "foreign_key_violation", "fk_source_identities_transaction")}
      SET CONSTRAINTS ALL DEFERRED;
      UPDATE public.transactions SET source_identity = '${source}' WHERE id = '${transaction}';
      UPDATE public.source_identities SET transaction_id = '${transaction}' WHERE id = '${source}';
      SET CONSTRAINTS ALL IMMEDIATE;
      ${reject(`UPDATE public.source_identities SET transaction_id = '${transaction}' WHERE id = '${id(71)}'`, "foreign_key_violation", "fk_source_identities_transaction")}
      ROLLBACK;`);
  });

  it.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
    "permits at most one transaction per source identity under %s",
    async (isolation) => {
      const isolated = await DisposableDatabase.create();
      try {
        const { manifest, sources } = readMigrations(process.cwd());
        await isolated.sql(migrationTransaction(manifest, "local", sources));
        await isolated.sql(
          `${fixture} ${insertIdentity(source, "synthetic-source-1")};`,
        );
        const results = await synchronizedSql(
          isolated,
          isolation,
          [transaction, id(81)].map((transactionId) => ({
            prepare: `CREATE FUNCTION pg_temp.link_source() RETURNS text LANGUAGE plpgsql AS $link$
          DECLARE rejected_constraint text;
          BEGIN ${insertTransaction(transactionId, source)};
            UPDATE public.source_identities SET transaction_id = '${transactionId}' WHERE id = '${source}';
            SET CONSTRAINTS ALL IMMEDIATE; RETURN 'created';
          EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';
            WHEN deadlock_detected THEN RETURN 'deadlock';
            WHEN unique_violation THEN
              GET STACKED DIAGNOSTICS rejected_constraint = CONSTRAINT_NAME;
              IF rejected_constraint = 'idx_transactions_source_identity' THEN RETURN 'duplicate'; END IF; RAISE;
          END $link$;`,
            run: "SELECT pg_temp.link_source()",
          })),
        );
        expect(results.filter((result) => result === "created")).toHaveLength(
          1,
        );
        expect(results.filter((result) => result !== "created")).toEqual([
          "duplicate",
        ]);
        expect(
          await isolated.sql(
            `SELECT count(*) FROM public.transactions t JOIN public.source_identities s ON t.id = s.transaction_id AND t.source_identity = s.id`,
          ),
        ).toBe("1");
      } finally {
        await isolated.dispose();
      }
    },
  );
});

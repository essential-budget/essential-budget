import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
import {
  request,
  seed,
  flow,
  schedule,
  history,
  transaction,
} from "./history-deletion-fixture.js";
import { synchronizedSql } from "./database-race.js";

const initialize = async () => {
  const database = await DisposableDatabase.create();
  try {
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
    await database.sql(fixture + seed());
    return database;
  } catch (error) {
    await database.dispose();
    throw error;
  }
};
const removal = (value: unknown, actor = 1) => ({
  prepare: `CREATE FUNCTION pg_temp.remove_history() RETURNS text LANGUAGE plpgsql AS $test$
    BEGIN PERFORM public.fn_history_delete(${json(value)});RETURN 'committed';
    EXCEPTION WHEN serialization_failure THEN RETURN 'stale';
      WHEN insufficient_privilege THEN IF SQLERRM IN ('EB_DENIED','EB_MEMBERSHIP_REQUIRED') THEN RETURN 'denied';END IF;RAISE;
      WHEN foreign_key_violation THEN IF SQLERRM='EB_HISTORY_NOT_FOUND' THEN RETURN 'absent';END IF;RAISE;
      WHEN raise_exception THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'conflict';END IF;RAISE;
    END $test$;GRANT EXECUTE ON FUNCTION pg_temp.remove_history() TO authenticated;`,
  run: `${claims(actor)}SELECT pg_temp.remove_history()`,
});
const state = `SELECT jsonb_build_object('history',(SELECT count(*) FROM public.history),
  'removed',(SELECT count(*) FROM public.schedule_positions WHERE history_id IS NULL),
  'balance',(SELECT balance FROM public.accounts),'accountVersion',(SELECT version FROM public.accounts),
  'paymentVersion',(SELECT version FROM public.transactions),
  'detached',(SELECT flow_id IS NULL AND live_schedule_id IS NULL AND history_id IS NULL FROM public.transactions),
  'receipts',(SELECT count(*) FROM public.mutation_receipts),
  'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'),
  'delivery',(SELECT count(*) FROM public.change_delivery WHERE scope_kind='budget'));`;
const committed = {
  history: 0,
  removed: 1,
  balance: 877,
  accountVersion: 1,
  paymentVersion: 2,
  detached: true,
  receipts: 1,
  revision: 1,
  delivery: 1,
};
const unchanged = {
  history: 1,
  removed: 0,
  balance: 877,
  accountVersion: 1,
  paymentVersion: 1,
  detached: false,
  receipts: 0,
  revision: 0,
  delivery: 0,
};

describe.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
  "%s History deletion races",
  (isolation) => {
    it.each([true, false])(
      "commits one deletion with identical requests %s",
      async (same) => {
        const database = await initialize();
        try {
          const results = await synchronizedSql(database, isolation, [
            removal(request),
            removal(same ? request : { ...request, requestId: id(7400) }),
          ]);
          expect(results.filter((value) => value === "committed")).toHaveLength(
            same && isolation === "READ COMMITTED" ? 2 : 1,
          );
          expect(
            results.every((value) =>
              (same
                ? ["committed", "stale"]
                : ["committed", "stale", "absent", "conflict"]
              ).includes(value),
            ),
          ).toBe(true);
          expect(JSON.parse(await database.sql(state))).toEqual(committed);
        } finally {
          await database.dispose();
        }
      },
    );

    it("orders explicit deletion against Undo without combining their effects", async () => {
      const database = await initialize();
      try {
        const undo = {
          command: "occurrence.unresolve",
          requestId: id(7401),
          budgetId: budget,
          flowId: flow,
          scheduleId: schedule,
          position: 1,
          expectedFlowVersion: 1,
          historyId: history,
          expectedVersion: 1,
          reverseBalance: false,
        };
        const results = await synchronizedSql(database, isolation, [
          removal(request),
          {
            prepare: `CREATE FUNCTION pg_temp.undo_history() RETURNS text LANGUAGE plpgsql AS $test$
          BEGIN PERFORM public.fn_resolution_mutate(${json(undo)});RETURN 'committed';
          EXCEPTION WHEN serialization_failure THEN RETURN 'stale';
            WHEN raise_exception THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'conflict';END IF;RAISE;
            WHEN foreign_key_violation THEN IF SQLERRM='EB_HISTORY_NOT_FOUND' THEN RETURN 'absent';END IF;RAISE;
          END $test$;GRANT EXECUTE ON FUNCTION pg_temp.undo_history() TO authenticated;`,
            run: `${claims()}SELECT pg_temp.undo_history()`,
          },
        ]);
        expect(results.filter((value) => value === "committed")).toHaveLength(
          1,
        );
        expect(
          results.every((value) =>
            ["committed", "stale", "conflict", "absent"].includes(value),
          ),
        ).toBe(true);
        expect(JSON.parse(await database.sql(state))).toEqual(
          results[0] === "committed"
            ? committed
            : { ...committed, removed: 0, detached: false },
        );
      } finally {
        await database.dispose();
      }
    });

    it("checks the reviewed budget revision against a concurrent actual payment", async () => {
      const database = await initialize();
      try {
        const otherFlow = id(7500),
          otherSchedule = id(7501);
        await database.sql(`INSERT INTO public.flows(id,budget_id,name,account_id,category_id) SELECT '${otherFlow}',budget_id,'Synthetic concurrent flow',account_id,category_id FROM public.flows WHERE id='${flow}';
        INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES('${otherSchedule}','${budget}','${otherFlow}',2,'one-time','2026-01-02');`);
        const payment = {
          command: "transaction.create",
          requestId: id(7402),
          budgetId: budget,
          flowId: otherFlow,
          scheduleId: otherSchedule,
          position: 1,
          expectedFlowVersion: 1,
          input: { date: "2026-01-02", amount: 2, description: null },
        };
        const results = await synchronizedSql(database, isolation, [
          removal(request),
          {
            prepare: `CREATE FUNCTION pg_temp.make_payment() RETURNS text LANGUAGE plpgsql AS $test$
          BEGIN PERFORM public.fn_transaction_mutate(${json(payment)});RETURN 'committed';EXCEPTION WHEN serialization_failure THEN RETURN 'stale';END $test$;
          GRANT EXECUTE ON FUNCTION pg_temp.make_payment() TO authenticated;`,
            run: `${claims()}SELECT pg_temp.make_payment()`,
          },
        ]);
        const removed = results[0] === "committed",
          paid = results[1] === "committed";
        expect(removed || paid).toBe(true);
        expect(
          results.every((value) =>
            ["committed", "stale", "conflict"].includes(value),
          ),
        ).toBe(true);
        if (isolation === "READ COMMITTED") expect(paid).toBe(true);
        else expect(Number(removed) + Number(paid)).toBe(1);
        expect(
          JSON.parse(
            await database.sql(`SELECT jsonb_build_object('balance',(SELECT balance FROM public.accounts),
        'accountVersion',(SELECT version FROM public.accounts),'history',(SELECT count(*) FROM public.history),
        'paymentCount',(SELECT count(*) FROM public.transactions),'preserved',(SELECT jsonb_build_array(amount,version,flow_id IS NULL,history_id IS NULL) FROM public.transactions WHERE id='${transaction}'),
        'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'),
        'receipts',(SELECT count(*) FROM public.mutation_receipts));`),
          ),
        ).toEqual({
          balance: paid ? 875 : 877,
          accountVersion: paid ? 2 : 1,
          history: removed ? 0 : 1,
          paymentCount: paid ? 2 : 1,
          preserved: [123, removed ? 2 : 1, removed, removed],
          revision: Number(removed) + Number(paid),
          receipts: Number(removed) + Number(paid),
        });
      } finally {
        await database.dispose();
      }
    });

    it.each(["budget", "instance"])(
      "orders deletion against %s writer revocation",
      async (scope) => {
        const database = await initialize();
        try {
          const statement =
            scope === "budget"
              ? `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}'`
              : `DELETE FROM public.instance_members WHERE user_id='${id(2)}'`;
          const results = await synchronizedSql(database, isolation, [
            removal(request, 2),
            {
              prepare: `CREATE FUNCTION pg_temp.revoke_writer() RETURNS text LANGUAGE plpgsql AS $test$
          BEGIN ${statement};RETURN 'revoked';EXCEPTION WHEN serialization_failure THEN RETURN 'stale';END $test$;`,
              run: "SELECT pg_temp.revoke_writer()",
            },
          ]);
          if (isolation === "READ COMMITTED") {
            expect(results[1]).toBe("revoked");
            expect(["committed", "denied"]).toContain(results[0]);
          } else
            expect([
              ["committed", "stale"],
              ["stale", "revoked"],
            ]).toContainEqual(results);
          expect(JSON.parse(await database.sql(state))).toEqual(
            results[0] === "committed" ? committed : unchanged,
          );
        } finally {
          await database.dispose();
        }
      },
    );
  },
);

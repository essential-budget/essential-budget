import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
import { synchronizedSql } from "./database-race.js";
import {
  account,
  flow,
  secondFlow,
  destination,
  transferFlow,
  openSchedule,
  request,
  seed,
  unchangedSnapshot,
  balances,
} from "./flow-account-replacement-fixture.js";
const initialize = async () => {
  const db = await DisposableDatabase.create();
  try {
    await db.sql(readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"));
    const { manifest, sources } = readMigrations(process.cwd());
    await db.sql(migrationTransaction(manifest, "hosted", sources));
    await db.sql(fixture + seed);
    return db;
  } catch (error) {
    await db.dispose();
    throw error;
  }
};
const participant = (statement: string, actor: number | null = 1) => ({
  prepare: `CREATE FUNCTION pg_temp.attempt_account_change() RETURNS text LANGUAGE plpgsql AS $test$
    BEGIN ${statement};RETURN 'committed';
    EXCEPTION WHEN serialization_failure THEN RETURN 'stale';
      WHEN insufficient_privilege THEN IF SQLERRM IN ('EB_DENIED','EB_MEMBERSHIP_REQUIRED') THEN RETURN 'denied';END IF;RAISE;
      WHEN raise_exception THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'conflict';END IF;RAISE;
    END $test$;GRANT EXECUTE ON FUNCTION pg_temp.attempt_account_change() TO authenticated;`,
  run: `${actor === null ? "" : claims(actor)}SELECT pg_temp.attempt_account_change()`,
});
const replacement = (value: unknown = request, actor = 1) =>
  participant(`PERFORM public.fn_flow_account_replace(${json(value)})`, actor);
const read = async (
  db: DisposableDatabase,
  expression: string,
): Promise<unknown> =>
  JSON.parse(await db.sql(`SELECT to_jsonb(${expression})`));
const state = `jsonb_build_object('versions',(SELECT jsonb_agg(version ORDER BY id) FROM public.flows WHERE id IN ('${flow}','${secondFlow}','${transferFlow}')),
  'accounts',(SELECT jsonb_agg(jsonb_build_array(account_id,transfer_to_account_id) ORDER BY id) FROM public.flows WHERE id IN ('${flow}','${secondFlow}','${transferFlow}')),
  'balances',${balances},'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'),
  'receipts',(SELECT count(*) FROM public.mutation_receipts),'delivery',(SELECT count(*) FROM public.change_delivery WHERE scope_kind='budget'))`;
const expectedState = (replaced: boolean, writes: number) => ({
  versions: replaced ? [2, 2, 2] : [1, 1, 1],
  accounts: [
    [replaced ? destination : account, null],
    [replaced ? destination : account, null],
    [id(7901), replaced ? destination : account],
  ],
  balances: replaced
    ? { source: 877, destination: 1015, other: 960 }
    : { source: 892, destination: 1000, other: 960 },
  revision: writes,
  receipts: writes,
  delivery: writes,
});
describe.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
  "%s account replacement races",
  (isolation) => {
    it.each([true, false])(
      "serializes matching requests with identical identity %s and never applies money twice",
      async (same) => {
        const db = await initialize();
        try {
          const before = await read(db, unchangedSnapshot);
          const results = await synchronizedSql(db, isolation, [
            replacement(),
            replacement(same ? request : { ...request, requestId: id(7980) }),
          ]);
          if (isolation === "READ COMMITTED")
            expect(results.sort()).toEqual(
              same ? ["committed", "committed"] : ["committed", "conflict"],
            );
          else expect(results.sort()).toEqual(["committed", "stale"]);
          expect(await read(db, state)).toEqual(expectedState(true, 1));
          expect(await read(db, unchangedSnapshot)).toEqual(before);
        } finally {
          await db.dispose();
        }
      },
    );
    it.each(["budget", "instance"])(
      "orders replacement against %s revocation",
      async (scope) => {
        const db = await initialize();
        try {
          const before = await read(db, unchangedSnapshot);
          const revoke =
            scope === "budget"
              ? `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}'`
              : `DELETE FROM public.instance_members WHERE user_id='${id(2)}'`;
          const results = await synchronizedSql(db, isolation, [
            replacement(request, 2),
            participant(revoke, null),
          ]);
          if (isolation === "READ COMMITTED") {
            expect(results[1]).toBe("committed");
            expect(["committed", "denied"]).toContain(results[0]);
          } else
            expect([
              ["committed", "stale"],
              ["stale", "committed"],
            ]).toContainEqual(results);
          const replaced = results[0] === "committed";
          expect(await read(db, state)).toEqual(
            expectedState(replaced, Number(replaced)),
          );
          expect(await read(db, unchangedSnapshot)).toEqual(before);
        } finally {
          await db.dispose();
        }
      },
    );
    it("serializes a destination edit with the reviewed balances and account version", async () => {
      const db = await initialize();
      try {
        const before = await read(db, unchangedSnapshot);
        const rename = {
          command: "account.update",
          requestId: id(7981),
          budgetId: budget,
          accountId: destination,
          expectedVersion: 1,
          patch: { name: "Synthetic concurrent account name" },
        };
        const results = await synchronizedSql(db, isolation, [
          replacement(),
          participant(`PERFORM public.fn_account_mutate(${json(rename)})`),
        ]);
        expect([...results].sort()).toEqual(
          isolation === "READ COMMITTED"
            ? ["committed", "conflict"]
            : ["committed", "stale"],
        );
        expect(await read(db, state)).toEqual(
          expectedState(results[0] === "committed", 1),
        );
        expect(await read(db, unchangedSnapshot)).toEqual(before);
        expect(
          await read(
            db,
            `(SELECT name FROM public.accounts WHERE id='${destination}')`,
          ),
        ).toBe(
          results[1] === "committed"
            ? "Synthetic concurrent account name"
            : "Synthetic destination",
        );
      } finally {
        await db.dispose();
      }
    });
    it("orders a newly matching flow against the complete reviewed parent set", async () => {
      const db = await initialize();
      try {
        const before = await read(db, unchangedSnapshot);
        const create = {
          command: "flow.create",
          requestId: id(7982),
          budgetId: budget,
          input: {
            name: "Synthetic concurrent new flow",
            accountId: account,
            categoryId: id(7001),
          },
        };
        const results = await synchronizedSql(db, isolation, [
          replacement(),
          participant(`PERFORM public.fn_flow_mutate(${json(create)})`),
        ]);
        if (isolation === "READ COMMITTED") {
          expect(results[1]).toBe("committed");
          expect(["committed", "conflict"]).toContain(results[0]);
        } else expect([...results].sort()).toEqual(["committed", "stale"]);
        expect(await read(db, state)).toEqual(
          expectedState(
            results[0] === "committed",
            results.filter((value) => value === "committed").length,
          ),
        );
        expect(await read(db, unchangedSnapshot)).toEqual(before);
        expect(
          await read(
            db,
            `(SELECT COALESCE(jsonb_agg(jsonb_build_array(account_id,version)),'[]'::jsonb) FROM public.flows WHERE name='Synthetic concurrent new flow')`,
          ),
        ).toEqual(results[1] === "committed" ? [[account, 1]] : []);
      } finally {
        await db.dispose();
      }
    });
    it("orders an additional live payment against replacement without losing or double-applying money", async () => {
      const db = await initialize();
      try {
        const before = await read(db, `(${unchangedSnapshot}-'transactions')`);
        const create = {
          command: "transaction.create",
          requestId: id(7983),
          budgetId: budget,
          flowId: flow,
          scheduleId: openSchedule,
          position: 1,
          expectedFlowVersion: 1,
          input: {
            date: "2026-02-01",
            amount: 10,
            description: "Synthetic concurrent payment",
          },
        };
        const results = await synchronizedSql(db, isolation, [
          replacement(),
          participant(`PERFORM public.fn_transaction_mutate(${json(create)})`),
        ]);
        expect([...results].sort()).toEqual(
          isolation === "READ COMMITTED"
            ? ["committed", "conflict"]
            : ["committed", "stale"],
        );
        const replaced = results[0] === "committed";
        expect(await read(db, state)).toEqual(
          replaced
            ? expectedState(true, 1)
            : {
                ...expectedState(false, 1),
                versions: [2, 1, 1],
                balances: { source: 882, destination: 1000, other: 960 },
              },
        );
        expect(await read(db, `(${unchangedSnapshot}-'transactions')`)).toEqual(
          before,
        );
        expect(
          await read(
            db,
            `(SELECT COALESCE(jsonb_agg(jsonb_build_array(amount,balance_state,version)),'[]'::jsonb) FROM public.transactions WHERE description='Synthetic concurrent payment')`,
          ),
        ).toEqual(replaced ? [] : [[10, "applied", 1]]);
      } finally {
        await db.dispose();
      }
    });
  },
);

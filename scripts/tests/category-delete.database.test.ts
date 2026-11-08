import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { categoryMutationResultSchema } from "../../packages/core/src/categories.js";
import { matchesCategoryReceipt } from "../../packages/core/src/category-receipt.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { seed as backupSeed, remember } from "./backup-snapshot-fixture.js";
import { captureStage, target } from "./portable-restore-fixture.js";
import { synchronizedSql } from "./database-race.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
import {
  seed,
  schedules,
  dependencies,
  relations,
} from "./account-deletion-fixture.js";
const request = {
  command: "category.delete",
  requestId: id(9800),
  budgetId: budget,
  categoryId: id(40),
  expectedVersion: 1,
  expectedScopeRevision: 0,
  replacement: { categoryId: id(42), expectedVersion: 1 },
};
const references = `INSERT INTO public.categories(id,budget_id,name,type) VALUES ('${id(42)}','${budget}','Synthetic replacement','expense'),('${id(43)}','${budget}','Synthetic income','income'),('${id(44)}','${budget}','Synthetic transfer replacement','transfer');
UPDATE public.flows SET category_id='${id(43)}' WHERE id='${id(54)}';
INSERT INTO public.occurrence_changes(id,budget_id,flow_id,schedule_id,position,patch) VALUES
 ('${id(70)}','${budget}','${id(50)}','${id(60)}',1,'{"categoryId":"${id(40)}","name":"Synthetic retained override"}'),
 ('${id(74)}','${budget}','${id(54)}','${id(64)}',1,'{"categoryId":"${id(40)}"}');
UPDATE public.occurrence_changes SET patch=patch||'{"categoryId":"${id(40)}"}' WHERE id='${id(72)}';
UPDATE public.history SET category_id='${id(40)}',category_snapshot=jsonb_set(category_snapshot,'{id}','"${id(40)}"') WHERE id='${id(91)}';`;
const save = (value: unknown = request) =>
  `SELECT set_config('synthetic.result',public.fn_category_mutate(${json(value)})::text,true);`;
const reject = (
  value: unknown = request,
  code = "P0001",
  message = "EB_VERSION_CONFLICT",
) =>
  `DO $assert$ BEGIN BEGIN PERFORM public.fn_category_mutate(${json(value)}); EXCEPTION WHEN OTHERS THEN IF SQLSTATE='${code}' AND SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;RAISE EXCEPTION 'Expected category deletion rejection';END $assert$;`;
const tables = [
  "categories",
  "accounts",
  "flows",
  "schedules",
  "occurrence_changes",
  "history",
  "transactions",
  "scope_revisions",
  "scope_changes",
  "change_delivery",
  "mutation_receipts",
];
const snapshot = `jsonb_build_object(${tables.map((table) => `'${table}',(SELECT jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text) FROM public.${table} r)`).join(",")})`;
describe("transactional category deletion and replacement", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  async function run(
    body: string,
    query = "current_setting('synthetic.result')::jsonb",
    actor = 1,
    extra = "",
    rows = true,
  ) {
    const output = await database.sql(
      `BEGIN;${fixture}${rows ? seed + schedules + dependencies + references : ""}${extra}${claims(actor)}${body} RESET ROLE;SET CONSTRAINTS ALL IMMEDIATE;SELECT to_jsonb(${query});ROLLBACK;`,
    );
    return JSON.parse(output.split("\n").at(-2) ?? "") as unknown;
  }
  async function rollback(
    extra: string,
    value: unknown = request,
    code = "P0001",
    message = "EB_VERSION_CONFLICT",
    actor = 1,
  ) {
    expect(
      await run(
        reject(value, code, message),
        `${snapshot}=current_setting('synthetic.before')::jsonb`,
        actor,
        extra +
          `SELECT set_config('synthetic.before',(${snapshot})::text,true);`,
      ),
    ).toBe(true);
  }
  it.each([1, 2, 4])(
    "writer %s receives one exact scoped tombstone and retains surviving definitions",
    async (actor) => {
      const receipt = categoryMutationResultSchema.parse(
        await run(save(), undefined, actor),
      );
      expect(matchesCategoryReceipt(request, receipt)).toBe(true);
      expect(receipt).toEqual({
        requestId: id(9800),
        scopeRevision: 1,
        entities: [],
        deleted: [
          { kind: "category", id: id(40), budgetId: budget, version: 2 },
        ],
      });
      expect(
        await run(
          save(),
          `jsonb_build_object('flows',(SELECT jsonb_agg(jsonb_build_array(id,category_id,version) ORDER BY id) FROM public.flows WHERE id IN ('${id(50)}','${id(52)}','${id(54)}')),'changes',(SELECT jsonb_agg(jsonb_build_array(id,patch,version) ORDER BY id) FROM public.occurrence_changes WHERE id IN ('${id(70)}','${id(72)}','${id(74)}')),'history',(SELECT jsonb_agg(jsonb_build_array(category_id,category_snapshot->>'name',amount,version) ORDER BY id) FROM public.history),'accounts',(SELECT jsonb_agg(jsonb_build_array(balance,version) ORDER BY id) FROM public.accounts),'schedules',(SELECT count(*) FROM public.schedules),'payments',(SELECT count(*) FROM public.transactions),'events',(SELECT count(*) FROM public.scope_changes),'deliveries',(SELECT count(*) FROM public.change_delivery),'receipts',(SELECT count(*) FROM public.mutation_receipts))`,
          actor,
        ),
      ).toEqual({
        flows: [
          [id(50), id(42), 2],
          [id(52), id(42), 2],
          [id(54), id(43), 2],
        ],
        changes: [
          [id(70), { name: "Synthetic retained override" }, 2],
          [id(72), { accountId: id(30) }, 2],
          [id(74), {}, 2],
        ],
        history: [
          [null, "Synthetic original category", -10, 2],
          [null, "Synthetic older category", -20, 2],
        ],
        accounts: [
          [-125, 1],
          [500, 1],
          [120, 2],
          [0, 1],
        ],
        schedules: 6,
        payments: 2,
        events: 11,
        deliveries: 1,
        receipts: 1,
      });
    },
  );
  it("removes an empty category without requiring another category", async () => {
    const value = { ...request, replacement: null };
    expect(
      matchesCategoryReceipt(
        value,
        await run(
          save(value),
          undefined,
          1,
          `INSERT INTO public.categories(id,budget_id,name,type) VALUES ('${id(40)}','${budget}','Synthetic empty','expense');`,
          false,
        ),
      ),
    ).toBe(true);
  });
  it("clears override-only references without selecting a replacement", async () => {
    const value = { ...request, replacement: null };
    expect(
      matchesCategoryReceipt(
        value,
        await run(
          save(value),
          undefined,
          1,
          `UPDATE public.flows SET category_id='${id(42)}' WHERE category_id='${id(40)}';`,
        ),
      ),
    ).toBe(true);
  });
  it("preserves linked financial/source identities when direction remains unchanged", async () => {
    expect(
      await run(
        save(),
        `(SELECT jsonb_build_array(source,source_identity,receipt_id,version) FROM public.transactions WHERE id='${id(80)}')`,
        1,
        relations,
      ),
    ).toEqual(["bank-reconciled", id(220), id(230), 1]);
  });
  it("reverses a later manual payment using the new inherited direction", async () => {
    const remove = {
      command: "transaction.delete",
      requestId: id(9801),
      budgetId: budget,
      flowId: id(54),
      scheduleId: id(64),
      position: 1,
      expectedFlowVersion: 2,
      transactionId: id(84),
      expectedVersion: 1,
    };
    expect(
      await run(
        save() + `SELECT public.fn_transaction_mutate(${json(remove)});`,
        `jsonb_build_object('balance',(SELECT balance FROM public.accounts WHERE id='${id(32)}'),'payments',(SELECT count(*) FROM public.transactions WHERE id='${id(84)}'))`,
      ),
    ).toEqual({ balance: 110, payments: 0 });
  });
  it("preserves historical snapshots and safely refuses undo after the historical category has been removed", async () => {
    const undo = {
      command: "occurrence.unresolve",
      requestId: id(9802),
      budgetId: budget,
      flowId: id(52),
      scheduleId: id(62),
      position: 1,
      expectedFlowVersion: 2,
      historyId: id(90),
      expectedVersion: 2,
      reverseBalance: true,
    };
    const setup = `INSERT INTO public.schedule_positions(budget_id,schedule_id,position,state,history_id) VALUES ('${budget}','${id(62)}',1,'resolved','${id(90)}');`;
    expect(
      await run(
        save() +
          `RESET ROLE;SELECT set_config('synthetic.after',(${snapshot})::text,true);${claims()} DO $test$ BEGIN BEGIN PERFORM public.fn_resolution_mutate(${json(undo)}); EXCEPTION WHEN foreign_key_violation THEN IF SQLERRM='EB_DEPENDENCY_CONFLICT' THEN RETURN;END IF;RAISE;END;RAISE EXCEPTION 'Expected historical undo conflict';END $test$;`,
        `${snapshot}=current_setting('synthetic.after')::jsonb`,
        1,
        setup,
      ),
    ).toBe(true);
  });
  it("replays the exact request once and rejects a changed replacement fingerprint", async () => {
    expect(
      await run(
        save() +
          save() +
          reject(
            { ...request, replacement: null },
            "22023",
            "EB_DUPLICATE_REQUEST_MISMATCH",
          ),
        `jsonb_build_array((SELECT count(*) FROM public.mutation_receipts),(SELECT count(*) FROM public.change_delivery),(SELECT balance FROM public.accounts WHERE id='${id(32)}'))`,
      ),
    ).toEqual([1, 1, 120]);
  });
  it.each([5, 6])(
    "denies actor %s without a budget write grant",
    async (actor) => {
      await rollback("", request, "42501", "EB_DENIED", actor);
    },
  );
  it("denies an unapproved member", async () => {
    await rollback("", request, "42501", "EB_MEMBERSHIP_REQUIRED", 3);
  });
  it("checks current authority before replay", async () => {
    expect(
      await run(
        save() +
          `RESET ROLE;DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}';${claims(2)}` +
          reject(request, "42501", "EB_DENIED"),
        `(SELECT count(*) FROM public.mutation_receipts)`,
        2,
      ),
    ).toBe(1);
  });
  it("refuses a missing or cross-budget target", async () => {
    await rollback(
      "",
      { ...request, categoryId: id(999) },
      "42501",
      "EB_DENIED",
    );
    await rollback(
      `INSERT INTO public.budgets(id,name,currency) VALUES ('${id(21)}','Synthetic separate','JPY');INSERT INTO public.categories(id,budget_id,name,type) VALUES ('${id(999)}','${id(21)}','Synthetic inaccessible','expense');`,
      { ...request, categoryId: id(999) },
      "42501",
      "EB_DENIED",
    );
  });
  it.each([
    { expectedVersion: 2 },
    { expectedScopeRevision: 1 },
    { replacement: { categoryId: id(42), expectedVersion: 2 } },
  ])(
    "rejects stale review %j without changing any dependent state",
    async (patch) => {
      await rollback("", { ...request, ...patch });
    },
  );
  it("blocks children and requires a replacement for base flows", async () => {
    await rollback(
      `INSERT INTO public.categories(id,budget_id,name,type,parent_id) VALUES ('${id(45)}','${budget}','Synthetic child','expense','${id(40)}');`,
      request,
      "23503",
      "EB_DEPENDENCY_CONFLICT",
    );
    await rollback(
      "",
      { ...request, replacement: null },
      "23503",
      "EB_DEPENDENCY_CONFLICT",
    );
  });
  it.each([43, 44, 999])(
    "rejects incompatible or absent replacement %s",
    async (n) => {
      await rollback(
        "",
        { ...request, replacement: { categoryId: id(n), expectedVersion: 1 } },
        n === 999 ? "23503" : "23514",
        n === 999 ? "EB_CATEGORY_NOT_FOUND" : "EB_CATEGORY_TYPE_MISMATCH",
      );
    },
  );
  it("rejects a replacement from another budget", async () => {
    await rollback(
      `INSERT INTO public.budgets(id,name,currency) VALUES ('${id(21)}','Synthetic separate','JPY');INSERT INTO public.categories(id,budget_id,name,type) VALUES ('${id(999)}','${id(21)}','Synthetic inaccessible','expense');`,
      { ...request, replacement: { categoryId: id(999), expectedVersion: 1 } },
      "23503",
      "EB_CATEGORY_NOT_FOUND",
    );
  });
  it.each([
    { replacement: undefined },
    { replacement: { categoryId: id(40), expectedVersion: 1 } },
    { replacement: { categoryId: id(42), expectedVersion: 0 } },
    {
      replacement: {
        categoryId: id(42),
        expectedVersion: 1,
        moveHistory: true,
      },
    },
    { expectedVersion: 0 },
    { expectedVersion: 1.5 },
    { expectedScopeRevision: -1 },
    { expectedScopeRevision: 0.5 },
    { expectedScopeRevision: Number.MAX_SAFE_INTEGER + 1 },
    { actorId: id(1) },
  ])("rejects hostile command fields %j", async (patch) => {
    await rollback("", { ...request, ...patch }, "22023", "EB_INVALID_INPUT");
  });
  it.each([
    ["categories", 40],
    ["flows", 50],
    ["occurrence_changes", 74],
    ["history", 91],
    ["accounts", 32],
  ] as const)("rolls back on %s version exhaustion", async (table, n) => {
    await rollback(
      `UPDATE public.${table} SET version=9007199254740991 WHERE id='${id(n)}';`,
      table === "categories"
        ? { ...request, expectedVersion: Number.MAX_SAFE_INTEGER }
        : request,
      "22003",
      "EB_VERSION_OVERFLOW",
    );
  });
  it("rolls back all dependents on budget revision exhaustion", async () => {
    await rollback(
      `UPDATE public.scope_revisions SET revision=9007199254740991 WHERE id='${budget}';`,
      { ...request, expectedScopeRevision: Number.MAX_SAFE_INTEGER },
      "22003",
      "EB_REVISION_OVERFLOW",
    );
  });
  it("rolls back on the changed account or aggregate balance overflow", async () => {
    await rollback(
      `UPDATE public.accounts SET balance=9007199254740990 WHERE id='${id(32)}';`,
      request,
      "22003",
      "EB_AMOUNT_OVERFLOW",
    );
    await rollback(
      `UPDATE public.accounts SET balance=9007199254740600 WHERE id='${id(32)}';`,
      request,
      "22003",
      "EB_AMOUNT_OVERFLOW",
    );
  });
  it("rejects an unsafe inherited transfer context before any deletion", async () => {
    await rollback(
      `UPDATE public.flows SET category_id='${id(41)}',transfer_to_account_id='${id(31)}' WHERE id='${id(54)}';UPDATE public.occurrence_changes SET patch=patch||'{"transferToAccountId":null}' WHERE id='${id(74)}';`,
      request,
      "23514",
      "EB_TRANSFER_CATEGORY",
    );
  });
  it("retains protected linked evidence rather than reversing its direction", async () => {
    await rollback(
      relations +
        `UPDATE public.flows SET category_id='${id(43)}' WHERE id='${id(50)}';`,
      request,
      "23503",
      "EB_DEPENDENCY_CONFLICT",
    );
  });
  it("does not grant private helper execution or table deletion", async () => {
    expect(
      await run(
        `DO $test$ BEGIN BEGIN PERFORM eb_private.fn_category_delete(${json(request)},'${id(1)}');EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Private deletion callable';END $test$;DO $test$ BEGIN BEGIN DELETE FROM public.categories WHERE id='${id(40)}';EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Direct category deletion allowed';END $test$;`,
        `(SELECT count(*) FROM public.mutation_receipts)`,
      ),
    ).toBe(0);
  });
  it("clears an income override to expense and preserves later payment reversal", async () => {
    const value = { ...request, categoryId: id(43), replacement: null };
    const setup = `UPDATE public.flows SET category_id='${id(42)}' WHERE id='${id(54)}';UPDATE public.occurrence_changes SET patch='{"categoryId":"${id(43)}"}' WHERE id='${id(74)}';`;
    expect(
      await run(
        save(value),
        `(SELECT jsonb_build_array(balance,version) FROM public.accounts WHERE id='${id(32)}')`,
        1,
        setup,
      ),
    ).toEqual([80, 2]);
  });
  it("preserves transfer amounts and destinations during a same-type base replacement", async () => {
    const value = {
      ...request,
      categoryId: id(41),
      replacement: { categoryId: id(44), expectedVersion: 1 },
    };
    expect(
      await run(
        save(value),
        `jsonb_build_object('accounts',(SELECT jsonb_agg(jsonb_build_array(balance,version) ORDER BY id) FROM public.accounts),'transfers',(SELECT jsonb_agg(jsonb_build_array(category_id,transfer_to_account_id,version) ORDER BY id) FROM public.flows WHERE id IN ('${id(51)}','${id(53)}','${id(55)}')))`,
      ),
    ).toEqual({
      accounts: [
        [-125, 1],
        [500, 1],
        [100, 1],
        [0, 1],
      ],
      transfers: [
        [id(44), id(30), 2],
        [id(44), id(31), 2],
        [id(44), id(31), 2],
      ],
    });
  });
  it("rejects overflowing combined occurrence payments before changing any balances", async () => {
    await rollback(
      `UPDATE public.transactions SET amount=9007199254740991 WHERE id='${id(84)}';INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state) VALUES ('${id(85)}','${budget}','${id(54)}','${id(64)}','${id(64)}',1,'2026-10-01',1,'manual','applied');`,
      request,
      "22003",
      "EB_AMOUNT_OVERFLOW",
    );
  });
  it("leaves schedules, payments and every immutable history snapshot unchanged", async () => {
    const preserved = `jsonb_build_object('schedules',(SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM public.schedules s),'payments',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.transactions t),'history',(SELECT jsonb_agg(to_jsonb(h)-ARRAY['category_id','version','updated_at'] ORDER BY id) FROM public.history h))`;
    expect(
      await run(
        save(),
        `${preserved}=current_setting('synthetic.preserved')::jsonb`,
        1,
        `SELECT set_config('synthetic.preserved',(${preserved})::text,true);`,
      ),
    ).toBe(true);
  });
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
    it.each([
      "duplicate",
      "target",
      "new-child",
      "replacement",
      "override",
      "payment",
      "revoke",
    ] as const)(
      `serializes ${isolation} category deletion against %s`,
      async (kind) => {
        const isolated = await DisposableDatabase.create();
        try {
          await isolated.sql(
            readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
          );
          const { manifest, sources } = readMigrations(process.cwd());
          await isolated.sql(migrationTransaction(manifest, "hosted", sources));
          await isolated.sql(
            fixture + seed + schedules + dependencies + references,
          );
          const contender =
            kind === "duplicate"
              ? `PERFORM public.fn_category_mutate(${json(request)});`
              : kind === "target" || kind === "replacement"
                ? `PERFORM public.fn_category_mutate(${json({ command: "category.update", requestId: id(9803), budgetId: budget, categoryId: id(kind === "target" ? 40 : 42), expectedVersion: 1, patch: { name: "Synthetic concurrent rename" } })});`
                : kind === "new-child"
                  ? `PERFORM public.fn_category_mutate(${json({ command: "category.create", requestId: id(9804), budgetId: budget, input: { name: "Synthetic concurrent child", type: "expense", parentId: id(40) } })});`
                  : kind === "override"
                    ? `PERFORM public.fn_occurrence_mutate(${json({ command: "occurrence.update", requestId: id(9805), budgetId: budget, flowId: id(54), scheduleId: id(64), position: 1, expectedFlowVersion: 1, expectedVersion: 1, patch: { name: { operation: "set", value: "Synthetic concurrent occurrence" } } })});`
                    : kind === "payment"
                      ? `PERFORM public.fn_transaction_mutate(${json({ command: "transaction.update", requestId: id(9806), budgetId: budget, flowId: id(54), scheduleId: id(64), position: 1, expectedFlowVersion: 1, transactionId: id(84), expectedVersion: 1, patch: { amount: 11 } })});`
                      : `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}';`;
          const participant = (body: string, authenticated: boolean) => ({
            prepare: `CREATE FUNCTION pg_temp.category_delete_race() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN ${body} RETURN 'committed';
        EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';WHEN raise_exception THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'conflict';END IF;RAISE;
        WHEN insufficient_privilege THEN IF SQLERRM='EB_DENIED' THEN RETURN 'denied';END IF;RAISE;WHEN foreign_key_violation THEN IF SQLERRM='EB_CATEGORY_PARENT_NOT_FOUND' THEN RETURN 'missing-parent';END IF;RAISE;END $test$;
        GRANT EXECUTE ON FUNCTION pg_temp.category_delete_race() TO authenticated;`,
            run: `${authenticated ? claims(2) : ""} SELECT pg_temp.category_delete_race()`,
          });
          const outcomes = await synchronizedSql(isolated, isolation, [
            participant(
              `PERFORM public.fn_category_mutate(${json(request)});`,
              true,
            ),
            participant(contender, kind !== "revoke"),
          ]);
          if (isolation === "REPEATABLE READ") {
            expect(
              outcomes.filter((value) => value === "committed"),
            ).toHaveLength(1);
            expect(outcomes).toContain("stale-snapshot");
          } else if (kind === "duplicate")
            expect(outcomes).toEqual(["committed", "committed"]);
          else if (kind === "replacement") {
            expect(outcomes[1]).toBe("committed");
            expect(["committed", "conflict"]).toContain(outcomes[0]);
          } else if (kind === "revoke") {
            expect(outcomes[1]).toBe("committed");
            expect(["committed", "denied"]).toContain(outcomes[0]);
          } else {
            expect(
              outcomes.filter((value) => value === "committed"),
            ).toHaveLength(1);
            expect(["conflict", "denied", "missing-parent"]).toContain(
              outcomes.find((value) => value !== "committed"),
            );
          }
          const removed =
            outcomes[0] === "committed" ||
            (kind === "duplicate" && outcomes[1] === "committed");
          expect(
            await isolated.sql(
              `SELECT count(*) FROM public.categories WHERE id='${id(40)}'`,
            ),
          ).toBe(removed ? "0" : "1");
          expect(
            await isolated.sql(
              `SELECT count(*) FROM public.mutation_receipts WHERE command='category.delete'`,
            ),
          ).toBe(removed ? "1" : "0");
          expect(
            await isolated.sql(
              `SELECT balance FROM public.accounts WHERE id='${id(32)}'`,
            ),
          ).toBe(
            removed
              ? "120"
              : kind === "payment" && outcomes[1] === "committed"
                ? "99"
                : "100",
          );
          expect(await isolated.sql(`SELECT count(*) FROM public.flows`)).toBe(
            "6",
          );
          expect(
            await isolated.sql(`SELECT count(*) FROM public.transactions`),
          ).toBe("2");
        } finally {
          await isolated.dispose();
        }
      },
    );
  }
  it.each([false, true])(
    "restores the deleted category graph and immutable history with overrideOnly=%s",
    async (overrideOnly) => {
      const destination = `(eb_private.fn_portable_restore_key(${target},'budget',${json([budget])})->>0)::uuid`;
      const result = await run(
        save(overrideOnly ? { ...request, replacement: null } : request) +
          `RESET ROLE;${backupSeed}
      UPDATE public.jobs SET input_revision=1 WHERE id='${id(80)}';${remember}${captureStage}
      SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);SELECT eb_private.fn_portable_restore_history_map(${target});SELECT eb_private.fn_portable_restore_actor_map(${target});
      DO $project$ DECLARE result jsonb;cursor_value bigint:=0;BEGIN FOR n IN 1..10 LOOP result:=eb_private.fn_portable_restore_project_step(${target},cursor_value);IF result->>'state'='projected' THEN RETURN;END IF;cursor_value:=(result->>'nextOffset')::bigint;END LOOP;RAISE EXCEPTION 'Synthetic projection did not finish';END $project$;
      SELECT eb_private.fn_portable_restore_materialize_graph(${target});`,
        `jsonb_build_object('balances',(SELECT jsonb_agg(balance ORDER BY name) FROM public.accounts WHERE budget_id=${destination}),'flows',(SELECT count(*) FROM public.flows WHERE budget_id=${destination}),'schedules',(SELECT count(*) FROM public.schedules WHERE budget_id=${destination}),'transactions',(SELECT count(*) FROM public.transactions WHERE budget_id=${destination}),'history',(SELECT jsonb_agg(jsonb_build_array(category_id,category_snapshot->>'name',amount) ORDER BY name) FROM public.history WHERE budget_id=${destination}),'overrides',(SELECT count(*) FROM public.occurrence_changes WHERE budget_id=${destination} AND patch ? 'categoryId'),'removed',(SELECT count(*) FROM public.categories WHERE budget_id=${destination} AND name='Synthetic expense'),'linked',(SELECT count(*) FROM public.receipt_postings p JOIN public.transactions t ON t.id=p.transaction_id WHERE p.budget_id=${destination} AND t.source_identity IS NOT NULL AND t.receipt_id=p.receipt_id))`,
        1,
        relations +
          `UPDATE eb_private.budget_guards SET currency_locked=true WHERE budget_id='${budget}';` +
          (overrideOnly
            ? `UPDATE public.flows SET category_id='${id(42)}' WHERE category_id='${id(40)}';`
            : ""),
      );
      expect(result).toEqual({
        balances: [-125, 120, 0, 500],
        flows: 6,
        schedules: 6,
        transactions: 2,
        history: [
          [null, "Synthetic older category", -20],
          [null, "Synthetic original category", -10],
        ],
        overrides: 0,
        removed: 0,
        linked: 1,
      });
    },
  );
});

import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { accountMutationResultSchema } from "../../packages/core/src/accounts.js";
import { matchesAccountReceipt } from "../../packages/core/src/account-receipt.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { synchronizedSql } from "./database-race.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
import { seed as backupSeed, remember } from "./backup-snapshot-fixture.js";
import { captureStage, target } from "./portable-restore-fixture.js";
import {
  seed,
  schedules,
  dependencies,
  relations,
} from "./account-deletion-fixture.js";

const request = {
  command: "account.delete",
  requestId: id(300),
  budgetId: budget,
  accountId: id(30),
  expectedVersion: 1,
  expectedScopeRevision: 0,
  replacement: null,
};
const replace = {
  ...request,
  replacement: { accountId: id(33), expectedVersion: 1 },
};
const save = (value: unknown = request) =>
  `SELECT set_config('synthetic.result',public.fn_account_mutate(${json(value)})::text,true);`;
const reject = (
  value: unknown,
  code = "P0001",
  message = "EB_VERSION_CONFLICT",
) => `DO $assert$ BEGIN
  BEGIN PERFORM public.fn_account_mutate(${json(value)}); EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE='${code}' AND SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;
  RAISE EXCEPTION 'Expected account deletion rejection';END $assert$;`;
const snapshot = `jsonb_build_object(
 'accounts',(SELECT jsonb_agg(jsonb_build_array(id,balance,version) ORDER BY id) FROM public.accounts WHERE budget_id='${budget}'),
 'flows',(SELECT jsonb_agg(jsonb_build_array(id,account_id,transfer_to_account_id,version) ORDER BY id) FROM public.flows WHERE budget_id='${budget}'),
 'schedules',(SELECT count(*) FROM public.schedules WHERE budget_id='${budget}'),
 'changes',(SELECT count(*) FROM public.occurrence_changes WHERE budget_id='${budget}'),
 'history',(SELECT jsonb_agg(jsonb_build_array(id,flow_id,live_schedule_id,account_id,version,account_snapshot->>'name',amount) ORDER BY id) FROM public.history WHERE budget_id='${budget}'),
 'payments',(SELECT jsonb_agg(jsonb_build_array(id,flow_id,live_schedule_id,history_id,version,amount) ORDER BY id) FROM public.transactions WHERE budget_id='${budget}'),
 'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'),
 'receipts',(SELECT count(*) FROM public.mutation_receipts),'deliveries',(SELECT count(*) FROM public.change_delivery),
 'events',(SELECT count(*) FROM public.scope_changes))`;

describe("transactional account deletion and replacement", () => {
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
  ) {
    const output =
      await database.sql(`BEGIN;${fixture}${seed}${schedules}${dependencies}${extra}${claims(actor)}${body}
      RESET ROLE;SET CONSTRAINTS ALL IMMEDIATE;SELECT to_jsonb(${query});ROLLBACK;`);
    return JSON.parse(output.split("\n").at(-2) ?? "") as unknown;
  }
  it.each([1, 2, 4])(
    "writer %s removes affected definitions while retaining history, payments and surviving balances",
    async (actor) => {
      expect(await run(save(), snapshot, actor)).toEqual({
        accounts: [
          [id(31), 500, 1],
          [id(32), 100, 1],
          [id(33), 0, 1],
        ],
        flows: [[id(54), id(32), null, 1]],
        schedules: 1,
        changes: 0,
        history: [
          [id(90), null, null, null, 2, "Synthetic original label", -10],
          [id(91), null, null, null, 2, "Synthetic older label", -20],
          [
            expect.stringMatching(/^[0-9a-f-]{36}$/),
            null,
            null,
            null,
            1,
            "Synthetic original",
            -10,
          ],
        ],
        payments: [
          [id(80), null, null, expect.stringMatching(/^[0-9a-f-]{36}$/), 2, 10],
          [id(84), id(54), id(64), null, 1, 10],
        ],
        revision: 1,
        receipts: 1,
        deliveries: 1,
        events: 14,
      });
      const result = accountMutationResultSchema.parse(
        await run(save(), undefined, actor),
      );
      expect(matchesAccountReceipt(request, result)).toBe(true);
      expect(result.entities).toEqual([]);
      expect(result.deleted).toEqual([
        {
          kind: "account",
          id: id(30),
          budgetId: budget,
          version: 2,
          bankAccountId: null,
        },
      ]);
    },
  );
  it("moves base/override references and active payment contribution without moving opening or archived balances", async () => {
    const result = accountMutationResultSchema.parse(await run(save(replace)));
    expect(matchesAccountReceipt(replace, result)).toBe(true);
    expect(result.entities[0]?.entity).toMatchObject({
      id: id(33),
      balance: -10,
      version: 2,
      lastModifiedBy: id(1),
    });
    expect(await run(save(replace), snapshot)).toEqual({
      accounts: [
        [id(31), 500, 1],
        [id(32), 100, 1],
        [id(33), -10, 2],
      ],
      flows: [
        [id(50), id(33), null, 2],
        [id(51), id(31), id(33), 2],
        [id(52), id(31), null, 2],
        [id(53), id(32), id(31), 2],
        [id(54), id(32), null, 1],
        [id(55), id(32), id(31), 2],
      ],
      schedules: 6,
      changes: 3,
      history: [
        [id(90), id(52), id(62), null, 2, "Synthetic original label", -10],
        [id(91), null, null, null, 2, "Synthetic older label", -20],
      ],
      payments: [
        [id(80), id(50), id(60), null, 1, 10],
        [id(84), id(54), id(64), null, 1, 10],
      ],
      revision: 1,
      receipts: 1,
      deliveries: 1,
      events: 13,
    });
    expect(
      await run(
        save(replace),
        `(SELECT jsonb_agg(jsonb_build_array(id,patch,version) ORDER BY id) FROM public.occurrence_changes)`,
      ),
    ).toEqual([
      [id(72), { accountId: id(33) }, 2],
      [id(73), { accountId: id(33) }, 2],
      [id(75), { transferToAccountId: id(33) }, 2],
    ]);
  });
  it("exact deletion replay remains correlated after the target disappears and cannot commit twice", async () => {
    const body = `${save()}SELECT set_config('synthetic.first',current_setting('synthetic.result'),true);${save()}
      DO $assert$ BEGIN IF current_setting('synthetic.first')::jsonb<>current_setting('synthetic.result')::jsonb THEN RAISE EXCEPTION 'Replay changed';END IF;END $assert$;`;
    expect(
      await run(
        body,
        `jsonb_build_object('receipts',(SELECT count(*) FROM public.mutation_receipts),'events',(SELECT count(*) FROM public.scope_changes),'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'))`,
      ),
    ).toEqual({ receipts: 1, events: 14, revision: 1 });
    await run(
      save() +
        reject(
          { ...request, replacement: replace.replacement },
          "22023",
          "EB_DUPLICATE_REQUEST_MISMATCH",
        ),
    );
  });
  it("refuses stale account, replacement and impact versions before any dependent effects", async () => {
    const baseline = await run("", snapshot);
    for (const invalid of [
      { ...request, expectedVersion: 2 },
      { ...request, expectedScopeRevision: 1 },
      {
        ...replace,
        replacement: { ...replace.replacement, expectedVersion: 2 },
      },
    ])
      expect(await run(reject(invalid), snapshot)).toEqual(baseline);
  });
  it("refuses foreign/missing replacements and both default and override-only self-transfers", async () => {
    const baseline = await run("", snapshot);
    expect(
      await run(
        reject(
          {
            ...replace,
            replacement: { accountId: id(999), expectedVersion: 1 },
          },
          "23503",
          "EB_ACCOUNT_NOT_FOUND",
        ),
        snapshot,
      ),
    ).toEqual(baseline);
    for (const target of [31, 32])
      expect(
        await run(
          reject(
            {
              ...replace,
              replacement: { accountId: id(target), expectedVersion: 1 },
            },
            "23514",
            "EB_TRANSFER_ACCOUNT",
          ),
          snapshot,
        ),
      ).toEqual(baseline);
    await run(
      reject(
        { ...replace, replacement: { accountId: id(34), expectedVersion: 1 } },
        "23503",
        "EB_ACCOUNT_NOT_FOUND",
      ),
      snapshot,
      1,
      `INSERT INTO public.budgets(id,name,currency) VALUES ('${id(21)}','Synthetic other','USD');INSERT INTO public.accounts(id,budget_id,name,type) VALUES ('${id(34)}','${id(21)}','Synthetic foreign','checking');`,
    );
  });
  it("requires current writer authority on first execution and on replay", async () => {
    const baseline = await run("", snapshot);
    for (const actor of [5, 6])
      expect(
        await run(reject(request, "42501", "EB_DENIED"), snapshot, actor),
      ).toEqual(baseline);
    expect(
      await run(
        reject(request, "42501", "EB_MEMBERSHIP_REQUIRED"),
        snapshot,
        3,
      ),
    ).toEqual(baseline);
    await run(
      save() +
        `RESET ROLE;DELETE FROM public.budget_access WHERE user_id='${id(1)}' AND budget_id='${budget}';${claims(1)}` +
        reject(request, "42501", "EB_DENIED"),
    );
  });
  it("requires current ownership for deleting a linked account and for replay after owner downgrade", async () => {
    const linked = `INSERT INTO public.bank_connections(id,budget_id,owner_user_id) VALUES ('${id(200)}','${budget}','${id(1)}');
      INSERT INTO public.bank_accounts(id,budget_id,connection_id,external_id,name,currency) VALUES ('${id(201)}','${budget}','${id(200)}','synthetic','Synthetic bank','JPY');UPDATE public.accounts SET bank_account_id='${id(201)}' WHERE id='${id(30)}';`;
    await run(reject(request, "42501", "EB_DENIED"), snapshot, 2, linked);
    const result = accountMutationResultSchema.parse(
      await run(save(), undefined, 1, linked),
    );
    expect(result.deleted[0]?.bankAccountId).toBe(id(201));
    await run(
      save() +
        `RESET ROLE;UPDATE public.budget_access SET role='edit' WHERE budget_id='${budget}' AND user_id='${id(1)}';${claims(1)}` +
        reject(request, "42501", "EB_DENIED"),
      undefined,
      1,
      linked,
    );
  });
  it("normalizes exact integral version spellings and rejects client-supplied impact/identity fields", async () => {
    await run(
      save() +
        `SELECT public.fn_account_mutate('${JSON.stringify(request).replace('"expectedVersion":1', '"expectedVersion":1.0').replace('"expectedScopeRevision":0', '"expectedScopeRevision":0e1')}'::jsonb);`,
    );
    for (const invalid of [
      { ...request, actorId: id(1) },
      { ...request, expectedScopeRevision: -1 },
      { ...request, expectedScopeRevision: 0.5 },
      { ...request, replacement: { accountId: id(30), expectedVersion: 1 } },
      {
        ...request,
        replacement: {
          accountId: id(33),
          expectedVersion: 1,
          transferBalance: true,
        },
      },
    ])
      await run(reject(invalid, "22023", "EB_INVALID_INPUT"), snapshot);
  });
  it("rolls back all effects when deleting a negative account would overflow surviving totals", async () => {
    const setup = `UPDATE public.accounts SET balance=CASE WHEN id='${id(30)}' THEN -1 WHEN id='${id(31)}' THEN 9007199254740991 WHEN id='${id(32)}' THEN 1 ELSE 0 END;`;
    const baseline = await run("", snapshot, 1, setup);
    expect(
      await run(
        reject(request, "22003", "EB_AMOUNT_OVERFLOW"),
        snapshot,
        1,
        setup,
      ),
    ).toEqual(baseline);
  });
  it.each([
    "accounts",
    "flows",
    "occurrence_changes",
    "history",
    "transactions",
  ])("rolls back when an affected %s version is exhausted", async (table) => {
    const setup = `UPDATE public.${table} SET version=9007199254740991;`;
    const adjusted =
      table === "accounts"
        ? { ...request, expectedVersion: Number.MAX_SAFE_INTEGER }
        : request;
    const baseline = await run("", snapshot, 1, setup);
    expect(
      await run(
        reject(adjusted, "22003", "EB_VERSION_OVERFLOW"),
        snapshot,
        1,
        setup,
      ),
    ).toEqual(baseline);
  });
  it("rolls back a final scope revision overflow", async () => {
    const setup = `UPDATE public.scope_revisions SET revision=9007199254740991 WHERE kind='budget' AND id='${budget}';`;
    const baseline = await run("", snapshot, 1, setup);
    expect(
      await run(
        reject(
          { ...request, expectedScopeRevision: Number.MAX_SAFE_INTEGER },
          "22003",
          "EB_REVISION_OVERFLOW",
        ),
        snapshot,
        1,
        setup,
      ),
    ).toEqual(baseline);
  });
  it.each([false, true])(
    "preserves source/matching and receipt associations with replacement=%s",
    async (moving) => {
      const result = await run(
        save(moving ? replace : request),
        `jsonb_build_object(
      'source',(SELECT jsonb_build_array(account_id,source_account_key,source_key,transaction_id,canonical_content) FROM public.source_identities WHERE id='${id(220)}'),
      'bank',(SELECT jsonb_build_array(account_id,matched_transaction_id,source_identity_id,version,amount) FROM public.bank_transactions WHERE id='${id(221)}'),
      'batch',(SELECT jsonb_build_array(account_id,state,source_account_key,version) FROM public.import_batches WHERE id='${id(210)}'),
      'receipt',(SELECT jsonb_build_array(paid_from_account_id,live_schedule_id,schedule_id,position,matched_bank_transaction_id,version) FROM public.receipts WHERE id='${id(230)}'),
      'posting',(SELECT jsonb_build_array(flow_id,live_schedule_id,transaction_id,amount,state,version) FROM public.receipt_postings WHERE id='${id(231)}'),
      'transaction',(SELECT jsonb_build_array(flow_id,live_schedule_id,source_identity,receipt_id,source,amount,version) FROM public.transactions WHERE id='${id(80)}'),
      'mappings',(SELECT count(*) FROM public.product_mappings),'rules',(SELECT count(*) FROM public.receipt_sync_rules))`,
        1,
        relations,
      );
      expect(result).toEqual({
        source: [
          null,
          "synthetic-original-namespace",
          "synthetic-row-1",
          id(80),
          { amount: -10, description: "Synthetic imported payment" },
        ],
        bank: [null, id(80), id(220), 2, -10],
        batch: [null, "cancelled", "synthetic-original-namespace", 2],
        receipt: [null, moving ? id(60) : null, id(60), 1, id(221), 2],
        posting: [
          moving ? id(50) : null,
          moving ? id(60) : null,
          id(80),
          10,
          "applied",
          moving ? 1 : 2,
        ],
        transaction: [
          moving ? id(50) : null,
          moving ? id(60) : null,
          id(220),
          id(230),
          "bank-reconciled",
          10,
          moving ? 1 : 2,
        ],
        mappings: moving ? 1 : 0,
        rules: moving ? 1 : 0,
      });
      await run(
        save(moving ? replace : request) +
          `RESET ROLE;DO $assert$ BEGIN
      BEGIN INSERT INTO public.source_identities(budget_id,source,source_account_key,source_key) VALUES
      ('${budget}','file','synthetic-original-namespace','synthetic-row-1');
      EXCEPTION WHEN unique_violation THEN RETURN;END;RAISE EXCEPTION 'Durable import identity lost';END $assert$;`,
        undefined,
        1,
        relations,
      );
    },
  );
  it.each([false, true])(
    "restores the captured deletion graph with replacement=%s into actual native rows",
    async (moving) => {
      const destination = `(eb_private.fn_portable_restore_key(${target},'budget',${json([budget])})->>0)::uuid`;
      const mapped = (kind: string, value: number) =>
        `(eb_private.fn_portable_restore_key(${target},'${kind}',${json([id(value)])})->>0)::uuid`;
      const result = await run(
        save(moving ? replace : request) +
          `RESET ROLE;${backupSeed}
          UPDATE public.jobs SET input_revision=1 WHERE id='${id(80)}';
          ${remember}${captureStage}
          SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);
          SELECT eb_private.fn_portable_restore_history_map(${target});
          SELECT eb_private.fn_portable_restore_actor_map(${target});
          DO $project$ DECLARE result jsonb;cursor_value bigint:=0;BEGIN FOR n IN 1..10 LOOP
            result:=eb_private.fn_portable_restore_project_step(${target},cursor_value);
            IF result->>'state'='projected' THEN RETURN;END IF;
            cursor_value:=(result->>'nextOffset')::bigint;
          END LOOP;RAISE EXCEPTION 'Synthetic projection did not finish';END $project$;
          SELECT eb_private.fn_portable_restore_materialize_graph(${target});`,
        `jsonb_build_object(
          'balances',(SELECT jsonb_agg(balance ORDER BY name) FROM public.accounts WHERE budget_id=${destination}),
          'flows',(SELECT count(*) FROM public.flows WHERE budget_id=${destination}),
          'history',(SELECT jsonb_agg(jsonb_build_array(account_id,account_snapshot->>'name',amount) ORDER BY name) FROM public.history WHERE budget_id=${destination}),
          'transaction',(SELECT jsonb_build_array(amount,source,balance_state,source_identity=${mapped("source-identity", 220)},receipt_id=${mapped("receipt", 230)},flow_id IS NULL) FROM public.transactions WHERE id=${mapped("transaction", 80)}),
          'source',(SELECT jsonb_build_array(account_id,source_account_key,source_key,transaction_id=${mapped("transaction", 80)}) FROM public.source_identities WHERE id=${mapped("source-identity", 220)}),
          'receipt',(SELECT jsonb_build_array(paid_from_account_id,matched_bank_transaction_id=${mapped("bank-transaction", 221)}) FROM public.receipts WHERE id=${mapped("receipt", 230)}),
          'posting',(SELECT jsonb_build_array(transaction_id=${mapped("transaction", 80)},amount,state,flow_id IS NULL) FROM public.receipt_postings WHERE id=${mapped("receipt-posting", 231)}),
          'batch',(SELECT jsonb_build_array(account_id,state) FROM public.import_batches WHERE id=${mapped("import-batch", 210)}))`,
        1,
        relations +
          `UPDATE eb_private.budget_guards SET currency_locked=true WHERE budget_id='${budget}';`,
      );
      expect(result).toEqual({
        balances: [100, moving ? -10 : 0, 500],
        flows: moving ? 6 : 1,
        history: [
          [null, "Synthetic older label", -20],
          [null, "Synthetic original label", -10],
          ...(!moving ? [[null, "Synthetic original", -10]] : []),
        ],
        transaction: [10, "bank-reconciled", "applied", true, true, !moving],
        source: [null, "synthetic-original-namespace", "synthetic-row-1", true],
        receipt: [null, true],
        posting: [true, 10, "applied", !moving],
        batch: [null, "cancelled"],
      });
    },
  );
  it("preserves every historical snapshot field while detaching live references", async () => {
    const frozen = `(SELECT jsonb_agg(to_jsonb(h)-ARRAY['account_id','transfer_to_account_id','flow_id','live_schedule_id','change_id','version','updated_at'] ORDER BY id) FROM public.history h WHERE id IN ('${id(90)}','${id(91)}'))`;
    await run(`RESET ROLE;SELECT set_config('synthetic.frozen',${frozen}::text,true);${claims(1)}${save()}
      RESET ROLE;DO $assert$ BEGIN IF current_setting('synthetic.frozen')::jsonb<>${frozen} THEN RAISE EXCEPTION 'Historical facts changed';END IF;END $assert$;`);
  });
  it("a later manual reversal uses the replacement's exactly transferred active contribution", async () => {
    const undo = {
      command: "transaction.delete",
      requestId: id(301),
      budgetId: budget,
      flowId: id(50),
      scheduleId: id(60),
      position: 1,
      expectedFlowVersion: 2,
      transactionId: id(80),
      expectedVersion: 1,
    };
    expect(
      await run(
        save(replace) + `SELECT public.fn_transaction_mutate(${json(undo)});`,
        `(SELECT jsonb_agg(jsonb_build_array(id,balance,version) ORDER BY id) FROM public.accounts WHERE budget_id='${budget}')`,
      ),
    ).toEqual([
      [id(31), 500, 1],
      [id(32), 100, 1],
      [id(33), 0, 3],
    ]);
  });
  it("reassigns incoming and override transfer sides from stored occurrences without double posting", async () => {
    const payments = `INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state) VALUES
      ('${id(83)}','${budget}','${id(53)}','${id(63)}','${id(63)}',1,'2026-10-01',10,'manual','applied'),
      ('${id(85)}','${budget}','${id(55)}','${id(65)}','${id(65)}',1,'2026-10-01',15,'manual','applied');`;
    const result = accountMutationResultSchema.parse(
      await run(save(replace), undefined, 1, payments),
    );
    expect(result.entities[0]?.entity).toMatchObject({
      id: id(33),
      balance: -5,
      version: 2,
    });
    const reverse = (flow: number, transaction: number, requestId: number) =>
      `SELECT public.fn_transaction_mutate(${json({ command: "transaction.delete", requestId: id(requestId), budgetId: budget, flowId: id(flow), scheduleId: id(flow + 10), position: 1, expectedFlowVersion: 2, transactionId: id(transaction), expectedVersion: 1 })});`;
    expect(
      await run(
        save(replace) +
          reverse(55, 85, 301) +
          reverse(53, 83, 302) +
          reverse(50, 80, 303),
        `(SELECT jsonb_agg(jsonb_build_array(id,balance) ORDER BY id) FROM public.accounts WHERE budget_id='${budget}')`,
        1,
        payments,
      ),
    ).toEqual([
      [id(31), 490],
      [id(32), 115],
      [id(33), 0],
    ]);
  });
  it("keeps an unchanged replacement version for a zero net active contribution", async () => {
    const payments = `INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state) VALUES
      ('${id(81)}','${budget}','${id(51)}','${id(61)}','${id(61)}',1,'2026-10-01',10,'manual','applied');`;
    const result = accountMutationResultSchema.parse(
      await run(save(replace), undefined, 1, payments),
    );
    expect(result.entities).toEqual([]);
    expect(matchesAccountReceipt(replace, result)).toBe(true);
    expect(
      await run(
        save(replace),
        `(SELECT jsonb_build_array(balance,version) FROM public.accounts WHERE id='${id(33)}')`,
        1,
        payments,
      ),
    ).toEqual([0, 1]);
  });
  it("moves income payments using their stored direction and refuses unsafe replacement balances", async () => {
    const income = `INSERT INTO public.categories(id,budget_id,name,type) VALUES ('${id(42)}','${budget}','Synthetic income','income');UPDATE public.flows SET category_id='${id(42)}' WHERE id='${id(50)}';`;
    const result = accountMutationResultSchema.parse(
      await run(save(replace), undefined, 1, income),
    );
    expect(result.entities[0]?.entity.balance).toBe(10);
    const unsafe =
      income +
      `UPDATE public.accounts SET balance=CASE WHEN id='${id(33)}' THEN 9007199254740991 WHEN id='${id(30)}' THEN -125 ELSE 0 END;SELECT eb_private.fn_account_totals('${budget}');`;
    const baseline = await run("", snapshot, 1, unsafe);
    expect(
      await run(
        reject(replace, "22003", "EB_AMOUNT_OVERFLOW"),
        snapshot,
        1,
        unsafe,
      ),
    ).toEqual(baseline);
  });
  it.each([
    "receipts",
    "receipt_postings",
    "import_batches",
    "bank_transactions",
  ])(
    "refuses exhausted dependent %s versions without losing source links",
    async (table) => {
      const extra =
        relations + `UPDATE public.${table} SET version=9007199254740991;`;
      const baseline = await run("", snapshot, 1, extra);
      expect(
        await run(
          reject(request, "22003", "EB_VERSION_OVERFLOW"),
          snapshot,
          1,
          extra,
        ),
      ).toEqual(baseline);
      expect(
        await run(
          reject(request, "22003", "EB_VERSION_OVERFLOW"),
          `(SELECT account_id FROM public.source_identities WHERE id='${id(220)}')`,
          1,
          extra,
        ),
      ).toBe(id(30));
    },
  );
});

async function isolatedFixture() {
  const database = await DisposableDatabase.create();
  try {
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
    await database.sql(fixture + seed + schedules + dependencies);
    return database;
  } catch (error) {
    await database.dispose();
    throw error;
  }
}
const raceCall = (
  value: unknown,
  actor: number,
  procedure:
    | "fn_account_mutate"
    | "fn_flow_mutate"
    | "fn_transaction_mutate" = "fn_account_mutate",
) => ({
  prepare: `CREATE FUNCTION pg_temp.delete_attempt() RETURNS text LANGUAGE plpgsql AS $test$
    BEGIN PERFORM public.${procedure}(${json(value)});RETURN 'committed';
    EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';
      WHEN raise_exception THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'conflict';END IF;RAISE;
      WHEN insufficient_privilege THEN IF SQLERRM IN ('EB_DENIED','EB_UNAUTHENTICATED') THEN RETURN 'denied';END IF;RAISE;
      WHEN foreign_key_violation THEN IF SQLERRM='EB_ACCOUNT_NOT_FOUND' THEN RETURN 'missing-account';END IF;RAISE;
    END $test$;GRANT EXECUTE ON FUNCTION pg_temp.delete_attempt() TO authenticated;`,
  run: `${claims(actor)}SELECT pg_temp.delete_attempt()`,
});
for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
  it(`serializes ${isolation} duplicate deletion without a second financial or event effect`, async () => {
    const database = await isolatedFixture();
    try {
      const outcomes = await synchronizedSql(database, isolation, [
        raceCall(request, 1),
        raceCall(request, 1),
      ]);
      if (isolation === "READ COMMITTED")
        expect(outcomes).toEqual(["committed", "committed"]);
      else
        expect([
          ["committed", "stale-snapshot"],
          ["stale-snapshot", "committed"],
        ]).toContainEqual(outcomes);
      expect(
        JSON.parse(
          await database.sql(
            `SELECT jsonb_build_object('accounts',(SELECT count(*) FROM public.accounts),'flows',(SELECT count(*) FROM public.flows),'history',(SELECT count(*) FROM public.history),'payments',(SELECT count(*) FROM public.transactions),'receipts',(SELECT count(*) FROM public.mutation_receipts),'events',(SELECT count(*) FROM public.scope_changes),'deliveries',(SELECT count(*) FROM public.change_delivery));`,
          ),
        ),
      ).toEqual({
        accounts: 3,
        flows: 1,
        history: 3,
        payments: 2,
        receipts: 1,
        events: 14,
        deliveries: 1,
      });
    } finally {
      await database.dispose();
    }
  });
  it(`serializes ${isolation} opposing replacement deletions without losing both accounts`, async () => {
    const database = await isolatedFixture();
    try {
      const opposite = {
        ...request,
        requestId: id(301),
        accountId: id(33),
        replacement: { accountId: id(30), expectedVersion: 1 },
      };
      const outcomes = await synchronizedSql(database, isolation, [
        raceCall(replace, 1),
        raceCall(opposite, 2),
      ]);
      expect(outcomes.filter((value) => value === "committed")).toHaveLength(1);
      expect(
        outcomes.every((value) =>
          ["committed", "conflict", "stale-snapshot"].includes(value),
        ),
      ).toBe(true);
      expect(
        await database.sql("SELECT count(*) FROM public.mutation_receipts"),
      ).toBe("1");
      expect(
        await database.sql("SELECT count(*) FROM public.change_delivery"),
      ).toBe("1");
      expect(await database.sql("SELECT count(*) FROM public.flows")).toBe("6");
      expect(
        JSON.parse(
          await database.sql(
            `SELECT jsonb_agg(jsonb_build_array(id,balance,version) ORDER BY id) FROM public.accounts WHERE id IN ('${id(30)}','${id(33)}')`,
          ),
        ),
      ).toEqual(
        outcomes[0] === "committed" ? [[id(33), -10, 2]] : [[id(30), -125, 1]],
      );
      expect(
        await database.sql(
          `SELECT account_id FROM public.flows WHERE id='${id(50)}'`,
        ),
      ).toBe(outcomes[0] === "committed" ? id(33) : id(30));
    } finally {
      await database.dispose();
    }
  });
  it.each(["edit", "new-flow", "payment"] as const)(
    `serializes ${isolation} deletion with concurrent %s and rechecks the reviewed impact`,
    async (operation) => {
      const database = await isolatedFixture();
      try {
        const other =
          operation === "edit"
            ? {
                command: "account.adjustBalance",
                requestId: id(301),
                budgetId: budget,
                accountId: id(30),
                expectedVersion: 1,
                input: { balance: 777 },
              }
            : operation === "new-flow"
              ? {
                  command: "flow.create",
                  requestId: id(301),
                  budgetId: budget,
                  input: {
                    name: "Synthetic concurrent flow",
                    accountId: id(30),
                    categoryId: id(40),
                    schedules: [],
                  },
                }
              : {
                  command: "transaction.create",
                  requestId: id(301),
                  budgetId: budget,
                  flowId: id(50),
                  scheduleId: id(60),
                  position: 1,
                  expectedFlowVersion: 1,
                  input: { date: "2026-10-01", amount: 20 },
                };
        const procedure =
          operation === "edit"
            ? "fn_account_mutate"
            : operation === "new-flow"
              ? "fn_flow_mutate"
              : "fn_transaction_mutate";
        const outcomes = await synchronizedSql(database, isolation, [
          raceCall(request, 1),
          raceCall(other, 2, procedure),
        ]);
        expect(outcomes.filter((value) => value === "committed")).toHaveLength(
          1,
        );
        expect(
          outcomes.every((value) =>
            [
              "committed",
              "conflict",
              "denied",
              "missing-account",
              "stale-snapshot",
            ].includes(value),
          ),
        ).toBe(true);
        const deleted = outcomes[0] === "committed";
        expect(
          await database.sql("SELECT count(*) FROM public.mutation_receipts"),
        ).toBe("1");
        expect(
          await database.sql("SELECT count(*) FROM public.change_delivery"),
        ).toBe("1");
        expect(
          await database.sql(
            `SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'`,
          ),
        ).toBe("1");
        expect(await database.sql("SELECT count(*) FROM public.accounts")).toBe(
          deleted ? "3" : "4",
        );
        expect(await database.sql("SELECT count(*) FROM public.flows")).toBe(
          deleted ? "1" : operation === "new-flow" ? "7" : "6",
        );
        expect(
          await database.sql("SELECT count(*) FROM public.transactions"),
        ).toBe(!deleted && operation === "payment" ? "3" : "2");
        expect(
          await database.sql(
            `SELECT balance FROM public.accounts WHERE id='${id(30)}'`,
          ),
        ).toBe(
          deleted
            ? ""
            : operation === "edit"
              ? "777"
              : operation === "payment"
                ? "-145"
                : "-125",
        );
        expect(await database.sql("SELECT count(*) FROM public.history")).toBe(
          deleted ? "3" : "2",
        );
      } finally {
        await database.dispose();
      }
    },
  );
  it.each(["membership", "identity"] as const)(
    `orders ${isolation} account deletion against %s revocation`,
    async (operation) => {
      const database = await isolatedFixture();
      try {
        const outcomes = await synchronizedSql(database, isolation, [
          raceCall(request, 2),
          {
            prepare: `CREATE FUNCTION pg_temp.revoke_delete_writer() RETURNS text LANGUAGE plpgsql AS $test$
          BEGIN ${operation === "membership" ? `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}'` : `DELETE FROM auth.users WHERE id='${id(2)}'`};RETURN 'revoked';
          EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';END $test$;`,
            run: "SELECT pg_temp.revoke_delete_writer()",
          },
        ]);
        if (isolation === "READ COMMITTED")
          expect([
            ["committed", "revoked"],
            ["denied", "revoked"],
          ]).toContainEqual(outcomes);
        else
          expect([
            ["committed", "stale-snapshot"],
            ["stale-snapshot", "revoked"],
          ]).toContainEqual(outcomes);
        const deleted = outcomes[0] === "committed";
        expect(await database.sql("SELECT count(*) FROM public.accounts")).toBe(
          deleted ? "3" : "4",
        );
        expect(
          await database.sql("SELECT count(*) FROM public.mutation_receipts"),
        ).toBe(deleted ? "1" : "0");
        expect(
          await database.sql("SELECT count(*) FROM public.change_delivery"),
        ).toBe(deleted ? "1" : "0");
        expect(
          await database.sql("SELECT count(*) FROM public.transactions"),
        ).toBe("2");
        expect(await database.sql("SELECT count(*) FROM public.history")).toBe(
          deleted ? "3" : "2",
        );
      } finally {
        await database.dispose();
      }
    },
  );
}

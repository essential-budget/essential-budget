import { createAdapterScope } from "../../packages/platform/src/adapter-scope.js";
import { createDataAdapter } from "../../packages/platform/src/data-adapter.js";
import {
  createFlowCollection,
  type FlowCollection,
} from "../../packages/platform/src/flow-collection.js";
import { createBrowserFlowJournal } from "../../packages/platform/src/flow-journal.js";
import { memoryStorage } from "../../packages/platform/tests/restore-setup-fixture.js";
import { platformError } from "../../packages/core/src/errors.js";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  flowCommandSchema,
  flowMutationResultSchema,
} from "../../packages/core/src/flows.js";
import { matchesFlowReceipt } from "../../packages/core/src/flow-receipt.js";
import { budgetEntryNeedsReload } from "../../packages/core/src/budget-entry.js";
import { changeReadResultSchema } from "../../packages/core/src/change-cursor.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
import {
  seed,
  schedules,
  dependencies,
  relations,
} from "./account-deletion-fixture.js";
import { references } from "./flow-deletion-fixture.js";
import { seed as backupSeed, remember } from "./backup-snapshot-fixture.js";
import { captureStage, target } from "./portable-restore-fixture.js";
import { synchronizedSql } from "./database-race.js";

const definitions = [60, 66, 67, 68].map((number) => ({
  id: id(number),
  amount: number === 60 ? 10 : number - 54,
  timing: {
    kind: "one-time",
    oneTimeDate: `2026-10-0${number === 60 ? 1 : number - 64}`,
    startingPosition: 1,
    endDate: null,
  },
}));
function command(targets = [60], amount = 99) {
  return {
    command: "flow.update",
    requestId: id(9950),
    budgetId: budget,
    flowId: id(50),
    expectedVersion: 1,
    patch: {
      name: "Synthetic updated",
      schedules: definitions.map((entry) =>
        targets.map(id).includes(entry.id) ? { ...entry, amount } : entry,
      ),
    },
    scheduleAmounts: {
      expectedScopeRevision: 0,
      schedules: targets.map((number) => ({
        scheduleId: id(number),
        expectedVersion: 1,
        amount,
      })),
    },
  };
}
const request = command();
const rows = fixture + seed + schedules + dependencies + relations + references;
const tables = [
  "accounts",
  "categories",
  "flows",
  "schedules",
  "schedule_positions",
  "occurrence_changes",
  "history",
  "transactions",
  "receipts",
  "receipt_postings",
  "product_mappings",
  "receipt_sync_rules",
  "source_identities",
  "bank_transactions",
  "import_batches",
  "scope_revisions",
  "scope_changes",
  "change_delivery",
  "mutation_receipts",
];
const snapshot = `jsonb_build_object(${tables.map((table) => `'${table}',(SELECT jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text) FROM public.${table} r)`).join(",")})`;
const financial = `jsonb_build_object(${["accounts", "categories", "schedule_positions", "occurrence_changes", "history", "transactions", "receipts", "receipt_postings", "product_mappings", "receipt_sync_rules", "source_identities", "bank_transactions", "import_batches"].map((table) => `'${table}',(SELECT jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text) FROM public.${table} r)`).join(",")})`;
const save = (value: unknown = request) =>
  `SELECT set_config('synthetic.result',public.fn_flow_mutate(${json(value)})::text,true);`;
const reject = (
  value: unknown,
  message = "EB_VERSION_CONFLICT",
  code = "P0001",
) =>
  `DO $test$ BEGIN BEGIN PERFORM public.fn_flow_mutate(${json(value)});EXCEPTION WHEN OTHERS THEN IF SQLSTATE='${code}' AND SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;RAISE EXCEPTION 'Expected amount operation refusal';END $test$;`;

async function createDatabase() {
  const db = await DisposableDatabase.create();
  try {
    await db.sql(readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"));
    const { manifest, sources } = readMigrations(process.cwd());
    await db.sql(migrationTransaction(manifest, "hosted", sources));
    return db;
  } catch (error) {
    await db.dispose();
    throw error;
  }
}
describe("atomic reviewed schedule amount", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await createDatabase();
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  async function run(
    body: string,
    query = "current_setting('synthetic.result')::jsonb",
    extra = "",
    actor: number | null = 1,
  ) {
    const output = await database.sql(
      `BEGIN;${rows}${extra}SELECT set_config('synthetic.before',(${snapshot})::text,true);SELECT set_config('synthetic.financial',(${financial})::text,true);${actor === null ? "SET LOCAL ROLE authenticated;" : claims(actor)}${body}RESET ROLE;SET CONSTRAINTS ALL IMMEDIATE;SELECT to_jsonb(${query});ROLLBACK;`,
    );
    return JSON.parse(output.split("\n").at(-2) ?? "") as unknown;
  }
  async function rollback(
    value: unknown,
    message = "EB_VERSION_CONFLICT",
    code = "P0001",
    extra = "",
    actor: number | null = 1,
  ) {
    expect(
      await run(
        reject(value, message, code),
        `current_setting('synthetic.before')::jsonb=${snapshot}`,
        extra,
        actor,
      ),
    ).toBe(true);
  }
  it.each([1, 2, 4])(
    "writer %s commits the reviewed amount while preserving every financial row",
    async (actor) => {
      const result = flowMutationResultSchema.parse(
        await run(save(), undefined, "", actor),
      );
      expect(matchesFlowReceipt(request, result)).toBe(true);
      expect(result.scopeRevision).toBe(1);
      expect(result.entities[0]?.entity.schedules[0]).toMatchObject({
        id: id(60),
        amount: 99,
        version: 2,
        kind: "one-time",
        deletedPositions: [],
        resolvedPositions: [],
      });
      expect(
        await run(
          save(),
          `current_setting('synthetic.financial')::jsonb=${financial}`,
          "",
          actor,
        ),
      ).toBe(true);
    },
  );
  it.each(["amount", "timing", "removal"] as const)(
    "%s review emits ordinary refresh hints without retiring the active budget entry",
    async (kind) => {
      const value = command();
      if (kind === "timing") {
        value.patch.schedules[0]!.timing = {
          ...value.patch.schedules[0]!.timing,
          oneTimeDate: "2026-11-01",
        };
      }
      const { scheduleAmounts, ...rest } = value;
      const proposed =
        kind === "removal"
          ? {
              ...rest,
              patch: {
                ...rest.patch,
                schedules: definitions.filter((row) => row.id !== id(68)),
              },
              scheduleRemovals: {
                expectedScopeRevision: 0,
                schedules: [{ scheduleId: id(68), expectedVersion: 1 }],
              },
            }
          : {
              ...value,
              scheduleAmounts,
              ...(kind === "timing"
                ? {
                    scheduleTimings: {
                      expectedScopeRevision: 0,
                      schedules: [
                        {
                          scheduleId: id(60),
                          expectedVersion: 1,
                          timing: value.patch.schedules[0]!.timing,
                        },
                      ],
                    },
                  }
                : {}),
            };
      const cursor = changeReadResultSchema.parse(
        await run(
          save(proposed),
          `public.fn_changes_read(${json({ scope: { kind: "budget", id: budget }, afterRevision: 0 })})`,
        ),
      );
      expect(cursor.state).toBe("changes");
      expect(cursor.scopeRevision).toBe(1);
      if (cursor.state !== "changes")
        throw new Error("Expected committed review hints");
      expect(
        cursor.changes.filter((hint) => hint.entityKind === "budget"),
      ).toEqual([
        {
          entityKind: "budget",
          entityId: budget,
          entityVersion: 1,
          operation: "upsert",
          scopeRevision: 1,
          requestId: value.requestId,
        },
      ]);
      expect(budgetEntryNeedsReload(cursor)).toBe(false);
    },
  );
  it.each([[60], [66], [67], [68], [60, 66, 67, 68]])(
    "preserves all dependencies for amount targets %s",
    async (...targets) => {
      expect(
        await run(
          save(command(targets as number[])),
          `current_setting('synthetic.financial')::jsonb=${financial}`,
        ),
      ).toBe(true);
    },
  );
  it("retains override amounts and source links through exact replay", async () => {
    expect(
      await run(
        save(command([60, 68])) + save(command([60, 68])),
        `jsonb_build_object('financial',current_setting('synthetic.financial')::jsonb=${financial},'amount',(eb_private.fn_open_occurrence_context('${budget}','${id(50)}','${id(60)}',1)->>'amount')::bigint,'otherAmount',(eb_private.fn_open_occurrence_context('${budget}','${id(50)}','${id(68)}',1)->>'amount')::bigint,'receipts',(SELECT count(*) FROM public.mutation_receipts),'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'))`,
      ),
    ).toEqual({
      financial: true,
      amount: 12,
      otherAmount: 4,
      receipts: 1,
      revision: 1,
    });
  });
  it("binds both dimensions before cleanup and archives the old amount in a mixed save", async () => {
    const timing = {
      kind: "monthly",
      startDate: "2026-10-01",
      intervalEvery: 1,
      monthDays: [1],
      startingPosition: 1,
      endDate: null,
    };
    const mixed = {
      ...request,
      patch: {
        name: "Synthetic combined",
        schedules: request.patch.schedules
          .filter((entry) => entry.id !== id(67))
          .map((entry) => (entry.id === id(60) ? { ...entry, timing } : entry)),
      },
      scheduleTimings: {
        expectedScopeRevision: 0,
        schedules: [{ scheduleId: id(60), expectedVersion: 1, timing }],
      },
      scheduleRemovals: {
        expectedScopeRevision: 0,
        schedules: [{ scheduleId: id(67), expectedVersion: 1 }],
      },
    };
    const result = flowMutationResultSchema.parse(await run(save(mixed)));
    expect(matchesFlowReceipt(mixed, result)).toBe(true);
    expect(result.entities[0]?.entity.schedules[0]).toMatchObject({
      id: id(60),
      amount: 99,
      kind: "monthly",
      version: 2,
      deletedPositions: [1],
    });
    expect(
      await run(
        save(mixed),
        `jsonb_build_object('archive',(SELECT jsonb_build_array(amount,budgeted_amount,name) FROM public.history WHERE schedule_id='${id(60)}'),'balance',(SELECT balance FROM public.accounts WHERE id='${id(30)}'),'receipts',(SELECT count(*) FROM public.mutation_receipts),'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'))`,
      ),
    ).toEqual({
      archive: [-10, 10, "Synthetic override"],
      balance: -125,
      receipts: 1,
      revision: 1,
    });
    const { scheduleAmounts: omittedAmount, ...unreviewedAmount } = mixed;
    void omittedAmount;
    const { scheduleTimings: omittedTiming, ...unreviewedTiming } = mixed;
    void omittedTiming;
    await rollback(unreviewedAmount, "EB_DEPENDENCY_CONFLICT", "23503");
    await rollback(unreviewedTiming, "EB_DEPENDENCY_CONFLICT", "23503");
  });
  it.each([3, 5, 6])(
    "refuses writer %s without revealing or changing data",
    async (actor) => {
      await rollback(
        request,
        actor === 3 ? "EB_MEMBERSHIP_REQUIRED" : "EB_DENIED",
        "42501",
        "",
        actor,
      );
    },
  );
  it("enforces root, child and scope versions and refuses redundant amount reviews", async () => {
    await rollback({ ...request, expectedVersion: 2 });
    await rollback({
      ...request,
      scheduleAmounts: { ...request.scheduleAmounts, expectedScopeRevision: 1 },
    });
    await rollback({
      ...request,
      scheduleAmounts: {
        ...request.scheduleAmounts,
        schedules: [
          { ...request.scheduleAmounts.schedules[0], expectedVersion: 2 },
        ],
      },
    });
    await rollback(command([60], 10), "EB_INVALID_INPUT", "22023");
    await rollback(
      { ...request, patch: { ...request.patch, name: "Synthetic unrelated" } },
      "EB_DUPLICATE_NAME",
      "23505",
    );
  });
  it("refuses forged, mismatched, duplicate and mixed-scope amount reviews", async () => {
    for (const invalid of [
      { ...request, scheduleAmounts: null },
      { ...request, patch: { name: "Synthetic missing complete patch" } },
      {
        ...request,
        scheduleAmounts: { ...request.scheduleAmounts, schedules: [] },
      },
      {
        ...request,
        scheduleAmounts: {
          ...request.scheduleAmounts,
          schedules: [
            ...request.scheduleAmounts.schedules,
            ...request.scheduleAmounts.schedules,
          ],
        },
      },
      {
        ...request,
        scheduleAmounts: {
          ...request.scheduleAmounts,
          schedules: [{ ...request.scheduleAmounts.schedules[0], amount: 98 }],
        },
      },
      {
        ...request,
        scheduleAmounts: {
          ...request.scheduleAmounts,
          schedules: [
            { ...request.scheduleAmounts.schedules[0], expectedVersion: 0 },
          ],
        },
      },
      {
        ...request,
        scheduleAmounts: { ...request.scheduleAmounts, actorId: id(2) },
      },
      {
        ...request,
        scheduleAmounts: {
          ...request.scheduleAmounts,
          schedules: [
            { ...request.scheduleAmounts.schedules[0], preserveHistory: false },
          ],
        },
      },
      {
        ...request,
        scheduleAmounts: {
          ...request.scheduleAmounts,
          expectedScopeRevision: -1,
        },
      },
      {
        ...request,
        scheduleAmounts: {
          ...request.scheduleAmounts,
          schedules: [
            { ...request.scheduleAmounts.schedules[0], scheduleId: id(68) },
          ],
        },
      },
      {
        ...request,
        scheduleTimings: {
          expectedScopeRevision: 1,
          schedules: [
            {
              scheduleId: id(60),
              expectedVersion: 1,
              timing: definitions[0]!.timing,
            },
          ],
        },
      },
      {
        ...request,
        scheduleTimings: {
          expectedScopeRevision: 0,
          schedules: [
            {
              scheduleId: id(60),
              expectedVersion: 2,
              timing: definitions[0]!.timing,
            },
          ],
        },
      },
    ])
      await rollback(invalid, "EB_INVALID_INPUT", "22023");
  });
  it("preserves independent financial root and unreviewed sibling boundaries", async () => {
    const { scheduleAmounts: omitted, ...ordinary } = request;
    void omitted;
    await rollback(ordinary, "EB_DEPENDENCY_CONFLICT", "23503");
    await rollback(
      { ...request, patch: { ...request.patch, accountId: id(32) } },
      "EB_DEPENDENCY_CONFLICT",
      "23503",
    );
    await rollback(
      {
        ...request,
        patch: {
          ...request.patch,
          schedules: request.patch.schedules.map((entry) =>
            entry.id === id(66) ? { ...entry, amount: 100 } : entry,
          ),
        },
      },
      "EB_DEPENDENCY_CONFLICT",
      "23503",
    );
    await rollback(
      {
        ...request,
        patch: {
          ...request.patch,
          schedules: request.patch.schedules.filter(
            (entry) => entry.id !== id(66),
          ),
        },
      },
      "EB_DEPENDENCY_CONFLICT",
      "23503",
    );
  });
  it("keeps the private review inaccessible and refuses unknown-outcome fingerprint changes", async () => {
    for (const role of ["anon", "authenticated", "service_role"])
      expect(
        await database.sql(
          `SELECT has_function_privilege('${role}','eb_private.fn_flow_schedule_amount(uuid,uuid,jsonb)','EXECUTE')`,
        ),
      ).toBe("f");
    expect(
      await run(
        save() +
          reject(command([60], 100), "EB_DUPLICATE_REQUEST_MISMATCH", "22023"),
        `(SELECT count(*) FROM public.mutation_receipts)`,
      ),
    ).toBe(1);
  });
  it.each([
    "resolved",
    "skipped",
    "partial",
    "protected",
    "keep-balance",
    "income",
    "transfer",
    "extended",
  ] as const)(
    "preserves actual %s undo and uses the new plan only for reopened occurrences",
    async (kind) => {
      const timing = {
        kind: "monthly",
        startDate: "2026-01-01",
        intervalEvery: 1,
        monthDays: [1],
        startingPosition: 1,
        endDate: null,
      };
      const extra =
        `INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,start_date,interval_every,month_days) VALUES ('${id(76)}','${budget}','${id(50)}',10,'monthly','2026-01-01',1,'{1}');` +
        (kind === "extended"
          ? `UPDATE public.schedules SET end_date='2026-03-01' WHERE id='${id(76)}';`
          : kind === "income"
            ? `INSERT INTO public.categories(id,budget_id,name,type) VALUES ('${id(42)}','${budget}','Synthetic income','income');UPDATE public.flows SET category_id='${id(42)}' WHERE id='${id(50)}';`
            : kind === "transfer"
              ? `UPDATE public.flows SET category_id='${id(41)}',transfer_to_account_id='${id(31)}' WHERE id='${id(50)}';`
              : "");
      const payment = {
        command: "transaction.create",
        requestId: id(9960),
        budgetId: budget,
        flowId: id(50),
        scheduleId: id(76),
        position: 2,
        expectedFlowVersion: 1,
        input: { amount: 7, date: "2026-02-01" },
      };
      const close = {
        command: kind === "skipped" ? "occurrence.skip" : "occurrence.resolve",
        requestId: id(9961),
        budgetId: budget,
        flowId: id(50),
        scheduleId: id(76),
        position: 2,
        expectedFlowVersion: kind === "partial" ? 2 : 1,
        ...(kind === "skipped" ? {} : { paidDate: "2026-02-01" }),
      };
      const plannedTiming =
        kind === "extended" ? { ...timing, endDate: "2026-05-01" } : timing;
      const edit = {
        ...request,
        expectedVersion: kind === "partial" ? 3 : 2,
        patch: {
          schedules: [
            ...definitions,
            { id: id(76), amount: 99, timing: plannedTiming },
          ],
        },
        scheduleAmounts: {
          expectedScopeRevision: kind === "partial" ? 2 : 1,
          schedules: [{ scheduleId: id(76), expectedVersion: 2, amount: 99 }],
        },
        ...(kind === "extended"
          ? {
              scheduleTimings: {
                expectedScopeRevision: 1,
                schedules: [
                  {
                    scheduleId: id(76),
                    expectedVersion: 2,
                    timing: plannedTiming,
                  },
                ],
              },
            }
          : {}),
      };
      const undo = {
        command: "occurrence.unresolve",
        requestId: id(9962),
        budgetId: budget,
        flowId: id(50),
        scheduleId: id(76),
        position: 2,
        expectedFlowVersion: kind === "partial" ? 4 : 3,
        expectedVersion: 1,
        reverseBalance: kind !== "keep-balance",
      };
      const historyId = `(SELECT item->'entity'->>'id' FROM jsonb_array_elements(current_setting('synthetic.closed')::jsonb->'entities') AS entries(item) WHERE item->>'kind'='history')`;
      const undoInput = `${json(undo)}||jsonb_build_object('historyId',${historyId})`;
      const before =
        (kind === "partial"
          ? `SELECT public.fn_transaction_mutate(${json(payment)});`
          : "") +
        `SELECT set_config('synthetic.closed',public.fn_resolution_mutate(${json(close)})::text,true);RESET ROLE;SELECT set_config('synthetic.frozen',(SELECT to_jsonb(h)::text FROM public.history h WHERE schedule_id='${id(76)}'),true);${claims()}` +
        save(edit) +
        `RESET ROLE;DO $assert$ BEGIN IF NOT EXISTS(SELECT 1 FROM public.history h WHERE schedule_id='${id(76)}' AND to_jsonb(h)=current_setting('synthetic.frozen')::jsonb) THEN RAISE EXCEPTION 'Amount edit rewrote history';END IF;END $assert$;${claims()}`;
      if (kind === "protected") {
        expect(
          await run(
            before +
              `RESET ROLE;INSERT INTO public.receipts(budget_id,currency,schedule_id,live_schedule_id,position,history_id) VALUES ('${budget}','JPY','${id(76)}','${id(76)}',2,(${historyId})::uuid);SELECT set_config('synthetic.protected',(${snapshot})::text,true);${claims()}DO $test$ BEGIN BEGIN PERFORM public.fn_resolution_mutate(${undoInput});EXCEPTION WHEN foreign_key_violation THEN IF SQLERRM='EB_DEPENDENCY_CONFLICT' THEN RETURN;END IF;RAISE;END;RAISE EXCEPTION 'Protected undo committed';END $test$;`,
            `current_setting('synthetic.protected')::jsonb=${snapshot}`,
            extra,
          ),
        ).toBe(true);
        return;
      }
      expect(
        await run(
          before + `SELECT public.fn_resolution_mutate(${undoInput});`,
          `jsonb_build_object('balance',(SELECT balance FROM public.accounts WHERE id='${id(30)}'),'peer',(SELECT balance FROM public.accounts WHERE id='${id(31)}'),'history',(SELECT count(*) FROM public.history WHERE schedule_id='${id(76)}'),'guards',(SELECT count(*) FROM public.schedule_positions WHERE schedule_id='${id(76)}'),'openAmount',(eb_private.fn_open_occurrence_context('${budget}','${id(50)}','${id(76)}',2)->>'amount')::bigint,'payment',(SELECT jsonb_agg(jsonb_build_array(amount,balance_state,live_schedule_id,history_id,version)) FROM public.transactions WHERE schedule_id='${id(76)}'),'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'))`,
          extra,
        ),
      ).toEqual({
        balance:
          kind === "partial" ? -132 : kind === "keep-balance" ? -135 : -125,
        peer: 500,
        history: 0,
        guards: 0,
        openAmount: 99,
        payment: kind === "partial" ? [[7, "applied", id(76), null, 3]] : null,
        revision: kind === "partial" ? 4 : 3,
      });
    },
  );
  it("restores changed amounts with frozen history, closed positions and financial links", async () => {
    const destination = `(eb_private.fn_portable_restore_key(${target},'budget',${json([budget])})->>0)::uuid`;
    expect(
      await run(
        save(command([60, 66, 67, 68])) +
          `RESET ROLE;${backupSeed}UPDATE public.jobs SET input_revision=1 WHERE id='${id(80)}';${remember}${captureStage}
      SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);SELECT eb_private.fn_portable_restore_history_map(${target});SELECT eb_private.fn_portable_restore_actor_map(${target});
      DO $project$ DECLARE result jsonb;cursor_value bigint:=0;BEGIN FOR n IN 1..10 LOOP result:=eb_private.fn_portable_restore_project_step(${target},cursor_value);IF result->>'state'='projected' THEN RETURN;END IF;cursor_value:=(result->>'nextOffset')::bigint;END LOOP;RAISE EXCEPTION 'Synthetic projection did not finish';END $project$;
      SELECT eb_private.fn_portable_restore_materialize_graph(${target});`,
        `jsonb_build_object('balances',(SELECT jsonb_agg(balance ORDER BY name) FROM public.accounts WHERE budget_id=${destination}),
      'flows',(SELECT count(*) FROM public.flows WHERE budget_id=${destination}),
      'schedules',(SELECT count(*) FROM public.schedules WHERE budget_id=${destination}),
      'transactions',(SELECT count(*) FROM public.transactions WHERE budget_id=${destination}),
      'detachedPayments',(SELECT count(*) FROM public.transactions WHERE budget_id=${destination} AND flow_id IS NOT NULL AND live_schedule_id IS NULL AND balance_state='applied'),
      'history',(SELECT count(*) FROM public.history WHERE budget_id=${destination}),
      'historyFlowLinks',(SELECT count(*) FROM public.history WHERE budget_id=${destination} AND flow_id IS NOT NULL),
      'guards',(SELECT count(*) FROM public.schedule_positions WHERE budget_id=${destination}),
      'frozenDates',(SELECT jsonb_agg(due_date ORDER BY due_date) FROM public.history WHERE budget_id=${destination} AND status='resolved'),
      'linked',(SELECT count(*) FROM public.receipt_postings p JOIN public.transactions t ON t.id=p.transaction_id WHERE p.budget_id=${destination} AND t.source_identity IS NOT NULL AND t.receipt_id=p.receipt_id AND t.flow_id=p.flow_id),
      'mappings',(SELECT count(*) FROM public.product_mappings m JOIN public.flows f ON f.id=m.flow_id WHERE m.budget_id=${destination} AND f.name='Synthetic updated'))`,
        `UPDATE eb_private.budget_guards SET currency_locked=true WHERE budget_id='${budget}';`,
      ),
    ).toEqual({
      balances: [-125, 100, 0, 500],
      flows: 6,
      schedules: 9,
      transactions: 2,
      detachedPayments: 0,
      history: 4,
      historyFlowLinks: 3,
      guards: 2,
      frozenDates: ["2026-10-01", "2026-10-01", "2026-10-02"],
      linked: 1,
      mappings: 1,
    });
  });
  it("recovers an actually committed amount edit through the adapter and durable journal after a lost reply", async () => {
    const isolated = await createDatabase();
    const scope = createAdapterScope();
    let first: FlowCollection | undefined;
    let second: FlowCollection | undefined;
    try {
      await isolated.sql("BEGIN;" + rows + "COMMIT;");
      const connection = scope.select({
        connectionId: id(900),
        mode: "hosted",
      });
      const commands: unknown[] = [];
      let lose = true;
      const adapter = createDataAdapter({
        scope,
        connection,
        timeoutMs: 30000,
        transport: {
          async execute(call) {
            const expression =
              call.operation === "bootstrap"
                ? "public.fn_session_bootstrap()"
                : call.operation === "flow.list"
                  ? `public.fn_flows_read(${json(call.request)})`
                  : call.operation === "flow.mutate"
                    ? `public.fn_flow_mutate(${json(call.request)})`
                    : null;
            if (!expression)
              throw new Error("Unexpected synthetic SQL operation");
            call.dispatched();
            const output = await isolated.sql(`\\set QUIET on
BEGIN;${claims()}SELECT ${expression};COMMIT;`);
            const result: unknown = JSON.parse(output.split("\n").at(-1) ?? "");
            if (call.operation === "flow.mutate") {
              commands.push(call.request);
              if (lose) {
                lose = false;
                throw platformError(
                  "transport_outcome_unknown",
                  request.requestId,
                );
              }
            }
            return result;
          },
        },
      });
      const context = scope.bind(
        connection,
        await adapter.bootstrap(connection),
      );
      const storage = memoryStorage();
      const journal = () =>
        createBrowserFlowJournal(
          storage,
          { instance: context.instanceId, user: context.userId },
          budget,
        );
      const reviewed = flowCommandSchema.parse(request);
      first = createFlowCollection({
        context,
        lifetime: new AbortController().signal,
        data: adapter,
        initial: await adapter.listFlows(context, { budgetId: budget }),
        journal: journal(),
      });
      await expect(first.mutate(reviewed)).rejects.toMatchObject({
        code: "transport_outcome_unknown",
      });
      expect(journal().read()).toEqual([reviewed]);
      first.dispose();
      second = createFlowCollection({
        context,
        lifetime: new AbortController().signal,
        data: adapter,
        initial: await adapter.listFlows(context, { budgetId: budget }),
        journal: journal(),
      });
      expect(
        second
          .getSnapshot()
          .confirmed.find((row) => row.id === id(50))!
          .schedules.map((row) => row.id),
      ).toEqual([60, 66, 67, 68].map(id));
      expect(
        second.getSnapshot().confirmed.find((row) => row.id === id(50))!
          .schedules[0],
      ).toMatchObject({
        id: id(60),
        kind: "one-time",
        amount: 99,
        version: 2,
        deletedPositions: [],
      });
      await second.retry(request.requestId);
      expect(commands).toEqual([reviewed, reviewed]);
      expect(journal().read()).toEqual([]);
      const output = await isolated.sql(
        `SELECT jsonb_build_object('receipts',(SELECT count(*) FROM public.mutation_receipts),'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'),'flowVersion',(SELECT version FROM public.flows WHERE id='${id(50)}'),'archive',(SELECT count(*) FROM public.history WHERE schedule_id='${id(60)}'),'guard',(SELECT count(*) FROM public.schedule_positions WHERE schedule_id='${id(60)}'),'linked',(SELECT count(*) FROM public.receipt_postings p JOIN public.transactions t ON t.id=p.transaction_id WHERE t.source_identity IS NOT NULL AND p.receipt_id=t.receipt_id AND t.flow_id=p.flow_id));`,
      );
      expect(JSON.parse(output)).toEqual({
        receipts: 1,
        revision: 1,
        flowVersion: 2,
        archive: 0,
        guard: 0,
        linked: 1,
      });
    } finally {
      first?.dispose();
      second?.dispose();
      scope.clear();
      await isolated.dispose();
    }
  });
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
    it.each(["occurrence", "payment", "unrelated"] as const)(
      `serializes ${isolation} amount against %s changes`,
      async (kind) => {
        const db = await createDatabase();
        try {
          await db.sql("BEGIN;" + rows + "COMMIT;");
          const amount = command([60, 68]);
          const contender =
            kind === "occurrence"
              ? `PERFORM public.fn_occurrence_mutate(${json({ command: "occurrence.update", requestId: id(9852), budgetId: budget, flowId: id(50), scheduleId: id(60), position: 1, expectedFlowVersion: 1, expectedVersion: 1, patch: { name: { operation: "set", value: "Synthetic concurrent occurrence" } } })});`
              : kind === "payment"
                ? `PERFORM public.fn_transaction_mutate(${json({ command: "transaction.create", requestId: id(9853), budgetId: budget, flowId: id(50), scheduleId: id(68), position: 1, expectedFlowVersion: 1, input: { amount: 1, date: "2026-10-04" } })});`
                : `PERFORM public.fn_flow_mutate(${json({ command: "flow.update", requestId: id(9854), budgetId: budget, flowId: id(51), expectedVersion: 1, patch: { name: "Synthetic unrelated update" } })});`;
          const participant = (body: string, actor: number) => ({
            prepare: `CREATE FUNCTION pg_temp.schedule_financial_race() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN ${body}RETURN 'committed';EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';WHEN raise_exception THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'conflict';END IF;RAISE;END $test$;GRANT EXECUTE ON FUNCTION pg_temp.schedule_financial_race() TO authenticated;`,
            run: `${claims(actor)}SELECT pg_temp.schedule_financial_race()`,
          });
          const outcomes = await synchronizedSql(db, isolation, [
            participant(`PERFORM public.fn_flow_mutate(${json(amount)});`, 1),
            participant(contender, 2),
          ]);
          if (isolation === "READ COMMITTED" && kind === "unrelated") {
            expect(outcomes[1]).toBe("committed");
            expect(["committed", "conflict"]).toContain(outcomes[0]);
          } else {
            expect(
              outcomes.filter((value) => value === "committed"),
            ).toHaveLength(1);
            expect(outcomes).toContain(
              isolation === "READ COMMITTED" ? "conflict" : "stale-snapshot",
            );
          }
          const edited = outcomes[0] === "committed";
          const paid = kind === "payment" && outcomes[1] === "committed";
          const output = await db.sql(`SELECT jsonb_build_object(
            'receipts',(SELECT count(*) FROM public.mutation_receipts),
            'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'),
            'schedules',(SELECT count(*) FROM public.schedules WHERE flow_id='${id(50)}'),
            'transactions',(SELECT count(*) FROM public.transactions),
            'balance',(SELECT balance FROM public.accounts WHERE id='${id(30)}'),
            'rootVersion',(SELECT version FROM public.flows WHERE id='${id(50)}'));`);
          const commits = outcomes.filter(
            (value) => value === "committed",
          ).length;
          expect(JSON.parse(output)).toEqual({
            receipts: commits,
            revision: commits,
            schedules: 4,
            transactions: paid ? 3 : 2,
            balance: paid ? -126 : -125,
            rootVersion: edited || kind !== "unrelated" ? 2 : 1,
          });
        } finally {
          await db.dispose();
        }
      },
    );
  }
  it.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
    "serializes %s reviewed writers so only one amount save and receipt commit",
    async (isolation) => {
      const db = await createDatabase();
      try {
        await db.sql("BEGIN;" + rows + "COMMIT;");
        const participant = (actor: number, requestId: string) => ({
          prepare: `CREATE FUNCTION pg_temp.reviewed_schedule_race() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN
          PERFORM public.fn_flow_mutate(${json({ ...request, requestId })});RETURN 'committed';
          EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';WHEN raise_exception THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'conflict';END IF;RAISE;END $test$;
          GRANT EXECUTE ON FUNCTION pg_temp.reviewed_schedule_race() TO authenticated;`,
          run: `${claims(actor)}SELECT pg_temp.reviewed_schedule_race()`,
        });
        const outcomes = await synchronizedSql(db, isolation, [
          participant(1, id(9850)),
          participant(2, id(9851)),
        ]);
        expect(outcomes.filter((value) => value === "committed")).toHaveLength(
          1,
        );
        expect(outcomes).toContain(
          isolation === "READ COMMITTED" ? "conflict" : "stale-snapshot",
        );
        const output = await db.sql(
          `SELECT jsonb_build_object('receipts',(SELECT count(*) FROM public.mutation_receipts),'version',(SELECT version FROM public.flows WHERE id='${id(50)}'),'schedules',(SELECT count(*) FROM public.schedules WHERE flow_id='${id(50)}'),'archive',(SELECT count(*) FROM public.history WHERE schedule_id='${id(60)}'),'guard',(SELECT count(*) FROM public.schedule_positions WHERE schedule_id='${id(60)}'));`,
        );
        expect(JSON.parse(output)).toEqual({
          receipts: 1,
          version: 2,
          schedules: 4,
          archive: 0,
          guard: 0,
        });
      } finally {
        await db.dispose();
      }
    },
  );
  it.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
    "orders %s amount writes against membership revocation",
    async (isolation) => {
      const db = await createDatabase();
      try {
        await db.sql("BEGIN;" + rows + "COMMIT;");
        const outcomes = await synchronizedSql(db, isolation, [
          {
            prepare: `CREATE FUNCTION pg_temp.amount_write() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM public.fn_flow_mutate(${json(request)});RETURN 'committed';EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';WHEN insufficient_privilege THEN IF SQLERRM='EB_DENIED' THEN RETURN 'denied';END IF;RAISE;WHEN deadlock_detected THEN RETURN 'deadlock';END $test$;GRANT EXECUTE ON FUNCTION pg_temp.amount_write() TO authenticated;`,
            run: `${claims(2)}SELECT pg_temp.amount_write()`,
          },
          {
            prepare: `CREATE FUNCTION pg_temp.amount_revoke() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}';RETURN 'revoked';EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';WHEN deadlock_detected THEN RETURN 'deadlock';END $test$;`,
            run: "SELECT pg_temp.amount_revoke()",
          },
        ]);
        if (isolation === "READ COMMITTED") {
          expect(outcomes[1]).toBe("revoked");
          expect(["committed", "denied"]).toContain(outcomes[0]);
        } else
          expect([
            ["committed", "stale-snapshot"],
            ["stale-snapshot", "revoked"],
          ]).toContainEqual(outcomes);
        const committed = outcomes[0] === "committed";
        const output = await db.sql(
          `SELECT jsonb_build_object('receipts',(SELECT count(*) FROM public.mutation_receipts),'version',(SELECT version FROM public.flows WHERE id='${id(50)}'),'archives',(SELECT count(*) FROM public.history WHERE schedule_id='${id(60)}'),'guards',(SELECT count(*) FROM public.schedule_positions WHERE schedule_id='${id(60)}'),'balance',(SELECT balance FROM public.accounts WHERE id='${id(30)}'));`,
        );
        expect(JSON.parse(output)).toEqual({
          receipts: committed ? 1 : 0,
          version: committed ? 2 : 1,
          archives: 0,
          guards: 0,
          balance: -125,
        });
      } finally {
        await db.dispose();
      }
    },
  );
  it("restores missing closed guards without rewriting or reattaching history", async () => {
    expect(
      await run(
        save(command([66])),
        `jsonb_build_object('history',(SELECT jsonb_build_array(live_schedule_id,amount,due_date,version) FROM public.history WHERE id='${id(280)}'),'guard',(SELECT jsonb_build_array(position,state,history_id) FROM public.schedule_positions WHERE schedule_id='${id(66)}'),'version',(SELECT version FROM public.schedules WHERE id='${id(66)}'))`,
        `DELETE FROM public.schedule_positions WHERE schedule_id='${id(66)}';UPDATE public.history SET live_schedule_id=NULL WHERE id='${id(280)}';`,
      ),
    ).toEqual({
      history: [null, -12, "2026-10-02", 1],
      guard: [1, "resolved", id(280)],
      version: 2,
    });
  });
  it("retains refusal for legacy detached payments without a trustworthy archive", async () => {
    await rollback(
      request,
      "EB_DEPENDENCY_CONFLICT",
      "23503",
      `UPDATE public.transactions SET live_schedule_id=NULL WHERE id='${id(80)}';`,
    );
  });
  it.each([0, Number.MAX_SAFE_INTEGER])(
    "accepts the safe planned amount boundary %s without touching balances",
    async (amount) => {
      const result = flowMutationResultSchema.parse(
        await run(save(command([60], amount))),
      );
      expect(matchesFlowReceipt(command([60], amount), result)).toBe(true);
      expect(result.entities[0]?.entity.schedules[0]?.amount).toBe(amount);
      expect(
        await run(
          save(command([60], amount)),
          `current_setting('synthetic.financial')::jsonb=${financial}`,
        ),
      ).toBe(true);
    },
  );
  it("rejects unsafe money, hostile review shapes and missing targets with full rollback", async () => {
    for (const amount of [
      -1,
      0.5,
      Number.MAX_SAFE_INTEGER + 1,
      "99",
      null,
      {},
    ]) {
      await rollback(
        {
          ...request,
          scheduleAmounts: {
            ...request.scheduleAmounts,
            schedules: [{ ...request.scheduleAmounts.schedules[0], amount }],
          },
        },
        "EB_INVALID_INPUT",
        "22023",
      );
    }
    for (const number of [61, 999])
      await rollback(
        {
          ...request,
          patch: {
            schedules: [
              ...definitions,
              { id: id(number), amount: 99, timing: definitions[0]!.timing },
            ],
          },
          scheduleAmounts: {
            expectedScopeRevision: 0,
            schedules: [
              { scheduleId: id(number), expectedVersion: 1, amount: 99 },
            ],
          },
        },
        "EB_SCHEDULE_NOT_FOUND",
        "23503",
      );
  });
  it("rejects exhausted root, child and scope versions without retaining repaired guards", async () => {
    const maximum = Number.MAX_SAFE_INTEGER;
    await rollback(
      { ...request, expectedVersion: maximum },
      "EB_VERSION_OVERFLOW",
      "22003",
      `UPDATE public.flows SET version=${maximum} WHERE id='${id(50)}';`,
    );
    await rollback(
      {
        ...request,
        scheduleAmounts: {
          ...request.scheduleAmounts,
          schedules: [
            {
              ...request.scheduleAmounts.schedules[0],
              expectedVersion: maximum,
            },
          ],
        },
      },
      "EB_VERSION_OVERFLOW",
      "22003",
      `UPDATE public.schedules SET version=${maximum} WHERE id='${id(60)}';`,
    );
    const value = command([66]);
    await rollback(
      {
        ...value,
        scheduleAmounts: {
          ...value.scheduleAmounts,
          expectedScopeRevision: maximum,
        },
      },
      "EB_REVISION_OVERFLOW",
      "22003",
      `DELETE FROM public.schedule_positions WHERE schedule_id='${id(66)}';UPDATE public.scope_revisions SET revision=${maximum} WHERE kind='budget' AND id='${budget}';`,
    );
  });
  it("rechecks current membership, session and permission even on receipt replay", async () => {
    await rollback(request, "EB_UNAUTHENTICATED", "42501", "", null);
    await rollback(
      request,
      "EB_MEMBERSHIP_REQUIRED",
      "42501",
      `DELETE FROM public.instance_members WHERE user_id='${id(2)}';`,
      2,
    );
    await rollback(
      request,
      "EB_UNAUTHENTICATED",
      "42501",
      `DELETE FROM auth.sessions WHERE user_id='${id(2)}';`,
      2,
    );
    await run(
      save() +
        `RESET ROLE;DELETE FROM public.budget_access WHERE user_id='${id(1)}';${claims()}` +
        reject(request, "EB_DENIED", "42501"),
    );
  });
});

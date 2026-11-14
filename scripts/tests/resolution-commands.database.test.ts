import {
  historyUndoContext,
  historyUndoIntent,
} from "../../packages/core/src/history-undo.js";
import { historyViewBaseline } from "../../packages/core/src/history-view.js";
import {
  historyTransactionPageSchema,
  assembleHistoryTransactionPages,
} from "../../packages/core/src/history-transactions.js";
import {
  budgetOccurrenceFamilySchema,
  budgetOccurrencePageSchema,
  assembleBudgetOccurrencePages,
} from "../../packages/core/src/budget-occurrence-pages.js";
import { readFileSync } from "node:fs";
import { z } from "zod";
import {
  resolutionMutationIntent,
  resolutionIntentCommand,
  matchesResolutionIntent,
} from "../../packages/core/src/resolution-intent.js";
import { transactionEntitySchema } from "../../packages/core/src/transactions.js";
import { matchesResolutionReceipt } from "../../packages/core/src/resolution-receipt.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  resolutionCommandSchema,
  resolutionMutationResultSchema,
} from "../../packages/core/src/resolutions.js";
import { historyEntitySchema } from "../../packages/core/src/history.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { synchronizedSql } from "./database-race.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
const account = id(30),
  destination = id(31),
  expense = id(40),
  income = id(41),
  transfer = id(42),
  flow = id(50),
  schedule = id(60),
  otherSchedule = id(61),
  transaction = id(70),
  change = id(80);
const maximum = Number.MAX_SAFE_INTEGER;
const seed = `INSERT INTO public.accounts(id,budget_id,name,type,balance,icon_name) VALUES ('${account}','${budget}','Synthetic checking','checking',100,'wallet'),('${destination}','${budget}','Synthetic savings','savings',200,NULL);
INSERT INTO public.categories(id,budget_id,name,type,icon_name) VALUES ('${expense}','${budget}','Synthetic expense','expense','basket'),('${income}','${budget}','Synthetic income','income',NULL),('${transfer}','${budget}','Synthetic transfer','transfer',NULL);
INSERT INTO public.flows(id,budget_id,account_id,category_id,name,description,show_progress,spans_period) VALUES ('${flow}','${budget}','${account}','${expense}','Synthetic flow','Synthetic description',true,true);
INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES ('${schedule}','${budget}','${flow}',123,'one-time','2011-12-30'),('${otherSchedule}','${budget}','${flow}',321,'one-time','2011-12-30');`;
const payment = `INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,description,source,balance_state) VALUES ('${transaction}','${budget}','${flow}','${schedule}','${schedule}',1,'2011-12-30',30,'Synthetic payment','manual','applied');`;
const target = {
  budgetId: budget,
  flowId: flow,
  scheduleId: schedule,
  position: 1,
  expectedFlowVersion: 1,
};
const resolve = {
  ...target,
  command: "occurrence.resolve",
  requestId: id(900),
  paidDate: "2024-02-29",
};
const skip = { ...target, command: "occurrence.skip", requestId: id(901) };
const undo = {
  ...target,
  command: "occurrence.unresolve",
  requestId: id(902),
  expectedFlowVersion: 2,
  expectedVersion: 1,
  reverseBalance: true,
};
const save = (request: unknown) =>
  `SELECT set_config('synthetic.result',public.fn_resolution_mutate(${json(request)})::text,true);`;
const undoInput = (patch: Record<string, unknown> = {}) =>
  `jsonb_build_object('historyId',(SELECT e->'entity'->>'id' FROM jsonb_array_elements(current_setting('synthetic.result')::jsonb->'entities') e WHERE e->>'kind'='history')) || ${json({ ...undo, ...patch })}`;
const undoSaved = (patch: Record<string, unknown> = {}) =>
  `SELECT set_config('synthetic.result',public.fn_resolution_mutate(${undoInput(patch)})::text,true);`;
const rejectUndo = (
  patch: Record<string, unknown>,
  condition: string,
  message: string,
) =>
  `DO $assert$ BEGIN BEGIN PERFORM public.fn_resolution_mutate(${undoInput(patch)}); EXCEPTION WHEN ${condition} THEN IF SQLERRM='${message}' THEN RETURN; END IF; RAISE; END; RAISE EXCEPTION 'Expected exact restoration rejection'; END $assert$;`;
const reject = (request: unknown, condition: string, message: string) =>
  `DO $assert$ BEGIN BEGIN PERFORM public.fn_resolution_mutate(${json(request)}); EXCEPTION WHEN ${condition} THEN IF SQLERRM='${message}' THEN RETURN; END IF; RAISE; END; RAISE EXCEPTION 'Expected exact resolution rejection'; END $assert$;`;
const balances = `(SELECT jsonb_agg(balance ORDER BY id) FROM public.accounts WHERE budget_id='${budget}')`;
const state = `jsonb_build_object(${["accounts", "flows", "schedules", "occurrence_changes", "history", "schedule_positions", "transactions", "mutation_receipts", "scope_changes", "scope_revisions", "change_delivery"].map((table) => `'${table}',(SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) FROM public.${table} t)`).join(",")})`;
const lastJson = (output: string): unknown =>
  JSON.parse(output.split("\n").at(-2) ?? "");
describe("scoped resolution, archival and restoration", () => {
  let database: DisposableDatabase;
  const initialize = async (db: DisposableDatabase) => {
    await db.sql(readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"));
    const { manifest, sources } = readMigrations(process.cwd());
    await db.sql(migrationTransaction(manifest, "hosted", sources));
  };
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    await initialize(database);
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  const run = async (
    body: string,
    query = "current_setting('synthetic.result')::jsonb",
    setup = seed,
    actor = 1,
  ) =>
    lastJson(
      await database.sql(
        `BEGIN; ${fixture} ${setup} ${claims(actor)} ${body} RESET ROLE; SELECT to_jsonb(${query}); ROLLBACK;`,
      ),
    );
  const unchanged = async (
    request: unknown,
    condition: string,
    message: string,
    setup = seed,
    actor = 1,
  ) =>
    expect(
      await run(
        `RESET ROLE; SELECT set_config('synthetic.before',(${state})::text,true); ${claims(actor)} ${reject(request, condition, message)}`,
        `current_setting('synthetic.before')::jsonb=${state}`,
        setup,
        actor,
      ),
    ).toBe(true);
  it("returns the locked balance for resolution and its committed reversal", async () => {
    const results = z
      .array(resolutionMutationResultSchema)
      .length(2)
      .parse(
        await run(
          `${save(resolve)} SELECT set_config('synthetic.resolved',current_setting('synthetic.result'),true); ${undoSaved()}`,
          `jsonb_build_array(current_setting('synthetic.resolved')::jsonb,current_setting('synthetic.result')::jsonb)`,
        ),
      );
    expect(
      results.map((result) =>
        result.entities
          .filter((entry) => entry.kind === "account")
          .map((entry) => [
            entry.entity.id,
            entry.balanceBefore,
            entry.entity.balance,
          ]),
      ),
    ).toEqual([[[account, 100, -23]], [[account, -23, 100]]]);
  });
  it.each([
    {
      name: "empty resolution with reversal",
      paid: false,
      deleted: false,
      reverse: true,
      transfer: false,
      expected: [100, 200],
    },
    {
      name: "empty resolution without reversal",
      paid: false,
      deleted: false,
      reverse: false,
      transfer: false,
      expected: [-23, 200],
    },
    {
      name: "paid resolution",
      paid: true,
      deleted: false,
      reverse: true,
      transfer: false,
      expected: [70, 200],
    },
    {
      name: "paid deletion",
      paid: true,
      deleted: true,
      reverse: true,
      transfer: false,
      expected: [70, 200],
    },
    {
      name: "empty deletion",
      paid: false,
      deleted: true,
      reverse: true,
      transfer: false,
      expected: [100, 200],
    },
    {
      name: "empty transfer resolution",
      paid: false,
      deleted: false,
      reverse: true,
      transfer: true,
      expected: [100, 200],
    },
  ])(
    "prepares and confirms original History undo for $name",
    async (scenario) => {
      const isolated = await DisposableDatabase.create();
      try {
        await initialize(isolated);
        const transferSetup = scenario.transfer
          ? `UPDATE public.flows SET category_id='${transfer}',transfer_to_account_id='${destination}' WHERE id='${flow}';`
          : "";
        const post = scenario.paid
          ? `SELECT public.fn_transaction_mutate(${json({ ...target, command: "transaction.create", requestId: id(990), input: { date: "2011-12-30", amount: 30 } })});`
          : "";
        const resolution = {
          ...(scenario.deleted ? skip : resolve),
          expectedFlowVersion: scenario.paid ? 2 : 1,
        };
        const receipt = resolutionMutationResultSchema.parse(
          lastJson(
            await isolated.sql(
              `BEGIN;${fixture}${seed}${transferSetup}${claims()}${post}SELECT public.fn_resolution_mutate(${json(resolution)});COMMIT;`,
            ),
          ),
        );
        const recorded = receipt.entities.find((row) => row.kind === "history");
        if (recorded?.kind !== "history")
          throw new Error("Missing original history");
        const reads = budgetOccurrenceFamilySchema.options
          .map(
            (family) =>
              `public.fn_budget_occurrences_read(${json({ budgetId: budget, family, afterId: null, expectedScopeRevision: null })})`,
          )
          .join(",");
        const pages = budgetOccurrencePageSchema
          .array()
          .parse(
            lastJson(
              await isolated.sql(
                `BEGIN;${claims()}SELECT jsonb_build_array(${reads});COMMIT;`,
              ),
            ),
          );
        const snapshot = assembleBudgetOccurrencePages(budget, pages);
        const baseline = historyViewBaseline(snapshot, recorded.entity.id);
        const page = historyTransactionPageSchema.parse(
          lastJson(
            await isolated.sql(
              `BEGIN;${claims()}SELECT public.fn_history_transactions_read(${json({ ...baseline.request, afterId: null })});COMMIT;`,
            ),
          ),
        );
        const archive = assembleHistoryTransactionPages(baseline.request, [
          page,
        ]);
        const context = historyUndoContext(
          snapshot,
          recorded.entity.id,
          archive,
        );
        expect(context.blocker).toBeNull();
        expect(context.allowsBalanceReversal).toBe(
          !scenario.paid && !scenario.deleted,
        );
        const intent = historyUndoIntent(id(991), context, scenario.reverse);
        expect(intent.expectedFlowVersion).toBe(scenario.paid ? 3 : 2);
        expect(intent.baseline.transactions.map((row) => row.id)).toEqual(
          recorded.entity.transactionIds,
        );
        const command = resolutionIntentCommand(intent);
        const restored = resolutionMutationResultSchema.parse(
          lastJson(
            await isolated.sql(
              `BEGIN;${claims()}SELECT public.fn_resolution_mutate(${json(command)});COMMIT;`,
            ),
          ),
        );
        expect(matchesResolutionIntent(intent, restored)).toBe(true);
        const replay = resolutionMutationResultSchema.parse(
          lastJson(
            await isolated.sql(
              `BEGIN;${claims()}SELECT public.fn_resolution_mutate(${json(command)});COMMIT;`,
            ),
          ),
        );
        expect(replay).toEqual(restored);
        expect(JSON.parse(await isolated.sql(`SELECT ${balances}`))).toEqual(
          scenario.expected,
        );
        expect(await isolated.sql("SELECT count(*) FROM public.history")).toBe(
          "0",
        );
        expect(
          await isolated.sql(
            "SELECT count(*) FROM public.transactions WHERE history_id IS NULL",
          ),
        ).toBe(scenario.paid ? "1" : "0");
        expect(
          await isolated.sql("SELECT count(*) FROM public.mutation_receipts"),
        ).toBe(scenario.paid ? "3" : "2");
      } finally {
        await isolated.dispose();
      }
    },
  );
  it.each([1, 2, 4])(
    "lets writer %s resolve from stored values and returns complete snapshots",
    async (actor) => {
      const result = resolutionMutationResultSchema.parse(
        await run(save(resolve), undefined, seed, actor),
      );
      expect(matchesResolutionReceipt(resolve, result)).toBe(true);
      const history = result.entities.find((e) => e.kind === "history")!.entity;
      expect(history).toMatchObject({
        budgetId: budget,
        flowId: flow,
        scheduleId: schedule,
        position: 1,
        status: "resolved",
        dueDate: "2011-12-30",
        payOnDate: "2011-12-30",
        paidDate: "2024-02-29",
        name: "Synthetic flow",
        description: "Synthetic description",
        amount: -123,
        budgetedAmount: 123,
        trackActuals: false,
        transactionIds: [],
        changeId: null,
        version: 1,
        accountSnapshot: {
          id: account,
          name: "Synthetic checking",
          type: "checking",
          iconName: "wallet",
        },
        categorySnapshot: {
          id: expense,
          name: "Synthetic expense",
          type: "expense",
          iconName: "basket",
          parent: null,
          paletteIndex: 0,
        },
        transferSnapshot: null,
      });
      expect(history.createdAt).toBe(history.updatedAt);
      expect(history.id).toMatch(/-7[0-9a-f]{3}-[89ab]/);
      const root = result.entities.find((e) => e.kind === "flow")!.entity;
      expect(root.version).toBe(2);
      expect(root.schedules.find((s) => s.id === schedule)).toMatchObject({
        resolvedPositions: [1],
        deletedPositions: [],
        version: 2,
      });
      expect(root.schedules.find((s) => s.id === otherSchedule)).toMatchObject({
        resolvedPositions: [],
        deletedPositions: [],
        version: 1,
      });
      expect(
        result.entities.find((e) => e.kind === "account")!.entity,
      ).toMatchObject({ balance: -23, lastModifiedBy: id(actor), version: 2 });
      expect(result.scopeRevision).toBe(1);
    },
  );
  it.each(["income", "transfer"])(
    "resolves and reverses %s from stored category direction",
    async (kind) => {
      const setup =
        seed +
        `UPDATE public.flows SET category_id='${kind === "income" ? income : transfer}',transfer_to_account_id=${kind === "transfer" ? `'${destination}'` : "NULL"} WHERE id='${flow}';`;
      const result = resolutionMutationResultSchema.parse(
        await run(save(resolve), undefined, setup),
      );
      expect(matchesResolutionReceipt(resolve, result)).toBe(true);
      expect(
        result.entities
          .filter((e) => e.kind === "account")
          .map((e) => e.entity.balance),
      ).toEqual(kind === "income" ? [223] : [-23, 323]);
      expect(
        result.entities.find((e) => e.kind === "history")!.entity,
      ).toMatchObject({ amount: kind === "income" ? 123 : -123 });
      expect(await run(save(resolve) + undoSaved(), balances, setup)).toEqual([
        100, 200,
      ]);
    },
  );
  it("honors override nulls, original schedule budget, ancestry and skipped-zone dates", async () => {
    const setup =
      seed +
      `INSERT INTO public.categories(id,budget_id,name,type,parent_id,icon_name) VALUES ('${id(43)}','${budget}','Synthetic child','expense','${expense}','cart'); INSERT INTO public.occurrence_changes(id,budget_id,flow_id,schedule_id,position,patch) VALUES ('${change}','${budget}','${flow}','${schedule}',1,${json({ name: "Synthetic override", description: null, categoryId: id(43), amount: 50, payOnDate: "2011-12-31", paidDate: null, status: "pending" })}); SET LOCAL TIME ZONE 'Pacific/Apia'; SET LOCAL datestyle='SQL, DMY';`;
    const result = resolutionMutationResultSchema.parse(
      await run(save({ ...resolve, paidDate: null }), undefined, setup),
    );
    expect(
      matchesResolutionReceipt({ ...resolve, paidDate: null }, result),
    ).toBe(true);
    expect(
      result.entities.find((e) => e.kind === "history")!.entity,
    ).toMatchObject({
      name: "Synthetic override",
      description: null,
      amount: -50,
      budgetedAmount: 123,
      dueDate: "2011-12-30",
      payOnDate: "2011-12-31",
      paidDate: null,
      changeId: change,
      categorySnapshot: {
        id: id(43),
        parent: { id: expense, name: "Synthetic expense", iconName: "basket" },
        paletteIndex: 0,
      },
    });
    expect(await run(save(resolve) + undoSaved(), balances, setup)).toEqual([
      100, 200,
    ]);
  });
  it("archives applied manual payments without reapplying money and restores the same IDs", async () => {
    const result = resolutionMutationResultSchema.parse(
      await run(save(resolve), undefined, seed + payment),
    );
    expect(matchesResolutionReceipt(resolve, result)).toBe(true);
    const history = result.entities.find((e) => e.kind === "history")!.entity;
    expect(history).toMatchObject({
      amount: -30,
      budgetedAmount: 123,
      transactionIds: [transaction],
    });
    expect(result.entities.filter((e) => e.kind === "account")).toEqual([]);
    expect(
      result.entities.find((e) => e.kind === "transaction")!.entity,
    ).toMatchObject({
      id: transaction,
      amount: 30,
      historyId: history.id,
      version: 2,
      balanceState: "applied",
    });
    const restored = resolutionMutationResultSchema.parse(
      await run(save(resolve) + undoSaved(), undefined, seed + payment),
    );
    expect(
      restored.entities.find((e) => e.kind === "transaction")!.entity,
    ).toMatchObject({
      id: transaction,
      amount: 30,
      historyId: null,
      version: 3,
    });
    expect(restored.entities.filter((e) => e.kind === "account")).toEqual([]);
    expect(restored.deleted).toHaveLength(1);
    expect(restored.deleted[0]).toMatchObject({ kind: "history", version: 2 });
  });
  it("round-trips real manual posting, resolution, restoration and deletion exactly once", async () => {
    const create = {
      ...target,
      command: "transaction.create",
      requestId: id(910),
      input: { date: "2011-12-30", amount: 30 },
    };
    const remove = {
      ...target,
      command: "transaction.delete",
      requestId: id(911),
      expectedFlowVersion: 4,
      expectedVersion: 3,
    };
    const body = `SELECT set_config('synthetic.payment',public.fn_transaction_mutate(${json(create)})::text,true); ${save({ ...resolve, expectedFlowVersion: 2 })} ${undoSaved({ expectedFlowVersion: 3 })}
    SELECT public.fn_transaction_mutate(${json(remove)} || jsonb_build_object('transactionId',(SELECT e->'entity'->>'id' FROM jsonb_array_elements(current_setting('synthetic.payment')::jsonb->'entities') e WHERE e->>'kind'='transaction')));`;
    expect(await run(body, balances)).toEqual([100, 200]);
    expect(
      await run(
        body,
        `jsonb_build_object('history',(SELECT count(*) FROM public.history),'positions',(SELECT count(*) FROM public.schedule_positions),'transactions',(SELECT count(*) FROM public.transactions),'receipts',(SELECT count(*) FROM public.mutation_receipts),'version',(SELECT version FROM public.flows))`,
      ),
    ).toEqual({
      history: 0,
      positions: 0,
      transactions: 0,
      receipts: 4,
      version: 5,
    });
  });
  it("archives only the selected schedule when two same-flow schedules share position one", async () => {
    const create = {
      ...target,
      command: "transaction.create",
      requestId: id(920),
      input: { date: "2011-12-30", amount: 30 },
    };
    const second = {
      ...create,
      requestId: id(921),
      scheduleId: otherSchedule,
      expectedFlowVersion: 2,
      input: { date: "2011-12-30", amount: 40 },
    };
    const body = `SELECT public.fn_transaction_mutate(${json(create)}); SELECT public.fn_transaction_mutate(${json(second)}); ${save({ ...resolve, expectedFlowVersion: 3 })}`;
    expect(
      await run(
        body,
        `jsonb_build_object('balances',${balances},'target',(SELECT jsonb_build_object('version',version,'archived',history_id IS NOT NULL,'amount',amount) FROM public.transactions WHERE schedule_id='${schedule}'),'other',(SELECT jsonb_build_object('version',version,'archived',history_id IS NOT NULL,'amount',amount) FROM public.transactions WHERE schedule_id='${otherSchedule}'),'historyCount',(SELECT count(*) FROM public.history),'positions',(SELECT count(*) FROM public.schedule_positions))`,
      ),
    ).toEqual({
      balances: [30, 200],
      target: { version: 2, archived: true, amount: 30 },
      other: { version: 1, archived: false, amount: 40 },
      historyCount: 1,
      positions: 1,
    });
    expect(
      await run(
        body + undoSaved({ expectedFlowVersion: 4 }),
        `jsonb_build_object('balances',${balances},'otherVersion',(SELECT version FROM public.transactions WHERE schedule_id='${otherSchedule}'),'linked',(SELECT count(*) FROM public.transactions WHERE history_id IS NOT NULL))`,
      ),
    ).toEqual({ balances: [30, 200], otherVersion: 1, linked: 0 });
  });
  it.each([false, true])(
    "skips and restores with reverseBalance=%s without a new financial effect",
    async (reverseBalance) => {
      for (const setup of [seed, seed + payment]) {
        const skipped = resolutionMutationResultSchema.parse(
          await run(save(skip), undefined, setup),
        );
        expect(matchesResolutionReceipt(skip, skipped)).toBe(true);
        expect(
          skipped.entities.find((e) => e.kind === "history")!.entity,
        ).toMatchObject({ status: "deleted", paidDate: null });
        expect(skipped.entities.filter((e) => e.kind === "account")).toEqual(
          [],
        );
        expect(
          await run(
            save(skip) + undoSaved({ reverseBalance }),
            balances,
            setup,
          ),
        ).toEqual([100, 200]);
      }
    },
  );
  it("preserves the explicit no-reversal choice for a no-transaction resolution", async () => {
    expect(
      await run(save(resolve) + undoSaved({ reverseBalance: false }), balances),
    ).toEqual([-23, 200]);
  });
  it("treats a recorded zero payment as actual zero rather than posting the plan", async () => {
    const result = resolutionMutationResultSchema.parse(
      await run(
        save(resolve),
        undefined,
        seed + payment + `UPDATE public.transactions SET amount=0;`,
      ),
    );
    expect(
      result.entities.find((e) => e.kind === "history")!.entity.amount,
    ).toBe(0);
    expect(result.entities.filter((e) => e.kind === "account")).toEqual([]);
  });
  it("retains frozen labels and ancestry after live metadata changes", async () => {
    const body =
      save(resolve) +
      `RESET ROLE; UPDATE public.accounts SET name='Synthetic renamed account' WHERE id='${account}'; UPDATE public.categories SET name='Synthetic renamed category' WHERE id='${expense}';`;
    const history = historyEntitySchema.parse(
      await run(
        body,
        `eb_private.fn_history_json('${budget}',(SELECT id FROM public.history))`,
      ),
    );
    expect(history.accountSnapshot.name).toBe("Synthetic checking");
    expect(history.categorySnapshot.name).toBe("Synthetic expense");
  });
  it.each([3, 5, 6])("denies nonwriter %s with full rollback", async (actor) =>
    unchanged(
      resolve,
      "insufficient_privilege",
      actor === 3 ? "EB_MEMBERSHIP_REQUIRED" : "EB_DENIED",
      seed,
      actor,
    ),
  );
  it("denies anonymous/service execution, direct archival writes and recovery-incomplete local calls", async () => {
    for (const role of ["anon", "service_role"])
      await database.sql(
        `BEGIN; ${fixture} ${seed} SET LOCAL ROLE ${role}; DO $assert$ BEGIN BEGIN PERFORM public.fn_resolution_mutate(${json(resolve)}); EXCEPTION WHEN insufficient_privilege THEN RETURN; END; RAISE EXCEPTION 'Unexpected resolution grant'; END $assert$; ROLLBACK;`,
      );
    await run(
      `DO $assert$ BEGIN BEGIN UPDATE public.transactions SET history_id=NULL; EXCEPTION WHEN insufficient_privilege THEN RETURN; END; RAISE EXCEPTION 'Unexpected direct archival write'; END $assert$;`,
      "true",
      seed + payment,
    );
    const local = await DisposableDatabase.create();
    try {
      const { manifest, sources } = readMigrations(process.cwd());
      await local.sql(migrationTransaction(manifest, "local", sources));
      await local.sql(
        `SET ROLE eb_local_app; SELECT public.fn_initialize_local_identity(); ${reject(resolve, "object_not_in_prerequisite_state", "EB_RECOVERY_REQUIRED")}`,
      );
    } finally {
      await local.dispose();
    }
  });
  it("rejects forged targets, invalid versions and computed input before storage", async () => {
    for (const [request, condition, message] of [
      [
        { ...resolve, budgetId: id(999) },
        "insufficient_privilege",
        "EB_DENIED",
      ],
      [{ ...resolve, flowId: id(999) }, "insufficient_privilege", "EB_DENIED"],
      [
        { ...resolve, scheduleId: id(999) },
        "foreign_key_violation",
        "EB_SCHEDULE_NOT_FOUND",
      ],
      [
        { ...resolve, position: 2 },
        "invalid_parameter_value",
        "EB_OCCURRENCE_NOT_FOUND",
      ],
      [
        { ...resolve, expectedFlowVersion: 2 },
        "raise_exception",
        "EB_VERSION_CONFLICT",
      ],
      [
        { ...undo, expectedFlowVersion: 1, historyId: id(999) },
        "foreign_key_violation",
        "EB_HISTORY_NOT_FOUND",
      ],
      ...[
        { ...resolve, amount: 123 },
        { ...resolve, actualAmount: 30 },
        { ...resolve, paidDate: undefined },
        { ...resolve, paidDate: "2023-02-29" },
        { ...skip, paidDate: null },
        { ...undo, historyId: id(90), reverseBalance: undefined },
        { ...resolve, position: 0 },
        { ...resolve, expectedFlowVersion: 0 },
        { ...resolve, actorId: id(2) },
      ].map(
        (request) =>
          [request, "invalid_parameter_value", "EB_INVALID_INPUT"] as const,
      ),
    ] as const)
      await unchanged(request, condition, message);
  });
  it.each(["receipt", "bank-reconciled", "deferred", "inert", "detached"])(
    "refuses %s transaction archival without changing anything",
    async (kind) => {
      const setup =
        seed +
        payment +
        `UPDATE public.transactions SET ${kind === "receipt" || kind === "bank-reconciled" ? `source='${kind}'` : kind === "detached" ? "live_schedule_id=NULL" : `balance_state='${kind}'`};`;
      for (const request of [resolve, skip])
        await unchanged(
          request,
          "foreign_key_violation",
          "EB_DEPENDENCY_CONFLICT",
          setup,
        );
    },
  );
  it("protects attached receipts and reverse posting/import links", async () => {
    for (const suffix of [
      `INSERT INTO public.receipts(budget_id,currency,schedule_id,live_schedule_id,position) VALUES ('${budget}','JPY','${schedule}','${schedule}',1);`,
      `INSERT INTO public.receipts(id,budget_id,currency) VALUES ('${id(90)}','${budget}','JPY'); INSERT INTO public.receipt_postings(budget_id,receipt_id,transaction_id,amount,state) VALUES ('${budget}','${id(90)}','${transaction}',30,'applied');`,
      `INSERT INTO public.source_identities(id,budget_id,account_id,source,source_key,source_account_key) VALUES ('${id(91)}','${budget}','${account}','synthetic','synthetic-row','synthetic-account'); UPDATE public.transactions SET source_identity='${id(91)}'; UPDATE public.source_identities SET transaction_id='${transaction}';`,
    ])
      await unchanged(
        resolve,
        "foreign_key_violation",
        "EB_DEPENDENCY_CONFLICT",
        seed + payment + suffix,
      );
  });
  it("replays normalized resolve/skip and undo without duplicate history or effects", async () => {
    for (const request of [resolve, skip])
      expect(
        await run(
          `${save(request)} SELECT set_config('synthetic.first',current_setting('synthetic.result'),true); ${save(request)}`,
          `jsonb_build_object('same',current_setting('synthetic.first')::jsonb=current_setting('synthetic.result')::jsonb,'history',(SELECT count(*) FROM public.history),'receipts',(SELECT count(*) FROM public.mutation_receipts))`,
        ),
      ).toEqual({ same: true, history: 1, receipts: 1 });
    expect(
      await run(
        `${save(resolve)} SELECT set_config('synthetic.created',current_setting('synthetic.result'),true); ${undoSaved()} SELECT set_config('synthetic.undone',current_setting('synthetic.result'),true); SELECT set_config('synthetic.result',current_setting('synthetic.created'),true); ${undoSaved()}`,
        `jsonb_build_object('same',current_setting('synthetic.undone')::jsonb=current_setting('synthetic.result')::jsonb,'balances',${balances},'history',(SELECT count(*) FROM public.history),'receipts',(SELECT count(*) FROM public.mutation_receipts))`,
      ),
    ).toEqual({ same: true, balances: [100, 200], history: 0, receipts: 2 });
  });
  it("requires current permission on replay and refuses closed occurrences and request reuse", async () => {
    await run(
      save(resolve) +
        reject(
          { ...resolve, paidDate: null },
          "invalid_parameter_value",
          "EB_DUPLICATE_REQUEST_MISMATCH",
        ),
      "true",
    );
    await run(
      save(resolve) +
        reject(
          { ...resolve, requestId: id(950), expectedFlowVersion: 2 },
          "foreign_key_violation",
          "EB_OCCURRENCE_CLOSED",
        ),
      "true",
    );
    await run(
      save(resolve) +
        `RESET ROLE; UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(2)}'; ${claims(2)} ${reject(resolve, "insufficient_privilege", "EB_DENIED")}`,
      "true",
      seed,
      2,
    );
  });
  it.each(["flow", "schedule", "transaction", "account", "revision"])(
    "rolls back resolution when %s version capacity is exhausted",
    async (kind) => {
      const table =
        kind === "flow"
          ? "flows"
          : kind === "schedule"
            ? "schedules"
            : kind === "transaction"
              ? "transactions"
              : "accounts";
      const key =
        kind === "flow"
          ? flow
          : kind === "schedule"
            ? schedule
            : kind === "transaction"
              ? transaction
              : account;
      const setup =
        seed +
        (kind === "transaction" ? payment : "") +
        (kind === "revision"
          ? `UPDATE public.scope_revisions SET revision=${maximum} WHERE kind='budget' AND id='${budget}';`
          : `UPDATE public.${table} SET version=${maximum} WHERE id='${key}';`);
      await unchanged(
        { ...resolve, expectedFlowVersion: kind === "flow" ? maximum : 1 },
        "numeric_value_out_of_range",
        kind === "revision" ? "EB_REVISION_OVERFLOW" : "EB_VERSION_OVERFLOW",
        setup,
      );
    },
  );
  it("rolls back balance and transaction aggregate overflow", async () => {
    await unchanged(
      resolve,
      "numeric_value_out_of_range",
      "EB_AMOUNT_OVERFLOW",
      seed +
        `UPDATE public.accounts SET balance=-${maximum} WHERE id='${account}';`,
    );
    await unchanged(
      resolve,
      "numeric_value_out_of_range",
      "EB_AMOUNT_OVERFLOW",
      seed +
        payment +
        `UPDATE public.transactions SET amount=${maximum}; INSERT INTO public.transactions(budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state) VALUES ('${budget}','${flow}','${schedule}','${schedule}',1,'2011-12-30',1,'manual','applied');`,
    );
  });
  it("rejects stale or mismatched restoration targets without unlinking history", async () => {
    for (const [patch, message, condition] of [
      [{ expectedVersion: 2 }, "EB_VERSION_CONFLICT", "raise_exception"],
      [{ expectedFlowVersion: 1 }, "EB_VERSION_CONFLICT", "raise_exception"],
      [{ position: 2 }, "EB_HISTORY_NOT_FOUND", "foreign_key_violation"],
      [
        { scheduleId: otherSchedule },
        "EB_HISTORY_NOT_FOUND",
        "foreign_key_violation",
      ],
      [{ historyId: id(999) }, "EB_HISTORY_NOT_FOUND", "foreign_key_violation"],
    ] as const)
      expect(
        await run(
          save(resolve) +
            `RESET ROLE; SELECT set_config('synthetic.before',(${state})::text,true); ${claims()} ${rejectUndo(patch, condition, message)}`,
          `current_setting('synthetic.before')::jsonb=${state}`,
          seed + payment,
        ),
      ).toBe(true);
  });
  it("refuses restoration when live definitions, original financial references or markers disagree", async () => {
    for (const suffix of [
      `UPDATE public.schedules SET one_time_date='2011-12-31' WHERE id='${schedule}';`,
      `UPDATE public.flows SET category_id='${income}' WHERE id='${flow}';`,
      `UPDATE public.history SET account_id=NULL;`,
      `DELETE FROM public.schedule_positions;`,
      `INSERT INTO public.receipts(budget_id,currency,schedule_id,live_schedule_id,position,history_id) SELECT '${budget}','JPY','${schedule}','${schedule}',1,id FROM public.history;`,
    ])
      expect(
        await run(
          save(resolve) +
            `RESET ROLE; ${suffix} SELECT set_config('synthetic.before',(${state})::text,true); ${claims()} ${rejectUndo({}, "foreign_key_violation", "EB_DEPENDENCY_CONFLICT")}`,
          `current_setting('synthetic.before')::jsonb=${state}`,
          seed + payment,
        ),
      ).toBe(true);
  });
  it("rolls back a restoration whose final reversed balance would overflow", async () => {
    expect(
      await run(
        save(resolve) +
          `RESET ROLE; UPDATE public.accounts SET balance=${maximum} WHERE id='${account}'; UPDATE public.accounts SET balance=-200 WHERE id='${destination}'; SELECT set_config('synthetic.before',(${state})::text,true); ${claims()} ${rejectUndo({}, "numeric_value_out_of_range", "EB_AMOUNT_OVERFLOW")}`,
        `current_setting('synthetic.before')::jsonb=${state}`,
      ),
    ).toBe(true);
  });
  it.each(["history", "transaction", "revision"])(
    "preserves all archival state when restoration exhausts %s capacity",
    async (kind) => {
      const suffix =
        kind === "revision"
          ? `UPDATE public.scope_revisions SET revision=${maximum} WHERE kind='budget' AND id='${budget}';`
          : `UPDATE public.${kind === "history" ? "history" : "transactions"} SET version=${maximum};`;
      expect(
        await run(
          save(resolve) +
            `RESET ROLE; ${suffix} SELECT set_config('synthetic.before',(${state})::text,true); ${claims()} ${rejectUndo(kind === "history" ? { expectedVersion: maximum } : {}, "numeric_value_out_of_range", kind === "revision" ? "EB_REVISION_OVERFLOW" : "EB_VERSION_OVERFLOW")}`,
          `current_setting('synthetic.before')::jsonb=${state}`,
          seed + payment,
        ),
      ).toBe(true);
    },
  );
  it("enforces current authority and canonical request identity on restoration replay", async () => {
    await run(
      save(resolve) +
        `RESET ROLE; UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(2)}'; ${claims(2)} ${rejectUndo({}, "insufficient_privilege", "EB_DENIED")}`,
      "true",
    );
    await run(
      save(resolve) +
        `SELECT set_config('synthetic.created',current_setting('synthetic.result'),true); ${undoSaved()} SELECT set_config('synthetic.result',current_setting('synthetic.created'),true); ${rejectUndo({ reverseBalance: false }, "invalid_parameter_value", "EB_DUPLICATE_REQUEST_MISMATCH")}`,
      "true",
    );
  });
  it("refuses existing foreign identities and foreign stored override accounts", async () => {
    const foreign =
      seed +
      `INSERT INTO public.budgets(id,name,currency) VALUES ('${id(21)}','Synthetic foreign','JPY'); INSERT INTO public.accounts(id,budget_id,name,type) VALUES ('${id(130)}','${id(21)}','Synthetic foreign account','checking'); INSERT INTO public.categories(id,budget_id,name,type) VALUES ('${id(140)}','${id(21)}','Synthetic foreign category','expense'); INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES ('${id(150)}','${id(21)}','${id(130)}','${id(140)}','Synthetic foreign flow'); INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES ('${id(160)}','${id(21)}','${id(150)}',1,'one-time','2011-12-30');`;
    for (const [request, condition, message] of [
      [
        { ...resolve, budgetId: id(21), flowId: id(150), scheduleId: id(160) },
        "insufficient_privilege",
        "EB_DENIED",
      ],
      [{ ...resolve, flowId: id(150) }, "insufficient_privilege", "EB_DENIED"],
      [
        { ...resolve, scheduleId: id(160) },
        "foreign_key_violation",
        "EB_SCHEDULE_NOT_FOUND",
      ],
    ] as const)
      await unchanged(request, condition, message, foreign);
    await unchanged(
      resolve,
      "foreign_key_violation",
      "EB_ACCOUNT_NOT_FOUND",
      foreign +
        `INSERT INTO public.occurrence_changes(budget_id,flow_id,schedule_id,position,patch) VALUES ('${budget}','${flow}','${schedule}',1,${json({ accountId: id(130) })});`,
    );
  });
  it("round-trips a maximum-magnitude transfer and returns all exact final values", async () => {
    const setup =
      seed +
      `UPDATE public.accounts SET balance=0; UPDATE public.flows SET category_id='${transfer}',transfer_to_account_id='${destination}' WHERE id='${flow}'; UPDATE public.schedules SET amount=${maximum} WHERE id='${schedule}';`;
    const result = resolutionMutationResultSchema.parse(
      await run(save(resolve), undefined, setup),
    );
    expect(
      result.entities
        .filter((e) => e.kind === "account")
        .map((e) => e.entity.balance),
    ).toEqual([-maximum, maximum]);
    expect(
      result.entities.find((e) => e.kind === "history")!.entity.amount,
    ).toBe(-maximum);
    expect(await run(save(resolve) + undoSaved(), balances, setup)).toEqual([
      0, 0,
    ]);
  });
  it("keeps private resolution parsers and snapshot helpers inaccessible", async () => {
    expect(
      await database.sql(
        `SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace CROSS JOIN unnest(ARRAY['anon','authenticated','service_role']) r WHERE n.nspname='eb_private' AND p.proname IN ('fn_resolution_command_input','fn_category_snapshot') AND has_function_privilege(r,p.oid,'EXECUTE')`,
      ),
    ).toBe("0");
  });
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
    it(`orders ${isolation} resolution against writer revocation`, async () => {
      const isolated = await DisposableDatabase.create();
      try {
        await initialize(isolated);
        await isolated.sql(fixture + seed);
        const outcomes = await synchronizedSql(isolated, isolation, [
          {
            prepare: `CREATE FUNCTION pg_temp.resolve() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM public.fn_resolution_mutate(${json(resolve)}); RETURN 'committed'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN insufficient_privilege THEN IF SQLERRM='EB_DENIED' THEN RETURN 'denied'; END IF; RAISE; WHEN deadlock_detected THEN RETURN 'deadlock'; END $test$; GRANT EXECUTE ON FUNCTION pg_temp.resolve() TO authenticated;`,
            run: `${claims(2)} SELECT pg_temp.resolve()`,
          },
          {
            prepare: `CREATE FUNCTION pg_temp.revoke_writer() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}'; RETURN 'revoked'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN deadlock_detected THEN RETURN 'deadlock'; END $test$;`,
            run: "SELECT pg_temp.revoke_writer()",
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
        expect(JSON.parse(await isolated.sql(`SELECT ${balances}`))).toEqual(
          outcomes[0] === "committed" ? [-23, 200] : [100, 200],
        );
      } finally {
        await isolated.dispose();
      }
    });
    it(`serializes ${isolation} posting against resolution without double posting`, async () => {
      const isolated = await DisposableDatabase.create();
      try {
        await initialize(isolated);
        await isolated.sql(fixture + seed);
        const post = {
          ...target,
          command: "transaction.create",
          requestId: id(970),
          input: { date: "2011-12-30", amount: 30 },
        };
        const participants = [
          { fn: "fn_resolution_mutate", request: resolve },
          { fn: "fn_transaction_mutate", request: post },
        ];
        const outcomes = await synchronizedSql(
          isolated,
          isolation,
          participants.map(({ fn, request }) => ({
            prepare: `CREATE FUNCTION pg_temp.mutate() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM public.${fn}(${json(request)}); RETURN 'committed'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN raise_exception THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'version-conflict'; END IF; RAISE; WHEN deadlock_detected THEN RETURN 'deadlock'; END $test$; GRANT EXECUTE ON FUNCTION pg_temp.mutate() TO authenticated;`,
            run: `${claims()} SELECT pg_temp.mutate()`,
          })),
        );
        expect(outcomes.filter((v) => v === "committed")).toHaveLength(1);
        expect(outcomes).toContain(
          isolation === "READ COMMITTED"
            ? "version-conflict"
            : "stale-snapshot",
        );
        if (outcomes[1] === "committed")
          await isolated.sql(
            `BEGIN; ${claims()} ${save({ ...resolve, expectedFlowVersion: 2 })} COMMIT;`,
          );
        else
          await isolated.sql(
            `BEGIN; ${claims()} DO $assert$ BEGIN BEGIN PERFORM public.fn_transaction_mutate(${json({ ...post, expectedFlowVersion: 2 })}); EXCEPTION WHEN foreign_key_violation THEN IF SQLERRM='EB_OCCURRENCE_CLOSED' THEN RETURN; END IF; RAISE; END; RAISE EXCEPTION 'Posting into closed history accepted'; END $assert$; COMMIT;`,
          );
        expect(JSON.parse(await isolated.sql(`SELECT ${balances}`))).toEqual(
          outcomes[1] === "committed" ? [70, 200] : [-23, 200],
        );
        expect(await isolated.sql("SELECT count(*) FROM public.history")).toBe(
          "1",
        );
      } finally {
        await isolated.dispose();
      }
    });
    it(`serializes ${isolation} duplicate undo with a single reversal`, async () => {
      const isolated = await DisposableDatabase.create();
      try {
        await initialize(isolated);
        await isolated.sql(
          `BEGIN; ${fixture} ${seed} ${claims()} ${save(resolve)} COMMIT;`,
        );
        const historyId = await isolated.sql("SELECT id FROM public.history");
        const request = { ...undo, historyId };
        const participant = {
          prepare: `CREATE FUNCTION pg_temp.restore() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM public.fn_resolution_mutate(${json(request)}); RETURN 'committed'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN deadlock_detected THEN RETURN 'deadlock'; END $test$; GRANT EXECUTE ON FUNCTION pg_temp.restore() TO authenticated;`,
          run: `${claims()} SELECT pg_temp.restore()`,
        };
        const outcomes = await synchronizedSql(isolated, isolation, [
          participant,
          participant,
        ]);
        expect(outcomes.filter((v) => v === "committed")).toHaveLength(
          isolation === "READ COMMITTED" ? 2 : 1,
        );
        expect(
          outcomes.every((v) => v === "committed" || v === "stale-snapshot"),
        ).toBe(true);
        expect(JSON.parse(await isolated.sql(`SELECT ${balances}`))).toEqual([
          100, 200,
        ]);
        expect(await isolated.sql("SELECT count(*) FROM public.history")).toBe(
          "0",
        );
        expect(
          await isolated.sql("SELECT count(*) FROM public.mutation_receipts"),
        ).toBe("2");
      } finally {
        await isolated.dispose();
      }
    });
    it(`serializes ${isolation} duplicate resolution and competing resolve/skip`, async () => {
      const isolated = await DisposableDatabase.create();
      try {
        await initialize(isolated);
        await isolated.sql(fixture + seed);
        const race = (requests: unknown[]) =>
          synchronizedSql(
            isolated,
            isolation,
            requests.map((request) => ({
              prepare: `CREATE FUNCTION pg_temp.transition() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM public.fn_resolution_mutate(${json(request)}); RETURN 'committed'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN raise_exception THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'version-conflict'; END IF; RAISE; WHEN deadlock_detected THEN RETURN 'deadlock'; END $test$; GRANT EXECUTE ON FUNCTION pg_temp.transition() TO authenticated;`,
              run: `${claims()} SELECT pg_temp.transition()`,
            })),
          );
        const retries = await race([resolve, resolve]);
        expect(retries.filter((v) => v === "committed")).toHaveLength(
          isolation === "READ COMMITTED" ? 2 : 1,
        );
        expect(
          retries.every((v) => v === "committed" || v === "stale-snapshot"),
        ).toBe(true);
        const outcomes = await race([
          {
            ...resolve,
            requestId: id(960),
            scheduleId: otherSchedule,
            expectedFlowVersion: 2,
          },
          {
            ...skip,
            requestId: id(961),
            scheduleId: otherSchedule,
            expectedFlowVersion: 2,
          },
        ]);
        expect(outcomes.filter((v) => v === "committed")).toHaveLength(1);
        expect(outcomes).toContain(
          isolation === "READ COMMITTED"
            ? "version-conflict"
            : "stale-snapshot",
        );
        expect(JSON.parse(await isolated.sql(`SELECT ${balances}`))).toEqual(
          outcomes[0] === "committed" ? [-344, 200] : [-23, 200],
        );
        expect(await isolated.sql("SELECT count(*) FROM public.history")).toBe(
          "2",
        );
      } finally {
        await isolated.dispose();
      }
    });
  }
  it("correlates a zero-plan resolution without an account posting", async () => {
    const setup =
      seed + `UPDATE public.schedules SET amount=0 WHERE id='${schedule}';`;
    const result = resolutionMutationResultSchema.parse(
      await run(save(resolve), undefined, setup),
    );
    expect(matchesResolutionReceipt(resolve, result)).toBe(true);
    expect(result.entities.filter((entry) => entry.kind === "account")).toEqual(
      [],
    );
    expect(
      result.entities.find((entry) => entry.kind === "history")!.entity.amount,
    ).toBe(0);
    expect(await run(save(resolve), balances, setup)).toEqual([100, 200]);
  });
  for (const profile of ["expense", "zero", "income", "transfer"] as const) {
    const setup =
      seed +
      (profile === "zero"
        ? `UPDATE public.schedules SET amount=0 WHERE id='${schedule}';`
        : profile === "income"
          ? `UPDATE public.flows SET category_id='${income}' WHERE id='${flow}';`
          : profile === "transfer"
            ? `UPDATE public.flows SET category_id='${transfer}',transfer_to_account_id='${destination}' WHERE id='${flow}';`
            : "");
    for (const action of [resolve, skip]) {
      for (const withPayment of [false, true]) {
        it.each([false, true])(
          `correlates ${profile} ${action.command} restoration with payments=${withPayment} and reverseBalance=%s`,
          async (reverseBalance) => {
            const exchange = z
              .strictObject({
                originalTransactions: z.array(transactionEntitySchema),
                archived: resolutionMutationResultSchema,
                command: resolutionCommandSchema,
                first: resolutionMutationResultSchema,
                replay: resolutionMutationResultSchema,
              })
              .parse(
                await run(
                  `${save(action)} SELECT set_config('synthetic.undo_input',(${undoInput({ reverseBalance })})::text,true);
                  SELECT set_config('synthetic.undone',public.fn_resolution_mutate(current_setting('synthetic.undo_input')::jsonb)::text,true);
                  SELECT set_config('synthetic.replay',public.fn_resolution_mutate(current_setting('synthetic.undo_input')::jsonb)::text,true);`,
                  `jsonb_build_object('originalTransactions',current_setting('synthetic.original_payments')::jsonb,'archived',current_setting('synthetic.result')::jsonb,'command',current_setting('synthetic.undo_input')::jsonb,'first',current_setting('synthetic.undone')::jsonb,'replay',current_setting('synthetic.replay')::jsonb)`,
                  setup +
                    (withPayment ? payment : "") +
                    `SELECT set_config('synthetic.original_payments',(SELECT COALESCE(jsonb_agg(eb_private.fn_transaction_json(budget_id,id) ORDER BY id),'[]'::jsonb) FROM public.transactions WHERE budget_id='${budget}' AND schedule_id='${schedule}')::text,true);`,
                ),
              );
            expect(exchange.replay).toEqual(exchange.first);
            const original = resolutionMutationIntent(action, {
              history: null,
              transactions: exchange.originalTransactions,
            });
            expect(matchesResolutionIntent(original, exchange.archived)).toBe(
              true,
            );
            const undoIntent = resolutionMutationIntent(exchange.command, {
              history: exchange.archived.entities.find(
                (row) => row.kind === "history",
              )!.entity,
              transactions: exchange.archived.entities
                .filter((row) => row.kind === "transaction")
                .map((row) => row.entity),
            });
            for (const receipt of [exchange.first, exchange.replay]) {
              expect(matchesResolutionReceipt(exchange.command, receipt)).toBe(
                true,
              );
              expect(matchesResolutionIntent(undoIntent, receipt)).toBe(true);
            }
          },
        );
      }
    }
  }
});

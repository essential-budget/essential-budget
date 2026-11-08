import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  occurrenceChangeEntitySchema,
  occurrenceMutationResultSchema,
} from "../../packages/core/src/occurrence-changes.js";
import { matchesOccurrenceReceipt } from "../../packages/core/src/occurrence-receipt.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { synchronizedSql } from "./database-race.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
const account = id(30),
  destination = id(31),
  third = id(32),
  fourth = id(33),
  expense = id(40),
  income = id(41),
  transfer = id(42),
  flow = id(50),
  schedule = id(60),
  otherSchedule = id(61),
  change = id(70),
  transaction = id(80);
const maximum = Number.MAX_SAFE_INTEGER;
const seed = `INSERT INTO public.accounts(id,budget_id,name,type,balance) VALUES ('${account}','${budget}','Synthetic checking','checking',100),('${destination}','${budget}','Synthetic savings','savings',200),('${third}','${budget}','Synthetic third','checking',300),('${fourth}','${budget}','Synthetic fourth','savings',400);
INSERT INTO public.categories(id,budget_id,name,type) VALUES ('${expense}','${budget}','Synthetic expense','expense'),('${income}','${budget}','Synthetic income','income'),('${transfer}','${budget}','Synthetic transfer','transfer');
INSERT INTO public.flows(id,budget_id,account_id,category_id,name,description) VALUES ('${flow}','${budget}','${account}','${expense}','Synthetic flow','Synthetic flow description');
INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES ('${schedule}','${budget}','${flow}',123,'one-time','2011-12-30'),('${otherSchedule}','${budget}','${flow}',321,'one-time','2011-12-30');`;
const existing = `INSERT INTO public.occurrence_changes(id,budget_id,flow_id,schedule_id,position,patch) VALUES ('${change}','${budget}','${flow}','${schedule}',1,${json({ description: "Synthetic override", amount: 50, status: "pending" })});`;
const payment = `INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state) VALUES ('${transaction}','${budget}','${flow}','${schedule}','${schedule}',1,'2011-12-30',30,'manual','applied');`;
const set = (value: unknown) => ({ operation: "set", value });
const inherit = { operation: "inherit" };
const update = {
  command: "occurrence.update",
  requestId: id(800),
  budgetId: budget,
  flowId: flow,
  scheduleId: schedule,
  position: 1,
  expectedFlowVersion: 1,
  expectedVersion: null,
  patch: { name: set(" Synthetic override ") },
};
const reset = {
  command: "occurrence.reset",
  requestId: id(801),
  budgetId: budget,
  flowId: flow,
  scheduleId: schedule,
  position: 1,
  expectedFlowVersion: 1,
  expectedVersion: 1,
};
const save = (request: unknown) =>
  `SELECT set_config('synthetic.result',public.fn_occurrence_mutate(${json(request)})::text,true);`;
const reject = (request: unknown, condition: string, message: string) =>
  `DO $assert$ BEGIN BEGIN PERFORM public.fn_occurrence_mutate(${json(request)}); EXCEPTION WHEN ${condition} THEN IF SQLERRM='${message}' THEN RETURN; END IF; RAISE; END; RAISE EXCEPTION 'Expected exact occurrence rejection'; END $assert$;`;
const lastJson = (output: string): unknown =>
  JSON.parse(output.split("\n").at(-2) ?? "");
const balances = `(SELECT jsonb_agg(balance ORDER BY id) FROM public.accounts WHERE budget_id='${budget}')`;
const state = `jsonb_build_object('balances',${balances},'changes',(SELECT count(*) FROM public.occurrence_changes),'flowVersion',(SELECT version FROM public.flows WHERE id='${flow}'),'receipts',(SELECT count(*) FROM public.mutation_receipts),'events',(SELECT count(*) FROM public.scope_changes),'delivery',(SELECT count(*) FROM public.change_delivery),'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'))`;
describe("authorized occurrence overrides and coherent manual reposting", () => {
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
    actor = 1,
    setup = seed,
  ) =>
    lastJson(
      await database.sql(
        `BEGIN; ${fixture} ${setup} ${claims(actor)} ${body} RESET ROLE; SELECT to_jsonb(${query}); ROLLBACK;`,
      ),
    );
  it.each([
    "create",
    "update",
    "inherit",
    "clear",
    "reset",
    "create-replay",
    "update-replay",
    "reset-replay",
  ] as const)(
    "correlates the actual %s receipt with the original pinned change",
    async (kind) => {
      const creating = kind === "create" || kind === "create-replay";
      const resetting = kind === "reset" || kind === "reset-replay";
      const request = resetting
        ? reset
        : kind === "inherit"
          ? {
              ...update,
              expectedVersion: 1,
              patch: {
                amount: inherit,
                description: set(null),
                paidDate: set(null),
                sortOrder: set("0"),
              },
            }
          : kind === "clear"
            ? {
                ...update,
                expectedVersion: 1,
                patch: {
                  amount: inherit,
                  description: inherit,
                  status: inherit,
                },
              }
            : { ...update, expectedVersion: creating ? null : 1 };
      const setup =
        seed +
        (creating ? "" : existing) +
        (resetting
          ? `UPDATE public.occurrence_changes SET patch=patch || ${json({ accountId: third, categoryId: income })}; ${payment}`
          : "") +
        `SELECT set_config('synthetic.baseline',COALESCE(eb_private.fn_occurrence_change_json('${budget}','${change}'),'null'::jsonb)::text,true);`;
      const response = z
        .strictObject({
          baseline: occurrenceChangeEntitySchema.nullable(),
          result: occurrenceMutationResultSchema,
        })
        .parse(
          await run(
            save(request) + (kind.endsWith("-replay") ? save(request) : ""),
            "jsonb_build_object('baseline',current_setting('synthetic.baseline')::jsonb,'result',current_setting('synthetic.result')::jsonb)",
            1,
            setup,
          ),
        );
      expect(
        matchesOccurrenceReceipt(request, response.result, response.baseline),
      ).toBe(true);
      expect(response.result.scopeRevision).toBe(1);
      expect(
        response.result.entities.find((entry) => entry.kind === "flow")!.entity
          .version,
      ).toBe(2);
      if (resetting) {
        expect(response.result.deleted).toEqual([
          { kind: "occurrence-change", id: change, version: 2 },
        ]);
        expect(
          response.result.entities
            .filter((entry) => entry.kind === "account")
            .map(({ entity }) => [entity.id, entity.balance]),
        ).toEqual([
          [account, 70],
          [third, 270],
        ]);
      }
    },
  );
  it.each([1, 2, 4])(
    "allows writer %s to create complete overrides without a financial effect",
    async (actor) => {
      const result = occurrenceMutationResultSchema.parse(
        await run(save(update), undefined, actor),
      );
      expect(result).toMatchObject({
        requestId: update.requestId,
        scopeRevision: 1,
        deleted: [],
      });
      expect(result.entities.map((e) => e.kind)).toEqual([
        "flow",
        "occurrence-change",
      ]);
      const entity = result.entities.find(
        (e) => e.kind === "occurrence-change",
      )!.entity;
      expect(entity).toMatchObject({
        budgetId: budget,
        flowId: flow,
        scheduleId: schedule,
        position: 1,
        name: "Synthetic override",
        version: 1,
      });
      expect(entity.id).toMatch(/-7[0-9a-f]{3}-[89ab]/);
      expect(entity.createdAt).toBe(entity.updatedAt);
      expect(entity).not.toHaveProperty("description");
    },
  );
  it("distinguishes explicit null clearing, inheritance and unchanged omitted overrides", async () => {
    const result = occurrenceMutationResultSchema.parse(
      await run(
        save({
          ...update,
          expectedVersion: 1,
          patch: {
            description: set(null),
            amount: inherit,
            paidDate: set(null),
            payOnDate: set("2011-12-30"),
          },
        }),
        undefined,
        1,
        seed + existing,
      ),
    );
    const entity = result.entities.find(
      (e) => e.kind === "occurrence-change",
    )!.entity;
    expect(entity).toMatchObject({
      id: change,
      description: null,
      paidDate: null,
      payOnDate: "2011-12-30",
      status: "pending",
      version: 2,
    });
    expect(entity).not.toHaveProperty("amount");
    const cleared = occurrenceMutationResultSchema.parse(
      await run(
        save({
          ...update,
          expectedVersion: 1,
          patch: { description: inherit, amount: inherit, status: inherit },
        }),
        undefined,
        1,
        seed + existing,
      ),
    );
    expect(
      cleared.entities.find((e) => e.kind === "occurrence-change")!.entity,
    ).not.toHaveProperty("description");
  });
  it("sets every supported field with canonical dates, money and exact ranks", async () => {
    const patch = {
      name: set("Synthetic all fields"),
      description: set(""),
      accountId: set(third),
      categoryId: set(transfer),
      transferToAccountId: set(fourth),
      amount: set(maximum),
      sortOrder: set("0." + "0".repeat(59) + "1"),
      status: set("pending"),
      payOnDate: set("2011-12-30"),
      paidDate: set("2024-02-29"),
    };
    const result = occurrenceMutationResultSchema.parse(
      await run(
        save({ ...update, patch }),
        undefined,
        1,
        seed +
          "SET LOCAL TIME ZONE 'Pacific/Apia'; SET LOCAL datestyle='SQL, DMY';",
      ),
    );
    expect(
      result.entities.find((e) => e.kind === "occurrence-change")!.entity,
    ).toMatchObject({
      name: "Synthetic all fields",
      description: "",
      accountId: third,
      categoryId: transfer,
      transferToAccountId: fourth,
      amount: maximum,
      sortOrder: "0." + "0".repeat(59) + "1",
      status: "pending",
      payOnDate: "2011-12-30",
      paidDate: "2024-02-29",
    });
    expect(result.entities.filter((e) => e.kind === "account")).toEqual([]);
  });
  it("reposts existing manual payments when moving the effective account without changing transactions", async () => {
    const result = occurrenceMutationResultSchema.parse(
      await run(
        save({ ...update, patch: { accountId: set(destination) } }),
        undefined,
        2,
        seed + payment,
      ),
    );
    expect(
      result.entities
        .filter((e) => e.kind === "account")
        .map((e) => ({
          id: e.entity.id,
          balance: e.entity.balance,
          lastModifiedBy: e.entity.lastModifiedBy,
        })),
    ).toEqual([
      { id: account, balance: 130, lastModifiedBy: id(2) },
      { id: destination, balance: 170, lastModifiedBy: id(2) },
    ]);
    expect(
      await run(
        save({ ...update, patch: { accountId: set(destination) } }),
        `jsonb_build_object('id',(SELECT id FROM public.transactions),'amount',(SELECT amount FROM public.transactions),'version',(SELECT version FROM public.transactions))`,
        1,
        seed + payment,
      ),
    ).toEqual({ id: transaction, amount: 30, version: 1 });
  });
  it("reposts a direction change and reset from the actual stored transaction magnitudes", async () => {
    expect(
      await run(
        `${save({ ...update, patch: { categoryId: set(income) } })} ${save({ ...reset, expectedFlowVersion: 2 })}`,
        balances,
        1,
        seed + payment,
      ),
    ).toEqual([100, 200, 300, 400]);
    const result = occurrenceMutationResultSchema.parse(
      await run(
        save({
          ...update,
          patch: { categoryId: set(income), amount: set(999) },
        }),
        undefined,
        1,
        seed + payment,
      ),
    );
    expect(
      result.entities.find((e) => e.kind === "account")?.entity,
    ).toMatchObject({ id: account, balance: 160 });
  });
  it("keeps a same-direction category change and planned amount edits financially neutral", async () => {
    const setup =
      seed +
      payment +
      `INSERT INTO public.categories(id,budget_id,name,type) VALUES ('${id(43)}','${budget}','Synthetic other expense','expense');`;
    const result = occurrenceMutationResultSchema.parse(
      await run(
        save({
          ...update,
          patch: {
            categoryId: set(id(43)),
            amount: set(5),
            name: set("Synthetic neutral"),
          },
        }),
        undefined,
        1,
        setup,
      ),
    );
    expect(result.entities.filter((e) => e.kind === "account")).toEqual([]);
  });
  it("combines reversal and reposting for transfer swaps beyond the safe delta bound", async () => {
    const setup =
      seed +
      `UPDATE public.accounts SET balance=0; UPDATE public.flows SET category_id='${transfer}',transfer_to_account_id='${destination}' WHERE id='${flow}';`;
    const post = {
      command: "transaction.create",
      requestId: id(810),
      budgetId: budget,
      flowId: flow,
      scheduleId: schedule,
      position: 1,
      expectedFlowVersion: 1,
      input: { date: "2011-12-30", amount: maximum },
    };
    const swap = {
      ...update,
      expectedFlowVersion: 2,
      patch: { accountId: set(destination), transferToAccountId: set(account) },
    };
    expect(
      await run(
        `SELECT public.fn_transaction_mutate(${json(post)}); ${save(swap)}`,
        balances,
        1,
        setup,
      ),
    ).toEqual([maximum, -maximum, 0, 0]);
    expect(
      await run(
        `SELECT set_config('synthetic.payment',public.fn_transaction_mutate(${json(post)})::text,true); ${save(swap)} ${save({ ...reset, expectedFlowVersion: 3 })}
   SELECT public.fn_transaction_mutate(${json({ command: "transaction.delete", requestId: id(811), budgetId: budget, flowId: flow, scheduleId: schedule, position: 1, expectedFlowVersion: 4, expectedVersion: 1 })} || jsonb_build_object('transactionId',(SELECT value->'entity'->>'id' FROM jsonb_array_elements(current_setting('synthetic.payment')::jsonb->'entities') WHERE value->>'kind'='transaction')));`,
        balances,
        1,
        setup,
      ),
    ).toEqual([0, 0, 0, 0]);
  });
  it("reposts transfers between four distinct accounts and returns every affected account", async () => {
    const setup =
      seed +
      payment +
      `UPDATE public.flows SET category_id='${transfer}',transfer_to_account_id='${destination}' WHERE id='${flow}';`;
    const result = occurrenceMutationResultSchema.parse(
      await run(
        save({
          ...update,
          patch: { accountId: set(third), transferToAccountId: set(fourth) },
        }),
        undefined,
        1,
        setup,
      ),
    );
    expect(
      result.entities
        .filter((e) => e.kind === "account")
        .map((e) => e.entity.balance),
    ).toEqual([130, 170, 270, 430]);
    expect(result.entities).toHaveLength(6);
  });
  it("resets the stored override with a versioned tombstone and exactly one grouped revision", async () => {
    const result = occurrenceMutationResultSchema.parse(
      await run(save(reset), undefined, 1, seed + existing),
    );
    expect(result.deleted).toEqual([
      { kind: "occurrence-change", id: change, version: 2 },
    ]);
    expect(result.entities.map((e) => e.kind)).toEqual(["flow"]);
    expect(await run(save(reset), state, 1, seed + existing)).toEqual({
      balances: [100, 200, 300, 400],
      changes: 0,
      flowVersion: 2,
      receipts: 1,
      events: 2,
      delivery: 1,
      revision: 1,
    });
  });
  it("preserves equal-position overrides and transactions belonging to another schedule", async () => {
    const setup =
      seed +
      payment +
      `INSERT INTO public.occurrence_changes(budget_id,flow_id,schedule_id,position,patch) VALUES ('${budget}','${flow}','${otherSchedule}',1,${json({ accountId: destination })}); INSERT INTO public.transactions(budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state) VALUES ('${budget}','${flow}','${otherSchedule}','${otherSchedule}',1,'2011-12-30',100,'manual','applied');`;
    expect(
      await run(
        save({ ...update, patch: { accountId: set(third) } }),
        balances,
        1,
        setup,
      ),
    ).toEqual([130, 200, 270, 400]);
  });
  it.each([3, 5, 6])(
    "denies nonwriter %s without changing overrides or balances",
    async (actor) => {
      expect(
        await run(
          reject(
            update,
            "insufficient_privilege",
            actor === 3 ? "EB_MEMBERSHIP_REQUIRED" : "EB_DENIED",
          ),
          state,
          actor,
        ),
      ).toEqual({
        balances: [100, 200, 300, 400],
        changes: 0,
        flowVersion: 1,
        receipts: 0,
        events: 0,
        delivery: 0,
        revision: 0,
      });
    },
  );
  it("rejects absent, stale or forged identity and versions", async () => {
    for (const [request, condition, message] of [
      [{ ...update, budgetId: id(999) }, "insufficient_privilege", "EB_DENIED"],
      [{ ...update, flowId: id(999) }, "insufficient_privilege", "EB_DENIED"],
      [
        { ...update, scheduleId: id(999) },
        "foreign_key_violation",
        "EB_SCHEDULE_NOT_FOUND",
      ],
      [
        { ...update, position: 2 },
        "invalid_parameter_value",
        "EB_OCCURRENCE_NOT_FOUND",
      ],
      [
        { ...update, expectedFlowVersion: 2 },
        "raise_exception",
        "EB_VERSION_CONFLICT",
      ],
      [
        { ...update, expectedVersion: 1 },
        "raise_exception",
        "EB_VERSION_CONFLICT",
      ],
      [reset, "raise_exception", "EB_VERSION_CONFLICT"],
    ] as const)
      await run(reject(request, condition, message), "true");
    await run(
      reject(update, "raise_exception", "EB_VERSION_CONFLICT"),
      "true",
      1,
      seed + existing,
    );
    await run(
      reject(
        { ...update, expectedVersion: 2 },
        "raise_exception",
        "EB_VERSION_CONFLICT",
      ),
      "true",
      1,
      seed + existing,
    );
  });
  it("rejects malformed actions, derived state and unsafe values before storage", async () => {
    for (const patch of [
      {},
      { name: null },
      { name: { operation: "set" } },
      { description: { operation: "inherit", value: null } },
      { status: set("resolved") },
      { status: set("deleted") },
      { actualAmount: set(1) },
      { balanceDelta: set(-1) },
      { payOnDate: set("2023-02-29") },
      { paidDate: set("2024-02-29T00:00:00Z") },
      { name: set("") },
      { description: set("x".repeat(1001)) },
      { accountId: set(null) },
    ])
      await run(
        reject(
          { ...update, patch },
          "invalid_parameter_value",
          "EB_INVALID_INPUT",
        ),
        "true",
      );
    await run(
      reject(
        { ...update, patch: { sortOrder: set("0." + "0".repeat(60) + "1") } },
        "invalid_parameter_value",
        "EB_SORT_PRECISION",
      ),
      "true",
    );
    for (const [amount, message, condition] of [
      [0.5, "EB_FRACTIONAL_MINOR_UNITS", "invalid_parameter_value"],
      [-1, "EB_INVALID_MONEY", "invalid_parameter_value"],
      [maximum + 1, "EB_AMOUNT_OVERFLOW", "numeric_value_out_of_range"],
    ] as const)
      await run(
        reject(
          { ...update, patch: { amount: set(amount) } },
          condition,
          message,
        ),
        "true",
      );
    for (const request of [
      { ...update, actorId: id(2) },
      { ...update, expectedVersion: 0 },
      { ...update, expectedVersion: undefined },
      { ...reset, expectedVersion: null },
      { ...reset, patch: {} },
      { ...update, position: 1.5 },
    ])
      await run(
        reject(request, "invalid_parameter_value", "EB_INVALID_INPUT"),
        "true",
      );
  });
  it("rejects missing accounts/categories and incoherent effective transfers with full rollback", async () => {
    for (const [patch, condition, message] of [
      [
        { accountId: set(id(999)) },
        "foreign_key_violation",
        "EB_ACCOUNT_NOT_FOUND",
      ],
      [
        { categoryId: set(id(999)) },
        "foreign_key_violation",
        "EB_CATEGORY_NOT_FOUND",
      ],
      [
        { transferToAccountId: set(id(999)) },
        "foreign_key_violation",
        "EB_ACCOUNT_NOT_FOUND",
      ],
      [
        { categoryId: set(transfer) },
        "check_violation",
        "EB_TRANSFER_CATEGORY",
      ],
      [
        { categoryId: set(transfer), transferToAccountId: set(account) },
        "check_violation",
        "EB_TRANSFER_ACCOUNT",
      ],
    ] as const)
      expect(
        await run(
          reject({ ...update, patch }, condition, message),
          state,
          1,
          seed + payment,
        ),
      ).toEqual({
        balances: [100, 200, 300, 400],
        changes: 0,
        flowVersion: 1,
        receipts: 0,
        events: 0,
        delivery: 0,
        revision: 0,
      });
  });
  it.each(["receipt", "bank-reconciled", "deferred", "inert", "detached"])(
    "refuses financial reassignment of %s rows while allowing safe metadata",
    async (kind) => {
      const setup =
        seed +
        payment +
        `UPDATE public.transactions SET ${kind === "receipt" || kind === "bank-reconciled" ? `source='${kind}'` : kind === "detached" ? "live_schedule_id=NULL" : `balance_state='${kind}'`} WHERE id='${transaction}';`;
      await run(
        reject(
          { ...update, patch: { accountId: set(destination) } },
          "foreign_key_violation",
          "EB_DEPENDENCY_CONFLICT",
        ),
        "true",
        1,
        setup,
      );
      expect(
        occurrenceMutationResultSchema
          .parse(await run(save(update), undefined, 1, setup))
          .entities.filter((e) => e.kind === "account"),
      ).toEqual([]);
    },
  );
  it("protects attached receipts without transactions and reverse posting links", async () => {
    for (const setup of [
      seed +
        `INSERT INTO public.receipts(budget_id,currency,schedule_id,live_schedule_id,position) VALUES ('${budget}','JPY','${schedule}','${schedule}',1);`,
      seed +
        payment +
        `INSERT INTO public.receipts(id,budget_id,currency) VALUES ('${id(90)}','${budget}','JPY'); INSERT INTO public.receipt_postings(budget_id,receipt_id,transaction_id,amount,state) VALUES ('${budget}','${id(90)}','${transaction}',30,'applied');`,
    ])
      await run(
        reject(
          { ...update, patch: { categoryId: set(income) } },
          "foreign_key_violation",
          "EB_DEPENDENCY_CONFLICT",
        ),
        "true",
        1,
        setup,
      );
  });
  it("replays normalized updates and resets without repeating account effects or versions", async () => {
    expect(
      await run(
        `${save({ ...update, patch: { name: set(" Synthetic replay "), accountId: set(destination), amount: set(1) } })} SELECT set_config('synthetic.first',current_setting('synthetic.result'),true); SELECT set_config('synthetic.result',public.fn_occurrence_mutate(${json({ ...update, patch: { amount: set(1), accountId: set(destination), name: set("Synthetic replay") } }).replace('"value":1', '"value":1.0')})::text,true);`,
        `jsonb_build_object('same',current_setting('synthetic.first')::jsonb=current_setting('synthetic.result')::jsonb,'balances',${balances},'receipts',(SELECT count(*) FROM public.mutation_receipts))`,
        1,
        seed + payment,
      ),
    ).toEqual({ same: true, balances: [130, 170, 300, 400], receipts: 1 });
    expect(
      await run(`${save(reset)} ${save(reset)}`, state, 1, seed + existing),
    ).toEqual({
      balances: [100, 200, 300, 400],
      changes: 0,
      flowVersion: 2,
      receipts: 1,
      events: 2,
      delivery: 1,
      revision: 1,
    });
    await run(
      `${save(update)} ${reject({ ...update, patch: { name: set("Different") } }, "invalid_parameter_value", "EB_DUPLICATE_REQUEST_MISMATCH")}`,
      "true",
    );
  });
  it("checks current access on replay and shares the request namespace", async () => {
    await run(
      `${save(update)} RESET ROLE; UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(2)}'; ${claims(2)} ${reject(update, "insufficient_privilege", "EB_DENIED")}`,
      "true",
      2,
    );
    await run(
      `SELECT public.fn_account_mutate(${json({ command: "account.create", requestId: update.requestId, budgetId: budget, input: { name: "Synthetic namespace", balance: 0 } })}); ${reject(update, "invalid_parameter_value", "EB_DUPLICATE_REQUEST_MISMATCH")}`,
      "true",
    );
  });
  it("denies anonymous, service, direct table and recovery-incomplete local writes", async () => {
    for (const role of ["anon", "service_role"])
      await database.sql(
        `BEGIN; ${fixture} ${seed} SET LOCAL ROLE ${role}; DO $assert$ BEGIN BEGIN PERFORM public.fn_occurrence_mutate(${json(update)}); EXCEPTION WHEN insufficient_privilege THEN RETURN; END; RAISE EXCEPTION 'Unexpected occurrence grant'; END $assert$; ROLLBACK;`,
      );
    await run(
      `DO $assert$ BEGIN BEGIN INSERT INTO public.occurrence_changes(budget_id,flow_id,schedule_id,position,patch) VALUES ('${budget}','${flow}','${schedule}',1,'{}'); EXCEPTION WHEN insufficient_privilege THEN RETURN; END; RAISE EXCEPTION 'Unexpected direct write'; END $assert$;`,
      "true",
    );
    expect(
      await database.sql(
        `SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace CROSS JOIN unnest(ARRAY['anon','authenticated','service_role']) r WHERE n.nspname='eb_private' AND p.proname IN ('fn_apply_account_deltas','fn_occurrence_command_input','fn_occurrence_change_json') AND has_function_privilege(r,p.oid,'EXECUTE')`,
      ),
    ).toBe("0");
    const local = await DisposableDatabase.create();
    try {
      const { manifest, sources } = readMigrations(process.cwd());
      await local.sql(migrationTransaction(manifest, "local", sources));
      await local.sql(
        `SET ROLE eb_local_app; SELECT public.fn_initialize_local_identity(); ${reject(update, "object_not_in_prerequisite_state", "EB_RECOVERY_REQUIRED")}`,
      );
    } finally {
      await local.dispose();
    }
  });
  it("rejects existing foreign budget, flow, schedule, account and category identities", async () => {
    const foreign =
      seed +
      payment +
      `INSERT INTO public.budgets(id,name,currency) VALUES ('${id(21)}','Synthetic foreign','BHD');
      INSERT INTO public.accounts(id,budget_id,name,type) VALUES ('${id(130)}','${id(21)}','Synthetic foreign account','checking');
      INSERT INTO public.categories(id,budget_id,name,type) VALUES ('${id(140)}','${id(21)}','Synthetic foreign category','expense');
      INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES ('${id(150)}','${id(21)}','${id(130)}','${id(140)}','Synthetic foreign flow');
      INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES ('${id(160)}','${id(21)}','${id(150)}',30,'one-time','2011-12-30');`;
    for (const [request, condition, message] of [
      [
        { ...update, budgetId: id(21), flowId: id(150), scheduleId: id(160) },
        "insufficient_privilege",
        "EB_DENIED",
      ],
      [{ ...update, flowId: id(150) }, "insufficient_privilege", "EB_DENIED"],
      [
        { ...update, scheduleId: id(160) },
        "foreign_key_violation",
        "EB_SCHEDULE_NOT_FOUND",
      ],
      [
        { ...update, patch: { accountId: set(id(130)) } },
        "foreign_key_violation",
        "EB_ACCOUNT_NOT_FOUND",
      ],
      [
        { ...update, patch: { transferToAccountId: set(id(130)) } },
        "foreign_key_violation",
        "EB_ACCOUNT_NOT_FOUND",
      ],
      [
        { ...update, patch: { categoryId: set(id(140)) } },
        "foreign_key_violation",
        "EB_CATEGORY_NOT_FOUND",
      ],
    ] as const)
      expect(
        await run(reject(request, condition, message), balances, 1, foreign),
      ).toEqual([100, 200, 300, 400]);
  });
  it("refuses edits and resets on closed history and schedule positions", async () => {
    const timing = {
      kind: "one-time",
      oneTimeDate: "2011-12-30",
      endDate: null,
      startingPosition: 1,
    };
    const archived = `INSERT INTO public.history(id,budget_id,flow_id,schedule_id,live_schedule_id,position,status,due_date,pay_on_date,name,amount,account_snapshot,category_snapshot,schedule_snapshot) VALUES ('${id(81)}','${budget}','${flow}','${schedule}','${schedule}',1,'resolved','2011-12-30','2011-12-30','Synthetic history',-123,${json({ id: account, name: "Synthetic account", type: "checking", iconName: null })},${json({ id: expense, name: "Synthetic expense", type: "expense", iconName: null, parent: null, paletteIndex: null })},${json({ id: schedule, flowId: flow, amount: 123, timing })});`;
    for (const closed of [
      archived,
      archived +
        `INSERT INTO public.schedule_positions(budget_id,schedule_id,position,state,history_id) VALUES ('${budget}','${schedule}',1,'resolved','${id(81)}');`,
    ])
      for (const request of [{ ...update, expectedVersion: 1 }, reset])
        expect(
          await run(
            reject(request, "foreign_key_violation", "EB_OCCURRENCE_CLOSED"),
            balances,
            1,
            seed + existing + payment + closed,
          ),
        ).toEqual([100, 200, 300, 400]);
  });
  it("protects durable import references and rolls back reset reassignment", async () => {
    const linked =
      seed +
      existing +
      payment +
      `UPDATE public.occurrence_changes SET patch=patch || ${json({ accountId: destination })} WHERE id='${change}'; INSERT INTO public.source_identities(id,budget_id,account_id,source,source_key,source_account_key) VALUES ('${id(91)}','${budget}','${destination}','synthetic','synthetic-transaction','synthetic-account'); UPDATE public.transactions SET source_identity='${id(91)}' WHERE id='${transaction}'; UPDATE public.source_identities SET transaction_id='${transaction}' WHERE id='${id(91)}';`;
    await run(
      reject(reset, "foreign_key_violation", "EB_DEPENDENCY_CONFLICT"),
      "true",
      1,
      linked,
    );
    expect(
      await run(
        reject(
          { ...update, expectedVersion: 1, patch: { accountId: inherit } },
          "foreign_key_violation",
          "EB_DEPENDENCY_CONFLICT",
        ),
        `jsonb_build_object('patch',(SELECT patch FROM public.occurrence_changes),'flowVersion',(SELECT version FROM public.flows),'balances',${balances},'receipts',(SELECT count(*) FROM public.mutation_receipts))`,
        1,
        linked,
      ),
    ).toEqual({
      patch: {
        description: "Synthetic override",
        amount: 50,
        status: "pending",
        accountId: destination,
      },
      flowVersion: 1,
      balances: [100, 200, 300, 400],
      receipts: 0,
    });
  });
  it("validates internal delta shape, exactness and account ownership before applying anything", async () => {
    for (const [deltas, message, condition] of [
      [null, "EB_INVALID_INPUT", "invalid_parameter_value"],
      [
        [{ accountId: account, delta: "1" }],
        "EB_INVALID_INPUT",
        "invalid_parameter_value",
      ],
      [
        [{ accountId: account, delta: 1, extra: true }],
        "EB_INVALID_INPUT",
        "invalid_parameter_value",
      ],
      [
        [{ accountId: account, delta: 0.5 }],
        "EB_FRACTIONAL_MINOR_UNITS",
        "invalid_parameter_value",
      ],
      [
        [
          { accountId: account, delta: 1 },
          { accountId: id(999), delta: 0 },
        ],
        "EB_ACCOUNT_NOT_FOUND",
        "foreign_key_violation",
      ],
    ] as const)
      expect(
        await run(
          `RESET ROLE; DO $assert$ BEGIN BEGIN PERFORM eb_private.fn_apply_account_deltas('${budget}',${json(deltas)},'${id(1)}',clock_timestamp()); EXCEPTION WHEN ${condition} THEN IF SQLERRM='${message}' THEN RETURN; END IF; RAISE; END; RAISE EXCEPTION 'Invalid deltas accepted'; END $assert$;`,
          balances,
        ),
      ).toEqual([100, 200, 300, 400]);
  });
  it.each(["account", "checking", "savings", "total"])(
    "rolls back a reassignment that overflows the final %s bound",
    async (kind) => {
      let setup = seed + payment + `UPDATE public.accounts SET balance=0;`;
      let patch: unknown = { accountId: set(destination) };
      if (kind === "account")
        setup += `UPDATE public.accounts SET balance=-${maximum} WHERE id='${destination}'; UPDATE public.accounts SET balance=30 WHERE id='${account}';`;
      else if (kind === "checking") {
        setup += `UPDATE public.accounts SET balance=${maximum} WHERE id='${third}';`;
      } else if (kind === "savings") {
        setup += `UPDATE public.accounts SET balance=-${maximum} WHERE id='${fourth}';`;
      } else {
        setup += `UPDATE public.accounts SET balance=${maximum} WHERE id='${third}';`;
        patch = { categoryId: set(income) };
      }
      expect(
        await run(
          reject(
            { ...update, patch },
            "numeric_value_out_of_range",
            "EB_AMOUNT_OVERFLOW",
          ),
          `jsonb_build_object('changes',(SELECT count(*) FROM public.occurrence_changes),'receipts',(SELECT count(*) FROM public.mutation_receipts),'amount',(SELECT amount FROM public.transactions))`,
          1,
          setup,
        ),
      ).toEqual({ changes: 0, receipts: 0, amount: 30 });
    },
  );
  it.each(["flow", "change", "account", "revision"])(
    "rolls back all effects when %s version capacity is exhausted",
    async (kind) => {
      const setup =
        seed +
        existing +
        payment +
        (kind === "revision"
          ? `UPDATE public.scope_revisions SET revision=${maximum} WHERE kind='budget' AND id='${budget}';`
          : `UPDATE public.${kind === "flow" ? "flows" : kind === "change" ? "occurrence_changes" : "accounts"} SET version=${maximum} WHERE id='${kind === "flow" ? flow : kind === "change" ? change : account}';`);
      const request = {
        ...update,
        expectedVersion: kind === "change" ? maximum : 1,
        expectedFlowVersion: kind === "flow" ? maximum : 1,
        patch: { accountId: set(destination) },
      };
      expect(
        await run(
          reject(
            request,
            "numeric_value_out_of_range",
            kind === "revision"
              ? "EB_REVISION_OVERFLOW"
              : "EB_VERSION_OVERFLOW",
          ),
          balances,
          1,
          setup,
        ),
      ).toEqual([100, 200, 300, 400]);
    },
  );
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
    it(`orders ${isolation} reassignment against writer revocation`, async () => {
      const isolated = await DisposableDatabase.create();
      try {
        await initialize(isolated);
        await isolated.sql(fixture + seed + payment);
        const request = { ...update, patch: { accountId: set(destination) } };
        const outcomes = await synchronizedSql(isolated, isolation, [
          {
            prepare: `CREATE FUNCTION pg_temp.reassign() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM public.fn_occurrence_mutate(${json(request)}); RETURN 'committed'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN insufficient_privilege THEN IF SQLERRM='EB_DENIED' THEN RETURN 'denied'; END IF; RAISE; WHEN deadlock_detected THEN RETURN 'deadlock'; END $test$; GRANT EXECUTE ON FUNCTION pg_temp.reassign() TO authenticated;`,
            run: `${claims(2)} SELECT pg_temp.reassign()`,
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
          outcomes[0] === "committed"
            ? [130, 170, 300, 400]
            : [100, 200, 300, 400],
        );
      } finally {
        await isolated.dispose();
      }
    });
    it(`serializes ${isolation} posting against an account override`, async () => {
      const isolated = await DisposableDatabase.create();
      try {
        await initialize(isolated);
        await isolated.sql(fixture + seed);
        const requests = [
          {
            fn: "fn_occurrence_mutate",
            value: { ...update, patch: { accountId: set(destination) } },
          },
          {
            fn: "fn_transaction_mutate",
            value: {
              command: "transaction.create",
              requestId: id(830),
              budgetId: budget,
              flowId: flow,
              scheduleId: schedule,
              position: 1,
              expectedFlowVersion: 1,
              input: { date: "2011-12-30", amount: 30 },
            },
          },
        ];
        const outcomes = await synchronizedSql(
          isolated,
          isolation,
          requests.map(({ fn, value }) => ({
            prepare: `CREATE FUNCTION pg_temp.mutate() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM public.${fn}(${json(value)}); RETURN 'committed'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN raise_exception THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'version-conflict'; END IF; RAISE; WHEN deadlock_detected THEN RETURN 'deadlock'; END $test$; GRANT EXECUTE ON FUNCTION pg_temp.mutate() TO authenticated;`,
            run: `${claims()} SELECT pg_temp.mutate()`,
          })),
        );
        expect(outcomes.filter((v) => v === "committed")).toHaveLength(1);
        expect(outcomes).toContain(
          isolation === "READ COMMITTED"
            ? "version-conflict"
            : "stale-snapshot",
        );
        const loser = requests[outcomes[0] === "committed" ? 1 : 0]!;
        await isolated.sql(
          `BEGIN; ${claims()} SELECT public.${loser.fn}(${json({ ...loser.value, expectedFlowVersion: 2 })}); COMMIT;`,
        );
        expect(JSON.parse(await isolated.sql(`SELECT ${balances}`))).toEqual([
          100, 170, 300, 400,
        ]);
        expect(
          await isolated.sql(
            `SELECT (SELECT count(*) FROM public.transactions)::text || ':' || (SELECT count(*) FROM public.mutation_receipts)::text || ':' || (SELECT version FROM public.flows WHERE id='${flow}')::text`,
          ),
        ).toBe("1:2:3");
      } finally {
        await isolated.dispose();
      }
    });
    it(`serializes ${isolation} duplicate overrides and competing reassignments`, async () => {
      const isolated = await DisposableDatabase.create();
      try {
        await initialize(isolated);
        await isolated.sql(fixture + seed + payment);
        const race = (requests: unknown[]) =>
          synchronizedSql(
            isolated,
            isolation,
            requests.map((request) => ({
              prepare: `CREATE FUNCTION pg_temp.change_occurrence() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM public.fn_occurrence_mutate(${json(request)}); RETURN 'committed'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN raise_exception THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'version-conflict'; END IF; RAISE; WHEN deadlock_detected THEN RETURN 'deadlock'; END $test$; GRANT EXECUTE ON FUNCTION pg_temp.change_occurrence() TO authenticated;`,
              run: `${claims()} SELECT pg_temp.change_occurrence()`,
            })),
          );
        const first = { ...update, patch: { accountId: set(destination) } };
        const retries = await race([first, first]);
        expect(retries.filter((v) => v === "committed")).toHaveLength(
          isolation === "READ COMMITTED" ? 2 : 1,
        );
        expect(
          retries.every((v) => v === "committed" || v === "stale-snapshot"),
        ).toBe(true);
        const outcomes = await race([
          {
            ...update,
            requestId: id(820),
            expectedFlowVersion: 2,
            expectedVersion: 1,
            patch: { accountId: set(third) },
          },
          {
            ...update,
            requestId: id(821),
            expectedFlowVersion: 2,
            expectedVersion: 1,
            patch: { accountId: set(fourth) },
          },
        ]);
        expect(outcomes.filter((v) => v === "committed")).toHaveLength(1);
        expect(outcomes).toContain(
          isolation === "READ COMMITTED"
            ? "version-conflict"
            : "stale-snapshot",
        );
        expect(JSON.parse(await isolated.sql(`SELECT ${balances}`))).toEqual(
          outcomes[0] === "committed"
            ? [130, 200, 270, 400]
            : [130, 200, 300, 370],
        );
        expect(
          await isolated.sql("SELECT count(*) FROM public.mutation_receipts"),
        ).toBe("2");
      } finally {
        await isolated.dispose();
      }
    });
  }
});

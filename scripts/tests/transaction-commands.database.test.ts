import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  transactionMutationIntent,
  matchesTransactionIntent,
} from "../../packages/core/src/transaction-intent.js";
import { matchesTransactionReceipt } from "../../packages/core/src/transaction-receipt.js";
import { transactionMutationResultSchema } from "../../packages/core/src/transactions.js";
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
  transaction = id(70);
const maximum = Number.MAX_SAFE_INTEGER;
const timing = {
  kind: "one-time",
  oneTimeDate: "2011-12-30",
  endDate: null,
  startingPosition: 1,
};
const seed = `INSERT INTO public.accounts(id,budget_id,name,type,balance) VALUES ('${account}','${budget}','Synthetic checking','checking',100),('${destination}','${budget}','Synthetic savings','savings',200);
INSERT INTO public.categories(id,budget_id,name,type) VALUES ('${expense}','${budget}','Synthetic expense','expense'),('${income}','${budget}','Synthetic income','income'),('${transfer}','${budget}','Synthetic transfer','transfer');
INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES ('${flow}','${budget}','${account}','${expense}','Synthetic flow');
INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES ('${schedule}','${budget}','${flow}',123,'one-time','2011-12-30'),('${otherSchedule}','${budget}','${flow}',321,'one-time','2011-12-30');`;
const transactionSeed = `INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,description,source,balance_state) VALUES ('${transaction}','${budget}','${flow}','${schedule}','${schedule}',1,'2011-12-30',30,'Synthetic original','manual','applied');`;
const history = (
  target = schedule,
) => `INSERT INTO public.history(id,budget_id,flow_id,schedule_id,live_schedule_id,position,status,due_date,pay_on_date,name,amount,account_snapshot,category_snapshot,schedule_snapshot) VALUES
('${id(80)}','${budget}','${flow}','${target}','${target}',1,'resolved','2011-12-30','2011-12-30','Synthetic history',-123,
${json({ id: account, name: "Synthetic account", type: "checking", iconName: null })},${json({ id: expense, name: "Synthetic expense", type: "expense", iconName: null, parent: null, paletteIndex: null })},${json({ id: target, flowId: flow, amount: 123, timing })});`;
const target = {
  budgetId: budget,
  flowId: flow,
  scheduleId: schedule,
  position: 1,
  expectedFlowVersion: 1,
};
const create = {
  ...target,
  command: "transaction.create",
  requestId: id(700),
  input: { date: "2011-12-30", amount: 23 },
};
const update = {
  ...target,
  command: "transaction.update",
  requestId: id(701),
  transactionId: transaction,
  expectedVersion: 1,
  patch: { amount: 70 },
};
const remove = {
  ...target,
  command: "transaction.delete",
  requestId: id(702),
  transactionId: transaction,
  expectedVersion: 1,
};
const save = (request: unknown) =>
  `SELECT set_config('synthetic.result',public.fn_transaction_mutate(${json(request)})::text,true);`;
const reject = (request: unknown, condition: string, message: string) =>
  `DO $assert$ BEGIN BEGIN PERFORM public.fn_transaction_mutate(${json(request)}); EXCEPTION WHEN ${condition} THEN IF SQLERRM='${message}' THEN RETURN; END IF; RAISE; END; RAISE EXCEPTION 'Expected exact transaction rejection'; END $assert$;`;
const lastJson = (output: string): unknown =>
  JSON.parse(output.split("\n").at(-2) ?? "");
const balances = `(SELECT jsonb_agg(balance ORDER BY id) FROM public.accounts WHERE budget_id='${budget}')`;
const state = `jsonb_build_object('balances',${balances},'transactions',(SELECT count(*) FROM public.transactions),'flowVersion',(SELECT version FROM public.flows WHERE id='${flow}'),'receipts',(SELECT count(*) FROM public.mutation_receipts),'changes',(SELECT count(*) FROM public.scope_changes),'delivery',(SELECT count(*) FROM public.change_delivery),'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'))`;

describe("authorized manual transactions and atomic balance effects", () => {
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
  it.each(
    ["expense", "income", "transfer"].flatMap((direction) =>
      [
        "create-zero",
        "create",
        "update-zero",
        "update-same",
        "update",
        "metadata",
        "delete",
      ].flatMap((operation) =>
        ["parent", "override"].map((context) => ({
          direction,
          operation,
          context,
        })),
      ),
    ),
  )(
    "correlates original $context context and replayed $direction/$operation receipts",
    async ({ direction, operation, context }) => {
      const command = operation.startsWith("create")
        ? {
            ...create,
            input: {
              ...create.input,
              amount: operation === "create-zero" ? 0 : 25,
            },
          }
        : operation === "delete"
          ? remove
          : {
              ...update,
              patch:
                operation === "metadata"
                  ? { description: "" }
                  : {
                      amount:
                        operation === "update-zero"
                          ? 0
                          : operation === "update-same"
                            ? 30
                            : 70,
                    },
            };
      const category =
        direction === "income"
          ? income
          : direction === "transfer"
            ? transfer
            : expense;
      const contextSetup =
        context === "parent"
          ? `UPDATE public.flows SET category_id='${category}',transfer_to_account_id=${direction === "transfer" ? `'${destination}'` : "NULL"} WHERE id='${flow}';`
          : `INSERT INTO public.occurrence_changes(id,budget_id,flow_id,schedule_id,position,patch) VALUES ('${id(85)}','${budget}','${flow}','${schedule}',1,${json({ accountId: destination, categoryId: category, transferToAccountId: direction === "transfer" ? account : null })});`;
      const setup =
        seed +
        (operation.startsWith("create") ? "" : transactionSeed) +
        contextSetup +
        `SELECT set_config('synthetic.baseline',jsonb_build_object('transaction',eb_private.fn_transaction_json('${budget}','${transaction}'),
          'posting',jsonb_build_object('accountId',value->'accountId','transferToAccountId',value->'transferToAccountId'))::text,true)
          FROM (SELECT eb_private.fn_open_occurrence_context('${budget}','${flow}','${schedule}',1) value) context;`;
      const execution = z
        .strictObject({
          baseline: z.unknown(),
          results: z.array(transactionMutationResultSchema).length(2),
        })
        .parse(
          await run(
            `${save(command)} SELECT set_config('synthetic.first',current_setting('synthetic.result'),true); ${save(command)}`,
            `jsonb_build_object('baseline',current_setting('synthetic.baseline')::jsonb,'results',jsonb_build_array(current_setting('synthetic.first')::jsonb,current_setting('synthetic.result')::jsonb))`,
            1,
            setup,
          ),
        );
      const intent = transactionMutationIntent(command, execution.baseline);
      expect(intent.baseline.posting.accountId).toBe(
        context === "parent" ? account : destination,
      );
      expect(execution.results[1]).toEqual(execution.results[0]);
      for (const result of execution.results) {
        expect(matchesTransactionReceipt(command, result)).toBe(true);
        expect(matchesTransactionIntent(intent, result)).toBe(true);
        for (const entry of result.entities.filter(
          (row) => row.kind === "account",
        ))
          expect(entry.balanceBefore).toBe(
            entry.entity.id === account ? 100 : 200,
          );
      }
    },
  );
  it("keeps original before/after values on replay after another writer moves the same account", async () => {
    const second = {
      ...create,
      requestId: id(705),
      expectedFlowVersion: 2,
      input: { date: "2011-12-30", amount: 11 },
    };
    const results = z
      .array(transactionMutationResultSchema)
      .length(3)
      .parse(
        await run(
          `${save(create)} SELECT set_config('synthetic.first',current_setting('synthetic.result'),true);
       RESET ROLE; ${claims(2)} ${save(second)} SELECT set_config('synthetic.second',current_setting('synthetic.result'),true);
       RESET ROLE; ${claims(1)} ${save(create)}`,
          `jsonb_build_array(current_setting('synthetic.first')::jsonb,current_setting('synthetic.second')::jsonb,current_setting('synthetic.result')::jsonb)`,
        ),
      );
    expect(results[2]).toEqual(results[0]);
    expect(
      results.map((result) =>
        result.entities
          .filter((entry) => entry.kind === "account")
          .map((entry) => [
            entry.balanceBefore,
            entry.entity.balance,
            entry.entity.lastModifiedBy,
          ]),
      ),
    ).toEqual([[[100, 77, id(1)]], [[77, 66, id(2)]], [[100, 77, id(1)]]]);
  });
  it("keeps balance receipt construction private to transactional command owners", async () => {
    const allowed = await database.sql(
      `SELECT jsonb_agg(jsonb_build_object('role',r,'allowed',has_function_privilege(r,'eb_private.fn_apply_account_deltas(uuid,jsonb,uuid,timestamptz)','EXECUTE'))) FROM unnest(ARRAY['anon','authenticated','service_role']) r;`,
    );
    const grants: unknown = JSON.parse(allowed);
    expect(grants).toEqual([
      { role: "anon", allowed: false },
      { role: "authenticated", allowed: false },
      { role: "service_role", allowed: false },
    ]);
  });
  it.each([1, 2, 4])(
    "allows current budget writer %s to post an authoritative complete result",
    async (actor) => {
      const result = transactionMutationResultSchema.parse(
        await run(save(create), undefined, actor),
      );
      expect(result).toMatchObject({
        requestId: create.requestId,
        scopeRevision: 1,
        deleted: [],
      });
      const saved = result.entities.find(
        (e) => e.kind === "transaction",
      )!.entity;
      expect(saved).toMatchObject({
        budgetId: budget,
        flowId: flow,
        scheduleId: schedule,
        position: 1,
        date: "2011-12-30",
        amount: 23,
        description: null,
        source: "manual",
        sourceIdentity: null,
        receiptId: null,
        historyId: null,
        balanceState: "applied",
        version: 1,
      });
      expect(saved.id).toMatch(/-7[0-9a-f]{3}-[89ab]/);
      expect(saved.createdAt).toBe(saved.updatedAt);
      expect(
        result.entities.find((e) => e.kind === "account")?.entity,
      ).toMatchObject({
        id: account,
        balance: 77,
        version: 2,
        lastModifiedBy: id(actor),
      });
      expect(
        result.entities.find((e) => e.kind === "flow")?.entity,
      ).toMatchObject({
        id: flow,
        version: 2,
        schedules: [{ version: 1 }, { version: 1 }],
      });
    },
  );
  it.each([3, 5, 6])(
    "denies nonwriter %s without any financial effects",
    async (actor) => {
      expect(
        await run(
          reject(
            create,
            "insufficient_privilege",
            actor === 3 ? "EB_MEMBERSHIP_REQUIRED" : "EB_DENIED",
          ),
          state,
          actor,
        ),
      ).toEqual({
        balances: [100, 200],
        transactions: 0,
        flowVersion: 1,
        receipts: 0,
        changes: 0,
        delivery: 0,
        revision: 0,
      });
    },
  );
  it("denies anonymous, service, direct-table and recovery-incomplete local writes", async () => {
    for (const role of ["anon", "service_role"])
      await database.sql(
        `BEGIN; ${fixture} ${seed} SET LOCAL ROLE ${role}; DO $assert$ BEGIN BEGIN PERFORM public.fn_transaction_mutate(${json(create)}); EXCEPTION WHEN insufficient_privilege THEN RETURN; END; RAISE EXCEPTION 'Unexpected command grant'; END $assert$; ROLLBACK;`,
      );
    await run(
      `DO $assert$ BEGIN BEGIN UPDATE public.transactions SET amount=0; EXCEPTION WHEN insufficient_privilege THEN RETURN; END; RAISE EXCEPTION 'Unexpected direct grant'; END $assert$;`,
      "true",
    );
    const local = await DisposableDatabase.create();
    try {
      const { manifest, sources } = readMigrations(process.cwd());
      await local.sql(migrationTransaction(manifest, "local", sources));
      await local.sql(
        `SET ROLE eb_local_app; SELECT public.fn_initialize_local_identity(); ${reject(create, "object_not_in_prerequisite_state", "EB_RECOVERY_REQUIRED")}`,
      );
    } finally {
      await local.dispose();
    }
  });
  it.each(["income", "transfer"])(
    "derives %s effects and checks both final account groups",
    async (direction) => {
      const setup =
        seed +
        `UPDATE public.flows SET category_id='${direction === "income" ? income : transfer}',transfer_to_account_id=${direction === "transfer" ? `'${destination}'` : "NULL"} WHERE id='${flow}';`;
      const result = transactionMutationResultSchema.parse(
        await run(save(create), undefined, 1, setup),
      );
      const accounts = result.entities
        .filter((e) => e.kind === "account")
        .map((e) => ({ id: e.entity.id, balance: e.entity.balance }));
      expect(accounts).toEqual(
        direction === "income"
          ? [{ id: account, balance: 123 }]
          : [
              { id: account, balance: 77 },
              { id: destination, balance: 223 },
            ],
      );
    },
  );
  it("uses stored occurrence overrides and explicit null clearing for financial direction", async () => {
    const setup =
      seed +
      `UPDATE public.flows SET category_id='${transfer}',transfer_to_account_id='${destination}' WHERE id='${flow}';
  INSERT INTO public.occurrence_changes(budget_id,flow_id,schedule_id,position,patch) VALUES ('${budget}','${flow}','${schedule}',1,${json({ accountId: destination, categoryId: income, transferToAccountId: null, amount: 900, status: "pending", description: null, payOnDate: "2012-01-01", paidDate: null })});`;
    const result = transactionMutationResultSchema.parse(
      await run(save(create), undefined, 1, setup),
    );
    expect(result.entities.filter((e) => e.kind === "account")).toMatchObject([
      { entity: { id: destination, balance: 223 } },
    ]);
  });
  it("rejects foreign override references and incoherent transfer context atomically", async () => {
    for (const [patch, condition, message] of [
      [{ accountId: id(999) }, "foreign_key_violation", "EB_ACCOUNT_NOT_FOUND"],
      [
        { categoryId: id(999) },
        "foreign_key_violation",
        "EB_CATEGORY_NOT_FOUND",
      ],
      [
        { transferToAccountId: id(999) },
        "foreign_key_violation",
        "EB_ACCOUNT_NOT_FOUND",
      ],
      [{ categoryId: transfer }, "check_violation", "EB_TRANSFER_CATEGORY"],
      [
        { categoryId: transfer, transferToAccountId: account },
        "check_violation",
        "EB_TRANSFER_ACCOUNT",
      ],
      [{ categoryId: null }, "invalid_parameter_value", "EB_INVALID_INPUT"],
      [{ status: "resolved" }, "invalid_parameter_value", "EB_INVALID_INPUT"],
      [{ amount: 0.5 }, "invalid_parameter_value", "EB_FRACTIONAL_MINOR_UNITS"],
    ] as const) {
      const setup =
        seed +
        `INSERT INTO public.occurrence_changes(budget_id,flow_id,schedule_id,position,patch) VALUES ('${budget}','${flow}','${schedule}',1,${json(patch)});`;
      expect(
        await run(reject(create, condition, message), balances, 1, setup),
      ).toEqual([100, 200]);
    }
  });
  it("rejects forged IDs and absent schedule positions before posting", async () => {
    for (const [request, condition, message] of [
      [{ ...create, budgetId: id(999) }, "insufficient_privilege", "EB_DENIED"],
      [{ ...create, flowId: id(999) }, "insufficient_privilege", "EB_DENIED"],
      [
        { ...create, scheduleId: id(999) },
        "foreign_key_violation",
        "EB_SCHEDULE_NOT_FOUND",
      ],
      [
        { ...create, position: 2 },
        "invalid_parameter_value",
        "EB_OCCURRENCE_NOT_FOUND",
      ],
      [
        { ...update, transactionId: id(999) },
        "foreign_key_violation",
        "EB_TRANSACTION_NOT_FOUND",
      ],
      [
        { ...update, scheduleId: otherSchedule },
        "foreign_key_violation",
        "EB_TRANSACTION_NOT_FOUND",
      ],
    ] as const)
      await run(
        reject(request, condition, message),
        "true",
        1,
        seed + transactionSeed,
      );
  });
  it("validates exact money, descriptions, dates and command-owned fields", async () => {
    for (const [input, message] of [
      [{ amount: 0.5 }, "EB_FRACTIONAL_MINOR_UNITS"],
      [{ amount: maximum + 1 }, "EB_AMOUNT_OVERFLOW"],
      [{ amount: -1 }, "EB_INVALID_MONEY"],
      [{ amount: "23" }, "EB_INVALID_MONEY"],
      [{ date: "2023-02-29" }, "EB_INVALID_INPUT"],
      [{ date: "2011-12-30T00:00:00Z" }, "EB_INVALID_INPUT"],
      [{ description: "x".repeat(1001) }, "EB_INVALID_INPUT"],
      [{ source: "receipt" }, "EB_INVALID_INPUT"],
      [{ balanceDelta: -23 }, "EB_INVALID_INPUT"],
    ] as const)
      await run(
        reject(
          { ...create, input: { ...create.input, ...input } },
          message === "EB_AMOUNT_OVERFLOW"
            ? "numeric_value_out_of_range"
            : "invalid_parameter_value",
          message,
        ),
        "true",
      );
    for (const request of [
      { ...create, actorId: id(2) },
      { ...create, position: 1.5 },
      { ...create, expectedFlowVersion: 0 },
      { ...update, patch: {} },
      { ...remove, expectedVersion: 0 },
      { ...remove, input: {} },
      { ...create, command: "transaction.forged" },
    ])
      await run(
        reject(request, "invalid_parameter_value", "EB_INVALID_INPUT"),
        "true",
      );
  });
  it("preserves skipped-zone dates and UTC instants through the complete mapper", async () => {
    const result = transactionMutationResultSchema.parse(
      await run(
        save(create),
        undefined,
        1,
        seed +
          "SET LOCAL TIME ZONE 'Pacific/Apia'; SET LOCAL datestyle='SQL, DMY';",
      ),
    );
    expect(
      result.entities.find((e) => e.kind === "transaction")?.entity,
    ).toMatchObject({ date: "2011-12-30" });
  });
  it("updates only the difference, retains identity and supports explicit nullable metadata", async () => {
    const result = transactionMutationResultSchema.parse(
      await run(
        save({
          ...update,
          patch: { amount: 70, date: "2024-02-29", description: null },
        }),
        undefined,
        2,
        seed + transactionSeed,
      ),
    );
    expect(
      result.entities.find((e) => e.kind === "transaction")?.entity,
    ).toMatchObject({
      id: transaction,
      amount: 70,
      date: "2024-02-29",
      description: null,
      version: 2,
    });
    expect(
      result.entities.find((e) => e.kind === "account")?.entity,
    ).toMatchObject({
      id: account,
      balance: 60,
      version: 2,
      lastModifiedBy: id(2),
    });
    const metadata = transactionMutationResultSchema.parse(
      await run(
        save({ ...update, patch: { description: "" } }),
        undefined,
        1,
        seed + transactionSeed,
      ),
    );
    expect(metadata.entities.filter((e) => e.kind === "account")).toEqual([]);
    expect(
      metadata.entities.find((e) => e.kind === "transaction")?.entity,
    ).toMatchObject({ description: "", amount: 30, version: 2 });
  });
  it("reverses exactly the deleted manual transaction and records a versioned tombstone", async () => {
    const result = transactionMutationResultSchema.parse(
      await run(save(remove), undefined, 1, seed + transactionSeed),
    );
    expect(result.deleted).toEqual([
      { kind: "transaction", id: transaction, version: 2 },
    ]);
    expect(result.entities.map((e) => e.kind)).toEqual(["flow", "account"]);
    expect(
      result.entities.find((e) => e.kind === "account")?.entity,
    ).toMatchObject({ balance: 130, version: 2 });
  });
  it("does not mutate balances or account versions for a zero posting", async () => {
    expect(
      await run(
        save({ ...create, input: { ...create.input, amount: 0 } }),
        state,
      ),
    ).toEqual({
      balances: [100, 200],
      transactions: 1,
      flowVersion: 2,
      receipts: 1,
      changes: 2,
      delivery: 1,
      revision: 1,
    });
  });
  it("allows identical legitimate payments while deduplicating only the request identity", async () => {
    expect(
      await run(
        `${save(create)} ${save({ ...create, requestId: id(703), expectedFlowVersion: 2 })}`,
        state,
      ),
    ).toEqual({
      balances: [54, 200],
      transactions: 2,
      flowVersion: 3,
      receipts: 2,
      changes: 6,
      delivery: 2,
      revision: 2,
    });
  });
  it("replays canonical input once and refuses conflicting reuse across commands", async () => {
    expect(
      await run(
        `${save(create)} SELECT set_config('synthetic.first',current_setting('synthetic.result'),true);
    SELECT set_config('synthetic.result',public.fn_transaction_mutate(${json({ ...create, input: { ...create.input, description: null } }).replace('"amount":23', '"amount":23.0')})::text,true);`,
        `jsonb_build_object('same',current_setting('synthetic.first')::jsonb=current_setting('synthetic.result')::jsonb,'state',${state})`,
      ),
    ).toEqual({
      same: true,
      state: {
        balances: [77, 200],
        transactions: 1,
        flowVersion: 2,
        receipts: 1,
        changes: 3,
        delivery: 1,
        revision: 1,
      },
    });
    await run(
      `${save(create)} ${reject({ ...create, input: { ...create.input, amount: 24 } }, "invalid_parameter_value", "EB_DUPLICATE_REQUEST_MISMATCH")}`,
      "true",
    );
    await run(
      `SELECT public.fn_account_mutate(${json({ command: "account.create", requestId: create.requestId, budgetId: budget, input: { name: "Synthetic namespace", balance: 0 } })}); ${reject(create, "invalid_parameter_value", "EB_DUPLICATE_REQUEST_MISMATCH")}`,
      "true",
    );
  });
  it("checks current authorization even for already committed receipts", async () => {
    await run(
      `${save(create)} RESET ROLE; UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(2)}'; ${claims(2)} ${reject(create, "insufficient_privilege", "EB_DENIED")}`,
      "true",
      2,
    );
  });
  it("returns permanent flow and transaction version conflicts without partial effects", async () => {
    await run(
      reject(
        { ...create, expectedFlowVersion: 2 },
        "raise_exception",
        "EB_VERSION_CONFLICT",
      ),
      "true",
    );
    await run(
      reject(
        { ...update, expectedVersion: 2 },
        "raise_exception",
        "EB_VERSION_CONFLICT",
      ),
      "true",
      1,
      seed + transactionSeed,
    );
    expect(
      await run(
        `${save(create)} ${reject({ ...create, requestId: id(704) }, "raise_exception", "EB_VERSION_CONFLICT")}`,
        balances,
      ),
    ).toEqual([77, 200]);
  });
  it("keeps same-flow equal-position schedules financially independent and preserves other history", async () => {
    const setup =
      seed +
      history(otherSchedule) +
      `INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state) VALUES ('${id(71)}','${budget}','${flow}','${otherSchedule}','${otherSchedule}',1,'2011-12-30',${maximum},'manual','inert');`;
    expect(
      await run(
        save(create),
        `jsonb_build_object('balances',${balances},'otherAmount',(SELECT amount FROM public.transactions WHERE id='${id(71)}'),'otherHistory',(SELECT count(*) FROM public.history WHERE schedule_id='${otherSchedule}'))`,
        1,
        setup,
      ),
    ).toEqual({ balances: [77, 200], otherAmount: maximum, otherHistory: 1 });
    await run(
      reject(create, "foreign_key_violation", "EB_OCCURRENCE_CLOSED"),
      "true",
      1,
      seed + history(),
    );
  });
  it.each(["receipt", "bank-reconciled", "deferred", "inert", "detached"])(
    "protects %s transactions from ordinary edits and deletion",
    async (kind) => {
      const setup =
        seed +
        transactionSeed +
        `UPDATE public.transactions SET ${kind === "receipt" || kind === "bank-reconciled" ? `source='${kind}'` : kind === "detached" ? "live_schedule_id=NULL" : `balance_state='${kind}'`} WHERE id='${transaction}';`;
      for (const command of [update, remove])
        expect(
          await run(
            reject(
              command,
              "insufficient_privilege",
              "EB_TRANSACTION_PROTECTED",
            ),
            balances,
            1,
            setup,
          ),
        ).toEqual([100, 200]);
    },
  );
  it("protects receipt-linked manual rows even when their source label remains manual", async () => {
    const setup =
      seed +
      transactionSeed +
      `INSERT INTO public.receipts(id,budget_id,currency) VALUES ('${id(90)}','${budget}','JPY'); UPDATE public.transactions SET receipt_id='${id(90)}' WHERE id='${transaction}';`;
    for (const command of [update, remove])
      await run(
        reject(command, "insufficient_privilege", "EB_TRANSACTION_PROTECTED"),
        "true",
        1,
        setup,
      );
  });
  it("round-trips maximum-safe amounts and rejects unsafe occurrence totals with complete rollback", async () => {
    const setup = seed + `UPDATE public.accounts SET balance=0;`;
    const first = { ...create, input: { ...create.input, amount: maximum } };
    const result = transactionMutationResultSchema.parse(
      await run(save(first), undefined, 1, setup),
    );
    expect(
      result.entities.find((e) => e.kind === "transaction")?.entity.amount,
    ).toBe(maximum);
    expect(
      result.entities.find((e) => e.kind === "account")?.entity.balance,
    ).toBe(-maximum);
    expect(
      await run(
        `${save(first)} ${reject({ ...create, requestId: id(705), expectedFlowVersion: 2 }, "numeric_value_out_of_range", "EB_AMOUNT_OVERFLOW")}`,
        state,
        1,
        setup,
      ),
    ).toEqual({
      balances: [-maximum, 0],
      transactions: 1,
      flowVersion: 2,
      receipts: 1,
      changes: 3,
      delivery: 1,
      revision: 1,
    });
  });
  it.each(["account", "checking", "savings", "total", "transfer-destination"])(
    "rolls back transaction and balances on %s overflow",
    async (kind) => {
      let setup = seed;
      if (kind === "account")
        setup += `UPDATE public.accounts SET balance=-${maximum} WHERE id='${account}';`;
      else if (kind === "transfer-destination")
        setup += `UPDATE public.accounts SET balance=-100 WHERE id='${account}'; UPDATE public.accounts SET balance=${maximum} WHERE id='${destination}'; UPDATE public.flows SET category_id='${transfer}',transfer_to_account_id='${destination}' WHERE id='${flow}';`;
      else {
        setup += `UPDATE public.accounts SET balance=0; INSERT INTO public.accounts(budget_id,name,type,balance) VALUES ('${budget}','Synthetic bound','${kind === "checking" ? "checking" : "savings"}',-${maximum});`;
        if (kind === "savings")
          setup += `UPDATE public.accounts SET type='savings' WHERE id='${account}';`;
      }
      expect(
        await run(
          reject(create, "numeric_value_out_of_range", "EB_AMOUNT_OVERFLOW"),
          `jsonb_build_object('transactions',(SELECT count(*) FROM public.transactions),'flowVersion',(SELECT version FROM public.flows WHERE id='${flow}'),'receipts',(SELECT count(*) FROM public.mutation_receipts))`,
          1,
          setup,
        ),
      ).toEqual({ transactions: 0, flowVersion: 1, receipts: 0 });
    },
  );
  it("checks transfer totals after both sides even when intermediate sums would overflow", async () => {
    const setup =
      seed +
      `UPDATE public.accounts SET balance=0,type='checking'; UPDATE public.accounts SET balance=${maximum} WHERE id='${account}'; UPDATE public.flows SET account_id='${destination}',category_id='${transfer}',transfer_to_account_id='${account}' WHERE id='${flow}';`;
    // This direction would overflow the destination itself, so use a negative-source
    // baseline and a third offsetting account to isolate final-total cancellation.
    const valid =
      seed +
      `UPDATE public.accounts SET balance=0,type='checking'; INSERT INTO public.accounts(budget_id,name,type,balance) VALUES ('${budget}','Synthetic offset','checking',${maximum}); UPDATE public.flows SET account_id='${destination}',category_id='${transfer}',transfer_to_account_id='${account}' WHERE id='${flow}';`;
    expect(
      await run(
        save(create),
        `eb_private.fn_account_totals('${budget}')`,
        1,
        valid,
      ),
    ).toEqual({ checking: maximum, savings: 0, total: maximum });
    await run(
      reject(create, "numeric_value_out_of_range", "EB_AMOUNT_OVERFLOW"),
      "true",
      1,
      setup,
    );
  });
  it.each(["flow", "transaction", "account", "revision"])(
    "rolls back all writes on %s version exhaustion",
    async (kind) => {
      const setup =
        seed +
        transactionSeed +
        (kind === "revision"
          ? `UPDATE public.scope_revisions SET revision=${maximum} WHERE kind='budget' AND id='${budget}';`
          : `UPDATE public.${kind === "flow" ? "flows" : kind === "transaction" ? "transactions" : "accounts"} SET version=${maximum} WHERE id='${kind === "flow" ? flow : kind === "transaction" ? transaction : account}';`);
      const request = {
        ...update,
        ...(kind === "flow"
          ? { expectedFlowVersion: maximum }
          : kind === "transaction"
            ? { expectedVersion: maximum }
            : {}),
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
          `jsonb_build_object('balances',${balances},'amount',(SELECT amount FROM public.transactions WHERE id='${transaction}'),'receipts',(SELECT count(*) FROM public.mutation_receipts))`,
          1,
          setup,
        ),
      ).toEqual({ balances: [100, 200], amount: 30, receipts: 0 });
    },
  );
  it("rolls back caller cancellation and leaves only identifier metadata in grouped change records", async () => {
    const output = await run(
      `${save(create)}`,
      `jsonb_build_object('events',(SELECT jsonb_agg(jsonb_build_object('kind',entity_kind,'version',entity_version,'ordinal',ordinal,'request',request_id,'revision',revision) ORDER BY ordinal) FROM public.scope_changes),'delivery',(SELECT count(*) FROM public.change_delivery))`,
    );
    expect(output).toEqual({
      events: [
        {
          kind: "flow",
          version: 2,
          ordinal: 1,
          request: create.requestId,
          revision: 1,
        },
        {
          kind: "account",
          version: 2,
          ordinal: 2,
          request: create.requestId,
          revision: 1,
        },
        {
          kind: "transaction",
          version: 1,
          ordinal: 3,
          request: create.requestId,
          revision: 1,
        },
      ],
      delivery: 1,
    });
    expect(await database.sql("SELECT count(*) FROM public.transactions")).toBe(
      "0",
    );
  });
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
    it(`serializes ${isolation} retries and competing financial writes`, async () => {
      const isolated = await DisposableDatabase.create();
      try {
        await initialize(isolated);
        await isolated.sql(fixture + seed);
        const race = (requests: unknown[]) =>
          synchronizedSql(
            isolated,
            isolation,
            requests.map((request) => ({
              prepare: `CREATE FUNCTION pg_temp.write_transaction() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM public.fn_transaction_mutate(${json(request)}); RETURN 'committed'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN raise_exception THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'version-conflict'; END IF; RAISE; WHEN deadlock_detected THEN RETURN 'deadlock'; END $test$; GRANT EXECUTE ON FUNCTION pg_temp.write_transaction() TO authenticated;`,
              run: `${claims()} SELECT pg_temp.write_transaction()`,
            })),
          );
        const retries = await race([create, create]);
        expect(retries.filter((v) => v === "committed")).toHaveLength(
          isolation === "READ COMMITTED" ? 2 : 1,
        );
        expect(
          retries.every((v) => v === "committed" || v === "stale-snapshot"),
        ).toBe(true);
        expect(
          await isolated.sql(
            `SELECT balance FROM public.accounts WHERE id='${account}'`,
          ),
        ).toBe("77");
        const edits = await race([
          { ...create, requestId: id(710), expectedFlowVersion: 2 },
          { ...create, requestId: id(711), expectedFlowVersion: 2 },
        ]);
        expect(edits.filter((v) => v === "committed")).toHaveLength(1);
        expect(edits).toContain(
          isolation === "READ COMMITTED"
            ? "version-conflict"
            : "stale-snapshot",
        );
        expect(
          await isolated.sql(
            `SELECT balance FROM public.accounts WHERE id='${account}'`,
          ),
        ).toBe("54");
        expect(
          await isolated.sql("SELECT count(*) FROM public.transactions"),
        ).toBe("2");
      } finally {
        await isolated.dispose();
      }
    });
    it(`orders ${isolation} posting against writer revocation`, async () => {
      const isolated = await DisposableDatabase.create();
      try {
        await initialize(isolated);
        await isolated.sql(fixture + seed);
        const outcomes = await synchronizedSql(isolated, isolation, [
          {
            prepare: `CREATE FUNCTION pg_temp.post_transaction() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM public.fn_transaction_mutate(${json(create)}); RETURN 'committed'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN insufficient_privilege THEN IF SQLERRM='EB_DENIED' THEN RETURN 'denied'; END IF; RAISE; WHEN deadlock_detected THEN RETURN 'deadlock'; END $test$; GRANT EXECUTE ON FUNCTION pg_temp.post_transaction() TO authenticated;`,
            run: `${claims(2)} SELECT pg_temp.post_transaction()`,
          },
          {
            prepare: `CREATE FUNCTION pg_temp.revoke_transaction_writer() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}'; RETURN 'revoked'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN deadlock_detected THEN RETURN 'deadlock'; END $test$;`,
            run: "SELECT pg_temp.revoke_transaction_writer()",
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
        expect(
          await isolated.sql(
            `SELECT balance FROM public.accounts WHERE id='${account}'`,
          ),
        ).toBe(outcomes[0] === "committed" ? "77" : "100");
      } finally {
        await isolated.dispose();
      }
    });
  }
  it("prevents category-only override retyping from changing a transaction reversal sign", async () => {
    const setup =
      seed +
      `INSERT INTO public.occurrence_changes(budget_id,flow_id,schedule_id,position,patch) VALUES ('${budget}','${flow}','${schedule}',1,${json({ categoryId: income })});`;
    const retype = {
      command: "category.update",
      requestId: id(720),
      budgetId: budget,
      categoryId: income,
      expectedVersion: 1,
      patch: { type: "expense" },
    };
    const body = `${save(create)}
      DO $assert$ BEGIN BEGIN PERFORM public.fn_category_mutate(${json(retype)}); EXCEPTION WHEN foreign_key_violation THEN IF SQLERRM='EB_DEPENDENCY_CONFLICT' THEN RETURN; END IF; RAISE; END; RAISE EXCEPTION 'Occurrence-only category retyped'; END $assert$;
      SELECT public.fn_transaction_mutate(${json({ ...remove, expectedFlowVersion: 2 })} || jsonb_build_object('transactionId',(SELECT value->'entity'->>'id' FROM jsonb_array_elements(current_setting('synthetic.result')::jsonb->'entities') WHERE value->>'kind'='transaction')));`;
    expect(await run(body, state, 1, setup)).toEqual({
      balances: [100, 200],
      transactions: 0,
      flowVersion: 3,
      receipts: 2,
      changes: 6,
      delivery: 2,
      revision: 2,
    });
  });
  it("rejects malformed or duplicate grouped events before advancing the revision", async () => {
    const event = {
      kind: "transaction",
      id: transaction,
      version: 1,
      operation: "upsert",
    };
    for (const changes of [
      null,
      {},
      [],
      [{}],
      [{ ...event, kind: "" }],
      [{ ...event, id: null }],
      [{ ...event, version: 0 }],
      [{ ...event, operation: "forged" }],
      [event, event],
    ])
      await run(
        `RESET ROLE; DO $assert$ BEGIN BEGIN PERFORM eb_private.fn_record_budget_entity_changes('${budget}',${json(changes)},'${id(721)}'); EXCEPTION WHEN invalid_parameter_value THEN RETURN; END; RAISE EXCEPTION 'Invalid grouped events accepted'; END $assert$;`,
        "true",
      );
  });
  it("protects reverse receipt-posting and durable import links even on manual-labeled rows", async () => {
    const receiptSetup =
      seed +
      transactionSeed +
      `INSERT INTO public.receipts(id,budget_id,currency) VALUES ('${id(90)}','${budget}','JPY'); INSERT INTO public.receipt_postings(budget_id,receipt_id,transaction_id,amount,state) VALUES ('${budget}','${id(90)}','${transaction}',30,'applied');`;
    const sourceSetup =
      seed +
      transactionSeed +
      `INSERT INTO public.source_identities(id,budget_id,account_id,source,source_key,source_account_key) VALUES ('${id(91)}','${budget}','${account}','synthetic','synthetic-transaction','synthetic-account'); UPDATE public.transactions SET source_identity='${id(91)}' WHERE id='${transaction}'; UPDATE public.source_identities SET transaction_id='${transaction}' WHERE id='${id(91)}';`;
    for (const setup of [receiptSetup, sourceSetup])
      for (const command of [update, remove])
        await run(
          reject(command, "insufficient_privilege", "EB_TRANSACTION_PROTECTED"),
          "true",
          1,
          setup,
        );
  });
  it("refuses existing foreign budgets, flows, schedules, transactions and override accounts", async () => {
    const foreign =
      seed +
      transactionSeed +
      `INSERT INTO public.budgets(id,name,currency) VALUES ('${id(21)}','Synthetic foreign budget','BHD');
      INSERT INTO public.accounts(id,budget_id,name,type) VALUES ('${id(130)}','${id(21)}','Synthetic foreign account','checking');
      INSERT INTO public.categories(id,budget_id,name,type) VALUES ('${id(140)}','${id(21)}','Synthetic foreign category','expense');
      INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES ('${id(150)}','${id(21)}','${id(130)}','${id(140)}','Synthetic foreign flow');
      INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES ('${id(160)}','${id(21)}','${id(150)}',30,'one-time','2011-12-30');
      INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state) VALUES ('${id(170)}','${id(21)}','${id(150)}','${id(160)}','${id(160)}',1,'2011-12-30',30,'manual','applied');`;
    for (const [request, condition, message] of [
      [
        { ...create, budgetId: id(21), flowId: id(150), scheduleId: id(160) },
        "insufficient_privilege",
        "EB_DENIED",
      ],
      [{ ...create, flowId: id(150) }, "insufficient_privilege", "EB_DENIED"],
      [
        { ...create, scheduleId: id(160) },
        "foreign_key_violation",
        "EB_SCHEDULE_NOT_FOUND",
      ],
      [
        { ...update, transactionId: id(170) },
        "foreign_key_violation",
        "EB_TRANSACTION_NOT_FOUND",
      ],
    ] as const)
      await run(reject(request, condition, message), "true", 1, foreign);
    await run(
      reject(create, "foreign_key_violation", "EB_ACCOUNT_NOT_FOUND"),
      "true",
      1,
      foreign +
        `INSERT INTO public.occurrence_changes(budget_id,flow_id,schedule_id,position,patch) VALUES ('${budget}','${flow}','${schedule}',1,${json({ accountId: id(130) })});`,
    );
  });
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
    it(`prevents ${isolation} cross-flow postings from overflowing a shared account`, async () => {
      const isolated = await DisposableDatabase.create();
      try {
        await initialize(isolated);
        await isolated.sql(
          fixture +
            seed +
            `UPDATE public.accounts SET balance=0; UPDATE public.accounts SET balance=-${maximum - 1} WHERE id='${account}'; INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES ('${id(51)}','${budget}','${account}','${expense}','Synthetic competing flow'); INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES ('${id(62)}','${budget}','${id(51)}',1,'one-time','2011-12-30');`,
        );
        const requests = [
          { ...create, input: { ...create.input, amount: 1 } },
          {
            ...create,
            requestId: id(730),
            flowId: id(51),
            scheduleId: id(62),
            input: { ...create.input, amount: 1 },
          },
        ];
        const outcomes = await synchronizedSql(
          isolated,
          isolation,
          requests.map((request) => ({
            prepare: `CREATE FUNCTION pg_temp.post_bound() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM public.fn_transaction_mutate(${json(request)}); RETURN 'committed'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN numeric_value_out_of_range THEN IF SQLERRM='EB_AMOUNT_OVERFLOW' THEN RETURN 'amount-overflow'; END IF; RAISE; WHEN deadlock_detected THEN RETURN 'deadlock'; END $test$; GRANT EXECUTE ON FUNCTION pg_temp.post_bound() TO authenticated;`,
            run: `${claims()} SELECT pg_temp.post_bound()`,
          })),
        );
        expect(outcomes.filter((v) => v === "committed")).toHaveLength(1);
        expect(outcomes).toContain(
          isolation === "READ COMMITTED" ? "amount-overflow" : "stale-snapshot",
        );
        expect(
          await isolated.sql(
            `SELECT balance FROM public.accounts WHERE id='${account}'`,
          ),
        ).toBe(String(-maximum));
        expect(
          await isolated.sql("SELECT count(*) FROM public.transactions"),
        ).toBe("1");
      } finally {
        await isolated.dispose();
      }
    });
    it(`orders ${isolation} manual posting against an absolute account adjustment`, async () => {
      const isolated = await DisposableDatabase.create();
      try {
        await initialize(isolated);
        await isolated.sql(fixture + seed);
        const adjust = {
          command: "account.adjustBalance",
          requestId: id(731),
          budgetId: budget,
          accountId: account,
          expectedVersion: 1,
          input: { balance: 200 },
        };
        const outcomes = await synchronizedSql(
          isolated,
          isolation,
          [
            {
              name: "post",
              call: `public.fn_transaction_mutate(${json(create)})`,
            },
            {
              name: "adjust",
              call: `public.fn_account_mutate(${json(adjust)})`,
            },
          ].map((command) => ({
            prepare: `CREATE FUNCTION pg_temp.ordered_money() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM ${command.call}; RETURN '${command.name}'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN raise_exception THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'version-conflict'; END IF; RAISE; WHEN deadlock_detected THEN RETURN 'deadlock'; END $test$; GRANT EXECUTE ON FUNCTION pg_temp.ordered_money() TO authenticated;`,
            run: `${claims()} SELECT pg_temp.ordered_money()`,
          })),
        );
        if (isolation === "READ COMMITTED")
          expect([
            ["post", "adjust"],
            ["post", "version-conflict"],
          ]).toContainEqual(outcomes);
        else
          expect([
            ["post", "stale-snapshot"],
            ["stale-snapshot", "adjust"],
          ]).toContainEqual(outcomes);
        const expected =
          outcomes[0] === "post" ? (outcomes[1] === "adjust" ? 177 : 77) : 200;
        expect(
          await isolated.sql(
            `SELECT balance FROM public.accounts WHERE id='${account}'`,
          ),
        ).toBe(String(expected));
        expect(
          await isolated.sql("SELECT count(*) FROM public.transactions"),
        ).toBe(outcomes[0] === "post" ? "1" : "0");
      } finally {
        await isolated.dispose();
      }
    });
  }
  it("keeps new effect helpers inaccessible to application principals", async () => {
    const rows = z
      .array(z.object({ exposed: z.boolean() }))
      .parse(
        JSON.parse(
          await database.sql(
            `SELECT jsonb_agg(jsonb_build_object('exposed',has_function_privilege(r,p.oid,'EXECUTE'))) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace CROSS JOIN unnest(ARRAY['anon','authenticated','service_role']) r WHERE n.nspname='eb_private' AND p.proname IN ('fn_apply_occurrence_balance','fn_record_budget_entity_changes','fn_open_occurrence_context','fn_occurrence_overrides','fn_transaction_command_input','fn_transaction_json')`,
          ),
        ),
      );
    expect(rows).toHaveLength(18);
    expect(rows.every((r) => !r.exposed)).toBe(true);
  });
});

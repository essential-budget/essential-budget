import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  historyDeletionResultSchema,
  matchesHistoryDeletionReceipt,
} from "../../packages/core/src/history-deletion.js";
import { flowEntitySchema } from "../../packages/core/src/flows.js";
import { transactionEntitySchema } from "../../packages/core/src/transactions.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
import {
  refuse,
  seed as backupSeed,
  remember,
} from "./backup-snapshot-fixture.js";
import { captureStage, target } from "./portable-restore-fixture.js";
import {
  account,
  flow,
  schedule,
  history,
  transaction,
  request,
  seed,
  snapshot,
  save,
} from "./history-deletion-fixture.js";

const reject = (
  value: unknown = request,
  code = "23503",
  message = "EB_DEPENDENCY_CONFLICT",
) => refuse(`PERFORM public.fn_history_delete(${json(value)})`, code, message);
const initialize = async (mode: "local" | "hosted" = "hosted") => {
  const db = await DisposableDatabase.create();
  try {
    if (mode === "hosted")
      await db.sql(
        readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
      );
    const { manifest, sources } = readMigrations(process.cwd());
    await db.sql(migrationTransaction(manifest, mode, sources));
    return db;
  } catch (error) {
    await db.dispose();
    throw error;
  }
};

describe("atomic explicit History deletion", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await initialize();
  });
  afterAll(async () => {
    await database?.dispose();
  });
  const run = async (
    body: string,
    query = "current_setting('synthetic.result')::jsonb",
    extra = "",
    actor: number | null = 1,
    source = seed(),
  ) => {
    const subject = `${fixture}${source}${extra}${actor === null ? "SET LOCAL ROLE authenticated;" : claims(actor)}${body}RESET ROLE;SET CONSTRAINTS ALL IMMEDIATE;SELECT to_jsonb(${query});`;
    const output = await database
      .sql(`BEGIN;${subject}ROLLBACK;`)
      .catch(async () => {
        const diagnostic =
          await database.sql(`BEGIN;SELECT set_config('synthetic.deletion_error','none',true);
        DO $diagnostic$ BEGIN EXECUTE $subject$${subject}$subject$;
        EXCEPTION WHEN OTHERS THEN PERFORM set_config('synthetic.deletion_error',SQLSTATE||' '||left(SQLERRM,240),true);END $diagnostic$;
        SELECT current_setting('synthetic.deletion_error');ROLLBACK;`);
        throw new Error(
          "Synthetic deletion control: " + diagnostic.split("\n").at(-2),
        );
      });
    return JSON.parse(output.split("\n").at(-2) ?? "") as unknown;
  };
  const rollback = (
    extra = "",
    value: unknown = request,
    code = "23503",
    message = "EB_DEPENDENCY_CONFLICT",
    actor: number | null = 1,
  ) =>
    run(
      reject(value, code, message),
      `${snapshot}=current_setting('synthetic.before')::jsonb`,
      `${extra}SELECT set_config('synthetic.before',(${snapshot})::text,true);`,
      actor,
    );

  it.each(["resolved", "deleted"])(
    "removes only the %s record and leaves its financial effect and closed position",
    async (status) => {
      const result = historyDeletionResultSchema.parse(
        await run(save(), undefined, "", 1, seed(status)),
      );
      expect(matchesHistoryDeletionReceipt(request, result)).toBe(true);
      expect(result).toEqual({
        requestId: request.requestId,
        scopeRevision: 1,
        entities: [],
        deleted: [
          { kind: "history", id: history, budgetId: budget, version: 2 },
        ],
      });
      expect(
        await run(
          save(),
          `jsonb_build_object('history',(SELECT count(*) FROM public.history),'account',(SELECT to_jsonb(a)-'created_at'-'updated_at' FROM public.accounts a WHERE id='${account}'),
      'position',(SELECT state||':'||(history_id IS NULL)::text FROM public.schedule_positions),
      'receipts',(SELECT count(*) FROM public.mutation_receipts),'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'),
      'delivery',(SELECT count(*) FROM public.change_delivery WHERE scope_kind='budget'),
      'events',(SELECT jsonb_agg(entity_kind||':'||operation ORDER BY ordinal) FROM public.scope_changes WHERE scope_kind='budget'),
      'open',(SELECT count(*) FROM eb_private.fn_budget_occurrence_ids('${budget}','openTransactions')))`,
          "",
          1,
          seed(status),
        ),
      ).toMatchObject({
        history: 0,
        account: { balance: 877, version: 1 },
        position: status + ":true",
        receipts: 1,
        revision: 1,
        delivery: 1,
        events: [
          "flow:upsert",
          "transaction:upsert",
          "history:delete",
          "budget:invalidate",
        ],
        open: 0,
      });
    },
  );

  it("keeps actual payment identity, amount, date and provenance while detaching all live owners", async () => {
    const value = transactionEntitySchema.parse(
      await run(
        save(),
        `eb_private.fn_transaction_json('${budget}','${transaction}')`,
      ),
    );
    expect(value).toMatchObject({
      id: transaction,
      budgetId: budget,
      flowId: null,
      scheduleId: schedule,
      position: 1,
      historyId: null,
      amount: 123,
      date: "2026-01-01",
      description: "Synthetic preserved payment",
      source: "manual",
      sourceIdentity: null,
      receiptId: null,
      balanceState: "applied",
      version: 2,
    });
    expect(
      await run(
        save(),
        `(SELECT live_schedule_id IS NULL FROM public.transactions WHERE id='${transaction}')`,
      ),
    ).toBe(true);
    const savedFlow = flowEntitySchema.parse(
      await run(save(), `eb_private.fn_flow_json('${budget}','${flow}')`),
    );
    expect(savedFlow).toMatchObject({
      version: 2,
      schedules: [
        { version: 2, resolvedPositions: [1], removedHistoryPositions: [1] },
      ],
    });
  });

  it.each(["resolved", "deleted"])(
    "preserves balances for a %s History without actual payments",
    async (status) => {
      expect(
        await run(
          save(),
          `jsonb_build_object('balance',(SELECT balance FROM public.accounts),'payments',(SELECT count(*) FROM public.transactions),'history',(SELECT count(*) FROM public.history))`,
          "",
          1,
          seed(status, false),
        ),
      ).toEqual({ balance: 877, payments: 0, history: 0 });
    },
  );

  it.each([0, Number.MAX_SAFE_INTEGER])(
    "preserves an actual payment of %s without financial arithmetic",
    async (amount) => {
      expect(
        await run(
          save(),
          `jsonb_build_object('balance',(SELECT balance FROM public.accounts),'amount',(SELECT amount FROM public.transactions))`,
          `UPDATE public.transactions SET amount=${amount};`,
        ),
      ).toEqual({ balance: 877, amount });
    },
  );

  it.each(["schedule", "flow", "references"])(
    "allows detached %s references",
    async (kind) => {
      const extra =
        kind === "schedule"
          ? `DELETE FROM public.schedules WHERE id='${schedule}';`
          : kind === "flow"
            ? `DELETE FROM public.flows WHERE id='${flow}';`
            : `UPDATE public.history SET account_id=NULL,category_id=NULL;`;
      expect(
        await run(
          save(),
          `jsonb_build_object('history',(SELECT count(*) FROM public.history),'positions',(SELECT count(*) FROM public.schedule_positions),'balance',(SELECT balance FROM public.accounts))`,
          extra,
        ),
      ).toEqual({
        history: 0,
        positions: kind === "references" ? 1 : 0,
        balance: 877,
      });
    },
  );

  it("closes the stable original ordinal after timing reset detached History and removed its old marker", async () => {
    const extra = `DELETE FROM public.schedule_positions;UPDATE public.history SET live_schedule_id=NULL;UPDATE public.transactions SET live_schedule_id=NULL;UPDATE public.schedules SET one_time_date='2027-02-02';`;
    const value = flowEntitySchema.parse(
      await run(
        save(),
        `eb_private.fn_flow_json('${budget}','${flow}')`,
        extra,
      ),
    );
    expect(value.schedules[0]).toMatchObject({
      oneTimeDate: "2027-02-02",
      resolvedPositions: [1],
      removedHistoryPositions: [1],
    });
  });

  it("preserves unrelated open payments and prior detached actual payments", async () => {
    const extra = `INSERT INTO public.transactions(id,budget_id,schedule_id,position,date,amount,source,balance_state) VALUES('${id(7006)}','${budget}','${schedule}',1,'2025-01-01',7,'manual','applied');
      INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES('${id(7007)}','${budget}','${flow}',8,'one-time','2026-03-03');
      INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state) VALUES('${id(7008)}','${budget}','${flow}','${id(7007)}','${id(7007)}',1,'2026-03-03',8,'manual','applied');`;
    expect(
      await run(
        save(),
        `(SELECT jsonb_agg(jsonb_build_array(id,amount,version,flow_id) ORDER BY id) FROM public.transactions WHERE id<>'${transaction}')`,
        extra,
      ),
    ).toEqual([
      [id(7006), 7, 1, null],
      [id(7008), 8, 1, flow],
    ]);
  });

  it("replays the exact committed receipt and refuses changed request reuse", async () => {
    expect(
      await run(
        `${save()}RESET ROLE;SELECT set_config('synthetic.before',(${snapshot})::text,true);${claims()}${save()}`,
        `${snapshot}=current_setting('synthetic.before')::jsonb`,
      ),
    ).toBe(true);
    expect(
      await run(
        `${save()}RESET ROLE;SELECT set_config('synthetic.before',(${snapshot})::text,true);${claims()}${reject({ ...request, expectedVersion: 2 }, "22023", "EB_DUPLICATE_REQUEST_MISMATCH")}`,
        `${snapshot}=current_setting('synthetic.before')::jsonb`,
      ),
    ).toBe(true);
    expect(
      await run(
        `${save()}RESET ROLE;DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(1)}';${claims()}${reject(request, "42501", "EB_DENIED")}`,
        `(SELECT count(*) FROM public.mutation_receipts)`,
      ),
    ).toBe(1);
  });

  it.each([1, 2, 4])("allows current writer %s", async (actor) => {
    expect(
      matchesHistoryDeletionReceipt(
        request,
        await run(save(), undefined, "", actor),
      ),
    ).toBe(true);
  });
  it.each([3, 5, 6, null])(
    "refuses non-writer %s without leaking a receipt",
    async (actor) => {
      expect(
        await rollback(
          "",
          request,
          "42501",
          actor === null
            ? "EB_UNAUTHENTICATED"
            : actor === 3
              ? "EB_MEMBERSHIP_REQUIRED"
              : "EB_DENIED",
          actor,
        ),
      ).toBe(true);
    },
  );

  it("rejects stale History or scope review and foreign target identity atomically", async () => {
    for (const value of [
      { ...request, expectedVersion: 2 },
      { ...request, expectedScopeRevision: 1 },
    ])
      expect(await rollback("", value, "P0001", "EB_VERSION_CONFLICT")).toBe(
        true,
      );
    expect(
      await rollback(
        "",
        { ...request, historyId: id(7999) },
        "23503",
        "EB_HISTORY_NOT_FOUND",
      ),
    ).toBe(true);
    expect(
      await rollback(
        "",
        { ...request, budgetId: id(7999) },
        "42501",
        "EB_DENIED",
      ),
    ).toBe(true);
  });

  it("validates only the six command fields and canonical integer versions", async () => {
    for (const value of [
      null,
      [],
      {},
      { ...request, command: "occurrence.unresolve" },
      { ...request, actorId: id(1) },
      { ...request, reverseBalance: true },
      { ...request, historyId: "invalid" },
      { ...request, expectedVersion: 0 },
      { ...request, expectedVersion: Number.MAX_SAFE_INTEGER },
      { ...request, expectedScopeRevision: -1 },
      { ...request, expectedScopeRevision: Number.MAX_SAFE_INTEGER },
      { ...request, expectedVersion: 1.5 },
      { ...request, expectedScopeRevision: "0" },
    ])
      expect(await rollback("", value, "22023", "EB_INVALID_INPUT")).toBe(true);
    const numeric = json(request)
      .replace('"expectedVersion":1', '"expectedVersion":1.0')
      .replace('"expectedScopeRevision":0', '"expectedScopeRevision":0e0');
    expect(
      await run(
        `${save()}SELECT set_config('synthetic.result',public.fn_history_delete(${numeric})::text,true);`,
        `(SELECT count(*) FROM public.mutation_receipts)`,
      ),
    ).toBe(1);
  });

  it.each(["flows", "schedules", "transactions"])(
    "rolls back when an affected %s version cannot advance",
    async (table) => {
      expect(
        await rollback(
          `UPDATE public.${table} SET version=9007199254740991;`,
          request,
          "22003",
          "EB_VERSION_OVERFLOW",
        ),
      ).toBe(true);
    },
  );

  it.each([
    "source",
    "inert",
    "foreign-flow",
    "open-payment",
    "receipt",
    "posting",
    "bank-link",
  ])("refuses protected or inconsistent %s dependencies", async (kind) => {
    const receipt = `INSERT INTO public.receipts(id,budget_id,currency) VALUES('${id(7200)}','${budget}','JPY');`;
    const extras: Record<string, string> = {
      source: "UPDATE public.transactions SET source='bank-reconciled';",
      inert: "UPDATE public.transactions SET balance_state='inert';",
      "foreign-flow": "UPDATE public.transactions SET flow_id=NULL;",
      "open-payment": `INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state) VALUES('${id(7201)}','${budget}','${flow}','${schedule}','${schedule}',1,'2026-01-01',1,'manual','applied');`,
      receipt: `${receipt}UPDATE public.receipts SET history_id='${history}',schedule_id='${schedule}',position=1;`,
      posting: `${receipt}INSERT INTO public.receipt_postings(id,budget_id,receipt_id,schedule_id,position,amount,state) VALUES('${id(7202)}','${budget}','${id(7200)}','${schedule}',1,1,'inert');`,
      "bank-link": `INSERT INTO public.source_identities(id,budget_id,source,source_key,source_account_key) VALUES('${id(7203)}','${budget}','synthetic','transaction','account');INSERT INTO public.bank_transactions(id,budget_id,source_identity_id,source_kind,posted_date,description,amount,currency,matched_transaction_id) VALUES('${id(7204)}','${budget}','${id(7203)}','manual','2026-01-01','Synthetic reverse link',-123,'JPY','${transaction}');`,
    };
    expect(await rollback(extras[kind])).toBe(true);
  });

  it("commits the last safe History and scope successors exactly", async () => {
    const maximum = Number.MAX_SAFE_INTEGER;
    const value = {
      ...request,
      expectedVersion: maximum - 1,
      expectedScopeRevision: maximum - 1,
    };
    const result = historyDeletionResultSchema.parse(
      await run(
        save(value),
        undefined,
        `UPDATE public.history SET version=${maximum - 1};UPDATE public.scope_revisions SET revision=${maximum - 1} WHERE kind='budget' AND id='${budget}';`,
      ),
    );
    expect(matchesHistoryDeletionReceipt(value, result)).toBe(true);
    expect(result.scopeRevision).toBe(maximum);
    expect(result.deleted[0].version).toBe(maximum);
  });

  it.each(["flow", "schedule"])(
    "does not re-archive preserved payments during later %s deletion",
    async (kind) => {
      const common = {
        requestId: id(7301),
        budgetId: budget,
        flowId: flow,
        expectedVersion: 2,
      };
      const next =
        kind === "flow"
          ? {
              ...common,
              command: "flow.delete",
              expectedScopeRevision: 1,
              replacement: null,
            }
          : {
              ...common,
              command: "flow.update",
              patch: { schedules: [] },
              scheduleRemovals: {
                expectedScopeRevision: 1,
                schedules: [{ scheduleId: schedule, expectedVersion: 2 }],
              },
            };
      expect(
        await run(
          `${save()}SELECT public.fn_flow_mutate(${json(next)});`,
          `jsonb_build_object('history',(SELECT count(*) FROM public.history),'positions',(SELECT count(*) FROM public.schedule_positions),
        'payment',(SELECT jsonb_build_array(id,amount,version,flow_id,live_schedule_id,history_id) FROM public.transactions),
        'account',(SELECT jsonb_build_array(balance,version) FROM public.accounts))`,
        ),
      ).toEqual({
        history: 0,
        positions: 0,
        payment: [transaction, 123, 2, null, null, null],
        account: [877, 1],
      });
    },
  );

  it("rolls back every domain write when the final receipt cannot be committed", async () => {
    const extra = `CREATE FUNCTION pg_temp.reject_history_receipt() RETURNS trigger LANGUAGE plpgsql AS $test$
      BEGIN RAISE EXCEPTION 'Synthetic receipt failure'; END $test$;
      CREATE TRIGGER synthetic_receipt_failure BEFORE INSERT ON public.mutation_receipts FOR EACH ROW
        WHEN (NEW.command='history.delete') EXECUTE FUNCTION pg_temp.reject_history_receipt();`;
    expect(
      await rollback(extra, request, "P0001", "Synthetic receipt failure"),
    ).toBe(true);
  });

  it.each([true, false])(
    "preserves removed closure through later reviewed timing changes with payments %s",
    async (payments) => {
      const timing = {
        kind: "one-time",
        oneTimeDate: "2028-03-03",
        startingPosition: 1,
        endDate: null,
      };
      const next = {
        command: "flow.update",
        requestId: id(7300),
        budgetId: budget,
        flowId: flow,
        expectedVersion: 2,
        patch: { schedules: [{ id: schedule, amount: 123, timing }] },
        scheduleTimings: {
          expectedScopeRevision: 1,
          schedules: [{ scheduleId: schedule, expectedVersion: 2, timing }],
        },
      };
      const value = flowEntitySchema.parse(
        await run(
          `${save()}SELECT public.fn_flow_mutate(${json(next)});`,
          `eb_private.fn_flow_json('${budget}','${flow}')`,
          "",
          1,
          seed("resolved", payments),
        ),
      );
      expect(value.schedules[0]).toMatchObject({
        oneTimeDate: "2028-03-03",
        resolvedPositions: [1],
        removedHistoryPositions: [1],
      });
    },
  );

  it.each(["amount", "both"])(
    "permits reviewed %s definition changes after explicit History removal",
    async (kind) => {
      const timing = {
        kind: "one-time",
        oneTimeDate: kind === "both" ? "2028-03-03" : "2026-01-01",
        startingPosition: 1,
        endDate: null,
      };
      const next = {
        command: "flow.update",
        requestId: id(7302),
        budgetId: budget,
        flowId: flow,
        expectedVersion: 2,
        patch: { schedules: [{ id: schedule, amount: 124, timing }] },
        scheduleAmounts: {
          expectedScopeRevision: 1,
          schedules: [
            { scheduleId: schedule, expectedVersion: 2, amount: 124 },
          ],
        },
        ...(kind === "both"
          ? {
              scheduleTimings: {
                expectedScopeRevision: 1,
                schedules: [
                  { scheduleId: schedule, expectedVersion: 2, timing },
                ],
              },
            }
          : {}),
      };
      expect(
        await run(
          `${save()}SELECT public.fn_flow_mutate(${json(next)});`,
          `jsonb_build_object('planned',(SELECT amount FROM public.schedules),'history',(SELECT count(*) FROM public.history),
        'closed',(SELECT state||':'||(history_id IS NULL)::text FROM public.schedule_positions),
        'payment',(SELECT jsonb_build_array(amount,version,flow_id,history_id) FROM public.transactions),
        'account',(SELECT jsonb_build_array(balance,version) FROM public.accounts))`,
        ),
      ).toEqual({
        planned: 124,
        history: 0,
        closed: "resolved:true",
        payment: [123, 2, null, null],
        account: [877, 1],
      });
    },
  );

  it.each(["resolved", "deleted"])(
    "recovers the complete captured graph after actual %s deletion",
    async (status) => {
      const destination = `(eb_private.fn_portable_restore_key(${target},'budget',${json([budget])})->>0)::uuid`;
      expect(
        await run(
          `${save()}RESET ROLE;${backupSeed}${remember}${captureStage}
      SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);SELECT eb_private.fn_portable_restore_history_map(${target});
      SELECT eb_private.fn_portable_restore_actor_map(${target});SELECT eb_private.fn_portable_restore_project_step(${target},0);
      SELECT eb_private.fn_portable_restore_materialize_graph(${target});`,
          `jsonb_build_object('history',(SELECT count(*) FROM public.history WHERE budget_id=${destination}),
        'position',(SELECT state||':'||(history_id IS NULL)::text FROM public.schedule_positions WHERE budget_id=${destination}),
        'balance',(SELECT balance FROM public.accounts WHERE budget_id=${destination}),
        'payment',(SELECT jsonb_build_array(amount,flow_id,live_schedule_id,history_id,version) FROM public.transactions WHERE budget_id=${destination}))`,
          "",
          1,
          seed(status),
        ),
      ).toEqual({
        history: 0,
        position: status + ":true",
        balance: 877,
        payment: [123, null, null, null, 2],
      });
    },
  );

  it("retains private helpers, narrow hosted grants and the local recovery prerequisite", async () => {
    for (const signature of [
      "eb_private.fn_history_delete_input(jsonb)",
      "public.fn_history_delete(jsonb)",
      "eb_private.fn_removed_history_payment(uuid,uuid)",
    ])
      expect(
        await run(
          "",
          `jsonb_build_object('authenticated',has_function_privilege('authenticated','${signature}','EXECUTE'),'anonymous',has_function_privilege('anon','${signature}','EXECUTE'),'service',has_function_privilege('service_role','${signature}','EXECUTE'),'path',(SELECT proconfig @> ARRAY['search_path=pg_catalog'] FROM pg_proc WHERE oid='${signature}'::regprocedure))`,
        ),
      ).toEqual({
        authenticated: signature.startsWith("public."),
        anonymous: false,
        service: false,
        path: true,
      });
    const local = await initialize("local");
    try {
      await local.sql(
        `SET ROLE eb_local_app;SELECT public.fn_initialize_local_identity();${reject(request, "55000", "EB_RECOVERY_REQUIRED")}`,
      );
      expect(
        await local.sql(
          "SELECT has_function_privilege('eb_local_app','public.fn_history_delete(jsonb)','EXECUTE'),has_function_privilege('eb_local_app','eb_private.fn_history_delete_input(jsonb)','EXECUTE'),(SELECT count(*) FROM public.mutation_receipts)",
        ),
      ).toBe("t|f|0");
    } finally {
      await local.dispose();
    }
  });

  it("recognizes only the stored removed-payment relationship in its exact budget", async () => {
    const eligible = `eb_private.fn_removed_history_payment('${budget}','${transaction}')`;
    expect(await run("", eligible)).toBe(false);
    expect(
      await run(
        save(),
        `jsonb_build_array(${eligible},eb_private.fn_removed_history_payment('${id(7999)}','${transaction}'),
      eb_private.fn_removed_history_payment('${budget}','${id(7999)}'),eb_private.fn_removed_history_payment(NULL,NULL))`,
      ),
    ).toEqual([true, false, false, false]);
    expect(
      await run(
        `${save()}RESET ROLE;DELETE FROM public.schedule_positions;`,
        eligible,
      ),
    ).toBe(false);
  });
});

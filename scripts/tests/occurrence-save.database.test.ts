import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  occurrenceSaveIntent,
  matchesOccurrenceSaveIntent,
} from "../../packages/core/src/occurrence-save-intent.js";
import {
  occurrenceSaveCommandSchema,
  occurrenceSaveResultSchema,
} from "../../packages/core/src/occurrence-save.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
import { synchronizedSql } from "./database-race.js";

const maximum = Number.MAX_SAFE_INTEGER;
const flow = id(50),
  schedule = id(60),
  account = id(30),
  destination = id(31);
const seed = `INSERT INTO public.accounts(id,budget_id,name,type,balance) VALUES ('${account}','${budget}','Synthetic checking','checking',1000),('${destination}','${budget}','Synthetic savings','savings',2000),('${id(32)}','${budget}','Synthetic third','checking',3000),('${id(33)}','${budget}','Synthetic fourth','savings',4000);
INSERT INTO public.categories(id,budget_id,name,type) VALUES ('${id(40)}','${budget}','Synthetic expense','expense'),('${id(41)}','${budget}','Synthetic income','income'),('${id(42)}','${budget}','Synthetic transfer','transfer');
INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES ('${flow}','${budget}','${account}','${id(40)}','Synthetic flow');
INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES ('${schedule}','${budget}','${flow}',100,'one-time','2026-01-01'),('${id(61)}','${budget}','${flow}',100,'one-time','2026-02-01');
INSERT INTO public.occurrence_changes(id,budget_id,flow_id,schedule_id,position,patch) VALUES ('${id(70)}','${budget}','${flow}','${schedule}',1,'{"name":"Synthetic original"}');
INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,description,source,balance_state) VALUES
('${id(80)}','${budget}','${flow}','${schedule}','${schedule}',1,'2026-01-01',25,'Keep original date','manual','applied'),
('${id(81)}','${budget}','${flow}','${schedule}','${schedule}',1,'2026-01-02',50,'Keep original description','manual','applied'),
('${id(82)}','${budget}','${flow}','${id(61)}','${id(61)}',1,'2026-02-01',7,'Unrelated payment','manual','applied');`;
const target = {
  command: "occurrence.save",
  requestId: id(800),
  budgetId: budget,
  flowId: flow,
  scheduleId: schedule,
  position: 1,
  expectedFlowVersion: 1,
};
const create = {
  operation: "create",
  operationId: id(900),
  input: { amount: 40, date: "2026-01-03", description: "New payment" },
};
const update = {
  operation: "update",
  operationId: id(901),
  transactionId: id(81),
  expectedVersion: 1,
  patch: { amount: 60 },
};
const remove = {
  operation: "delete",
  operationId: id(902),
  transactionId: id(80),
  expectedVersion: 1,
};
const request = {
  ...target,
  change: {
    operation: "update",
    expectedVersion: 1,
    patch: {
      name: { operation: "set", value: "Synthetic saved" },
      accountId: { operation: "set", value: destination },
    },
  },
  transactions: [create, update, remove],
};
const save = (value: unknown) =>
  `SELECT set_config('synthetic.result',public.fn_occurrence_save(${json(value)})::text,true);`;
const reject = (value: unknown, condition: string, message: string) =>
  `DO $assert$ BEGIN BEGIN PERFORM public.fn_occurrence_save(${json(value)}); EXCEPTION WHEN ${condition} THEN IF SQLERRM='${message}' THEN RETURN; END IF; RAISE; END; RAISE EXCEPTION 'Expected exact atomic save rejection'; END $assert$;`;
const state = `jsonb_build_object('accounts',(SELECT jsonb_agg(jsonb_build_array(id,balance,version) ORDER BY id) FROM public.accounts WHERE budget_id='${budget}'),
'payments',(SELECT jsonb_agg(eb_private.fn_transaction_json('${budget}',id) ORDER BY id) FROM public.transactions WHERE budget_id='${budget}'),
'change',eb_private.fn_occurrence_change_json('${budget}','${id(70)}'),'flow',eb_private.fn_flow_json('${budget}','${flow}'),
'receipts',(SELECT count(*) FROM public.mutation_receipts),'events',(SELECT count(*) FROM public.scope_changes),'delivery',(SELECT count(*) FROM public.change_delivery),
'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'))`;
const lastJson = (output: string): unknown =>
  JSON.parse(output.split("\n").at(-2) ?? "");

describe("atomic occurrence field and payment saves", () => {
  let database: DisposableDatabase;
  const initialize = async (db: DisposableDatabase) => {
    await db.sql(readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"));
    // Exercise explicit hosted revocation even when a local-role name exists.
    await db.sql(
      "CREATE ROLE eb_local_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;",
    );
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
  const unchanged = async (
    value: unknown,
    condition: string,
    message: string,
    setup = seed,
    actor = 1,
  ) => {
    expect(
      await run(
        `RESET ROLE; SELECT set_config('synthetic.before',(${state})::text,true); ${claims(actor)} ${reject(value, condition, message)}`,
        `${state}=current_setting('synthetic.before')::jsonb`,
        actor,
        setup,
      ),
    ).toBe(true);
  };
  const matched = async (command: unknown, setup = seed) => {
    const baseline = `jsonb_build_object('flow',eb_private.fn_flow_json('${budget}','${flow}'),
      'change',eb_private.fn_occurrence_change_json('${budget}','${id(70)}'),
      'transactions',(SELECT jsonb_agg(eb_private.fn_transaction_json('${budget}',id) ORDER BY id) FROM public.transactions WHERE flow_id='${flow}' AND schedule_id='${schedule}' AND position=1 AND history_id IS NULL),
      'accounts',(SELECT jsonb_agg(eb_private.fn_account_json('${budget}',id) ORDER BY id) FROM public.accounts WHERE budget_id='${budget}'),
      'categories',(SELECT jsonb_agg(eb_private.fn_category_json('${budget}',id) ORDER BY id) FROM public.categories WHERE budget_id='${budget}'))`;
    const execution = z
      .strictObject({
        baseline: z.unknown(),
        results: z.array(occurrenceSaveResultSchema).length(2),
      })
      .parse(
        await run(
          `${save(command)} SELECT set_config('synthetic.first',current_setting('synthetic.result'),true); ${save(command)}`,
          `jsonb_build_object('baseline',current_setting('synthetic.baseline')::jsonb,'results',jsonb_build_array(current_setting('synthetic.first')::jsonb,current_setting('synthetic.result')::jsonb))`,
          1,
          setup +
            `SELECT set_config('synthetic.baseline',(${baseline})::text,true);`,
        ),
      );
    const intent = occurrenceSaveIntent(command, execution.baseline);
    expect(execution.results[1]).toEqual(execution.results[0]);
    for (const actual of execution.results)
      expect(matchesOccurrenceSaveIntent(intent, actual)).toBe(true);
    return execution.results[0]!;
  };

  it("commits field, create, update and deletion effects in one version and revision", async () => {
    const actual = z
      .object({
        result: occurrenceSaveResultSchema,
        balances: z.array(z.number()),
        payments: z.array(
          z.object({
            id: z.string(),
            amount: z.number(),
            version: z.number(),
            description: z.string().nullable(),
          }),
        ),
        revisions: z.array(z.number()),
        receipts: z.number(),
        delivery: z.number(),
      })
      .parse(
        await run(
          save(occurrenceSaveCommandSchema.parse(request)),
          `jsonb_build_object('result',current_setting('synthetic.result')::jsonb,'balances',(SELECT jsonb_agg(balance ORDER BY id) FROM public.accounts WHERE budget_id='${budget}'),'payments',(SELECT jsonb_agg(eb_private.fn_transaction_json('${budget}',id) ORDER BY id) FROM public.transactions),'revisions',(SELECT jsonb_agg(DISTINCT revision) FROM public.scope_changes),'receipts',(SELECT count(*) FROM public.mutation_receipts),'delivery',(SELECT count(*) FROM public.change_delivery))`,
        ),
      );
    expect(actual.balances).toEqual([1075, 1900, 3000, 4000]);
    expect(
      actual.result.entities
        .filter((row) => row.kind === "account")
        .map((row) => [row.entity.id, row.balanceBefore, row.entity.balance]),
    ).toEqual([
      [account, 1000, 1075],
      [destination, 2000, 1900],
    ]);

    expect(
      actual.result.entities.find((row) => row.kind === "flow")!.entity.version,
    ).toBe(2);
    expect(
      actual.result.entities.find((row) => row.kind === "occurrence-change")!
        .entity,
    ).toMatchObject({
      id: id(70),
      version: 2,
      accountId: destination,
      name: "Synthetic saved",
    });
    expect(actual.result.deleted).toEqual([
      { kind: "transaction", id: id(80), version: 2 },
    ]);
    expect(actual.result.created).toHaveLength(1);
    expect(actual.result.created[0]!.operationId).toBe(id(900));
    expect(
      actual.result.entities.find(
        (row) => row.kind === "transaction" && row.entity.id === id(81),
      )!.entity,
    ).toMatchObject({
      amount: 60,
      date: "2026-01-02",
      description: "Keep original description",
      version: 2,
    });
    expect(actual.payments.find((row) => row.id === id(82))).toMatchObject({
      amount: 7,
      version: 1,
    });
    expect(actual.payments).toHaveLength(3);
    expect(actual.revisions).toEqual([actual.result.scopeRevision]);
    expect(actual.receipts).toBe(1);
    expect(actual.delivery).toBe(1);
  });
  it("replays original generated IDs and all actual entities after a newer write", async () => {
    const next = {
      ...target,
      requestId: id(801),
      expectedFlowVersion: 2,
      change: null,
      transactions: [{ ...update, expectedVersion: 2, patch: { amount: 61 } }],
    };
    expect(
      await run(
        `${save(request)} SELECT set_config('synthetic.first',current_setting('synthetic.result'),true); ${save(next)} ${save(request)}`,
        `jsonb_build_object('same',current_setting('synthetic.first')::jsonb=current_setting('synthetic.result')::jsonb,'receipts',(SELECT count(*) FROM public.mutation_receipts),'version',(SELECT version FROM public.flows WHERE id='${flow}'),'amount',(SELECT amount FROM public.transactions WHERE id='${id(81)}'))`,
      ),
    ).toEqual({ same: true, receipts: 2, version: 3, amount: 61 });
  });
  it("normalizes inherited command fields before exact replay and refuses changed request reuse", async () => {
    const first = {
      ...request,
      change: {
        ...request.change,
        patch: { name: { operation: "set", value: " Synthetic saved " } },
      },
    };
    const equivalent = {
      ...first,
      change: {
        ...first.change,
        patch: { name: { operation: "set", value: "Synthetic saved" } },
      },
    };
    expect(
      await run(
        `${save(first)} SELECT set_config('synthetic.first',current_setting('synthetic.result'),true); ${save(equivalent)} ${reject({ ...equivalent, transactions: [create] }, "invalid_parameter_value", "EB_DUPLICATE_REQUEST_MISMATCH")}`,
        `current_setting('synthetic.first')::jsonb=current_setting('synthetic.result')::jsonb`,
      ),
    ).toBe(true);
  });
  it("rolls back earlier field and creation writes when a later original version is stale", async () => {
    await unchanged(
      { ...request, transactions: [create, { ...update, expectedVersion: 2 }] },
      "raise_exception",
      "EB_VERSION_CONFLICT",
    );
  });
  it("rolls back all work if an original payment is absent or belongs to another occurrence", async () => {
    for (const transactionId of [id(99), id(82)])
      await unchanged(
        { ...request, transactions: [create, { ...update, transactionId }] },
        "foreign_key_violation",
        "EB_TRANSACTION_NOT_FOUND",
      );
  });
  it.each([1, 2, 4])("allows current budget writer %s", async (actor) => {
    expect(
      occurrenceSaveResultSchema.safeParse(
        await run(save(request), undefined, actor),
      ).success,
    ).toBe(true);
  });
  it.each([3, 5, 6])(
    "refuses unauthorized actor %s without any partial work",
    async (actor) => {
      await unchanged(
        request,
        "insufficient_privilege",
        actor === 3 ? "EB_MEMBERSHIP_REQUIRED" : "EB_DENIED",
        seed,
        actor,
      );
    },
  );
  it("refuses protected context movement and direct protected edits with full rollback", async () => {
    const protectedSeed =
      seed +
      `INSERT INTO public.receipts(id,budget_id,currency) VALUES ('${id(90)}','${budget}','JPY'); UPDATE public.transactions SET receipt_id='${id(90)}' WHERE id='${id(81)}';`;
    await unchanged(
      request,
      "foreign_key_violation",
      "EB_DEPENDENCY_CONFLICT",
      protectedSeed,
    );
    await unchanged(
      { ...request, change: null, transactions: [create, update] },
      "insufficient_privilege",
      "EB_TRANSACTION_PROTECTED",
      protectedSeed,
    );
    const result = occurrenceSaveResultSchema.parse(
      await run(
        save({
          ...request,
          change: {
            operation: "update",
            expectedVersion: 1,
            patch: { name: { operation: "set", value: "Safe name" } },
          },
          transactions: [create],
        }),
        undefined,
        1,
        protectedSeed,
      ),
    );
    expect(
      result.entities.filter((row) => row.kind === "transaction"),
    ).toHaveLength(1);
  });
  it("allows final totals and net-zero balances that would overflow during separate writes", async () => {
    const setup =
      seed +
      `UPDATE public.accounts SET balance=0; UPDATE public.accounts SET balance=-${maximum} WHERE id='${account}'; UPDATE public.transactions SET amount=${maximum - 50} WHERE id='${id(80)}';`;
    const value = {
      ...target,
      change: null,
      transactions: [
        { ...create, input: { ...create.input, amount: 1 } },
        { ...update, transactionId: id(80), patch: { amount: maximum - 51 } },
      ],
    };
    const result = await matched(value, setup);
    expect(result.entities.filter((row) => row.kind === "account")).toEqual([]);
    expect(
      result.entities.find((row) => row.kind === "flow")!.entity.version,
    ).toBe(2);
    expect(
      await run(
        save(value),
        `jsonb_build_object('balance',(SELECT balance FROM public.accounts WHERE id='${account}'),'version',(SELECT version FROM public.accounts WHERE id='${account}'),'total',(SELECT sum(amount::numeric) FROM public.transactions WHERE schedule_id='${schedule}'))`,
        1,
        setup,
      ),
    ).toEqual({ balance: -maximum, version: 1, total: maximum });
  });
  it("rejects unsafe final totals and balances with all effects rolled back", async () => {
    await unchanged(
      {
        ...target,
        change: null,
        transactions: [
          { ...create, input: { ...create.input, amount: maximum } },
        ],
      },
      "numeric_value_out_of_range",
      "EB_AMOUNT_OVERFLOW",
    );
    await unchanged(
      { ...target, change: null, transactions: [create] },
      "numeric_value_out_of_range",
      "EB_AMOUNT_OVERFLOW",
      seed +
        `UPDATE public.accounts SET balance=0; UPDATE public.accounts SET balance=-${maximum} WHERE id='${account}';`,
    );
  });
  it.each([
    { ...request, change: null, transactions: [] },
    { ...request, extra: true },
    {
      ...request,
      transactions: [create, { ...update, operationId: create.operationId }],
    },
    {
      ...request,
      transactions: [
        update,
        { ...remove, transactionId: update.transactionId },
      ],
    },
    { ...request, change: { operation: "reset", expectedVersion: null } },
    {
      ...request,
      transactions: [{ ...create, input: { ...create.input, extra: true } }],
    },
  ])(
    "refuses malformed or duplicate combined input before any effects",
    async (value) => {
      await unchanged(value, "invalid_parameter_value", "EB_INVALID_INPUT");
    },
  );
  it("keeps reset and payment deletion in one target while preserving unrelated rows", async () => {
    const value = {
      ...target,
      change: { operation: "reset", expectedVersion: 1 },
      transactions: [remove],
    };
    const result = await matched(value);
    expect(result.deleted).toEqual([
      { kind: "occurrence-change", id: id(70), version: 2 },
      { kind: "transaction", id: id(80), version: 2 },
    ]);
    expect(result.created).toEqual([]);
    expect(
      result.entities.find((row) => row.kind === "account")!.entity.balance,
    ).toBe(1025);
  });

  it.each(["expense", "income", "transfer"])(
    "posts a combined %s amount difference once",
    async (direction) => {
      const category =
        direction === "expense"
          ? id(40)
          : direction === "income"
            ? id(41)
            : id(42);
      const setup =
        seed +
        `UPDATE public.flows SET category_id='${category}',transfer_to_account_id=${direction === "transfer" ? `'${destination}'` : "NULL"} WHERE id='${flow}';`;
      const result = await matched({ ...request, change: null }, setup);
      const accounts = result.entities
        .filter((row) => row.kind === "account")
        .map((row) => ({
          id: row.entity.id,
          balance: row.entity.balance,
          version: row.entity.version,
        }));
      expect(accounts).toEqual([
        {
          id: account,
          balance: direction === "income" ? 1025 : 975,
          version: 2,
        },
        ...(direction === "transfer"
          ? [{ id: destination, balance: 2025, version: 2 }]
          : []),
      ]);
    },
  );
  it("moves a combined transfer across four accounts using final net effects", async () => {
    const setup =
      seed +
      `UPDATE public.flows SET category_id='${id(42)}',transfer_to_account_id='${destination}' WHERE id='${flow}';`;
    const value = {
      ...request,
      change: {
        ...request.change,
        patch: {
          accountId: { operation: "set", value: id(32) },
          transferToAccountId: { operation: "set", value: id(33) },
        },
      },
    };
    const result = await matched(value, setup);
    expect(
      result.entities
        .filter((row) => row.kind === "account")
        .map((row) => ({
          id: row.entity.id,
          balance: row.entity.balance,
          version: row.entity.version,
        })),
    ).toEqual([
      { id: account, balance: 1075, version: 2 },
      { id: destination, balance: 1925, version: 2 },
      { id: id(32), balance: 2900, version: 2 },
      { id: id(33), balance: 4100, version: 2 },
    ]);
  });
  it("supports more than the former commercial item limit with one account/version transition", async () => {
    const value = {
      ...target,
      change: null,
      transactions: Array.from({ length: 501 }, (_, index) => ({
        ...create,
        operationId: id(1000 + index),
        input: { ...create.input, amount: 1 },
      })),
    };
    const result = occurrenceSaveResultSchema.parse(await run(save(value)));
    expect(result.created).toHaveLength(501);
    expect(new Set(result.created.map((row) => row.transactionId)).size).toBe(
      501,
    );
    expect(
      result.entities
        .filter((row) => row.kind === "account")
        .map((row) => row.entity),
    ).toMatchObject([{ id: account, balance: 499, version: 2 }]);
    expect(
      result.entities.find((row) => row.kind === "flow")!.entity.version,
    ).toBe(2);
  });
  it("refuses oversized otherwise-valid operation input before any financial effects", async () => {
    const expression = `${json({ ...target, change: null, transactions: [] })} || jsonb_build_object('transactions',(SELECT jsonb_agg(jsonb_build_object('operation','create','operationId','00000000-0000-4000-8000-' || lpad(n::text,12,'0'),'input',jsonb_build_object('date','2026-01-01','amount',1,'description',repeat('x',1000)))) FROM generate_series(1000,8999) n))`;
    const body = `DO $assert$ DECLARE oversized jsonb := ${expression}; BEGIN IF octet_length(oversized::text)<=8388608 THEN RAISE EXCEPTION 'Synthetic request is not oversized'; END IF; BEGIN PERFORM public.fn_occurrence_save(oversized); EXCEPTION WHEN invalid_parameter_value THEN IF SQLERRM='EB_INVALID_INPUT' THEN RETURN; END IF; RAISE; END; RAISE EXCEPTION 'Oversized atomic save accepted'; END $assert$;`;
    expect(
      await run(
        `RESET ROLE; SELECT set_config('synthetic.before',(${state})::text,true); ${claims()} ${body}`,
        `${state}=current_setting('synthetic.before')::jsonb`,
      ),
    ).toBe(true);
  });
  it("keeps private helpers and public RPC execution restricted with hardened search paths", async () => {
    const signatures = [
      "eb_private.fn_occurrence_save_input(jsonb)",
      "eb_private.fn_apply_occurrence_save(jsonb,uuid)",
      "public.fn_occurrence_save(jsonb)",
    ];
    for (const signature of signatures) {
      const allowed = signature.startsWith("public.");
      expect(
        await run(
          "",
          `jsonb_build_object('authenticated',has_function_privilege('authenticated','${signature}','EXECUTE'),'anonymous',has_function_privilege('anon','${signature}','EXECUTE'),'service',has_function_privilege('service_role','${signature}','EXECUTE'),'local',has_function_privilege('eb_local_app','${signature}','EXECUTE'),'path',(SELECT proconfig @> ARRAY['search_path=pg_catalog'] FROM pg_proc WHERE oid='${signature}'::regprocedure))`,
        ),
      ).toEqual({
        authenticated: allowed,
        anonymous: false,
        service: false,
        local: false,
        path: true,
      });
    }
  });

  it("grants the local entry point while preserving recovery and private-helper boundaries", async () => {
    const local = await DisposableDatabase.create();
    try {
      const { manifest, sources } = readMigrations(process.cwd());
      await local.sql(migrationTransaction(manifest, "local", sources));
      await local.sql(
        `SET ROLE eb_local_app; SELECT public.fn_initialize_local_identity(); ${reject(request, "object_not_in_prerequisite_state", "EB_RECOVERY_REQUIRED")}`,
      );
      expect(
        JSON.parse(
          await local.sql(
            `SELECT jsonb_build_object('public',has_function_privilege('eb_local_app','public.fn_occurrence_save(jsonb)','EXECUTE'),'input',has_function_privilege('eb_local_app','eb_private.fn_occurrence_save_input(jsonb)','EXECUTE'),'apply',has_function_privilege('eb_local_app','eb_private.fn_apply_occurrence_save(jsonb,uuid)','EXECUTE'),'receipts',(SELECT count(*) FROM public.mutation_receipts),'payments',(SELECT count(*) FROM public.transactions))`,
          ),
        ),
      ).toEqual({
        public: true,
        input: false,
        apply: false,
        receipts: 0,
        payments: 0,
      });
    } finally {
      await local.dispose();
    }
  });

  it("rolls back a small valid save whose expanded actual receipt exceeds the transport bound", async () => {
    const compact = `jsonb_build_object('balance',(SELECT balance FROM public.accounts WHERE id='${account}'),'flow',(SELECT version FROM public.flows WHERE id='${flow}'),'payments',(SELECT count(*) FROM public.transactions),'receipts',(SELECT count(*) FROM public.mutation_receipts),'events',(SELECT count(*) FROM public.scope_changes),'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'))`;
    const setup =
      seed +
      `INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) SELECT ('00000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,'${budget}','${flow}',1,'one-time','2026-01-01' FROM generate_series(100000,129999) n;`;
    const value = { ...target, change: null, transactions: [create] };
    const body = `RESET ROLE; DO $assert$ BEGIN IF octet_length(eb_private.fn_flow_json('${budget}','${flow}')::text)<=8388608 THEN RAISE EXCEPTION 'Synthetic receipt is not oversized'; END IF; END $assert$; SELECT set_config('synthetic.before',(${compact})::text,true); ${claims()} ${reject(value, "invalid_parameter_value", "EB_INVALID_INPUT")}`;
    expect(
      await run(
        body,
        `${compact}=current_setting('synthetic.before')::jsonb`,
        1,
        setup,
      ),
    ).toBe(true);
  });

  it("checks current writer permission before returning a previously committed receipt", async () => {
    expect(
      await run(
        `${save(request)} RESET ROLE; DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}'; ${claims(2)} ${reject(request, "insufficient_privilege", "EB_DENIED")}`,
        `jsonb_build_object('version',(SELECT version FROM public.flows WHERE id='${flow}'),'receipts',(SELECT count(*) FROM public.mutation_receipts),'payments',(SELECT count(*) FROM public.transactions))`,
        2,
      ),
    ).toEqual({ version: 2, receipts: 1, payments: 3 });
  });
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
    it(`serializes ${isolation} whole-request retries and competing combined saves`, async () => {
      const isolated = await DisposableDatabase.create();
      try {
        await initialize(isolated);
        await isolated.sql(fixture + seed);
        const race = (requests: unknown[]) =>
          synchronizedSql(
            isolated,
            isolation,
            requests.map((value) => ({
              prepare: `CREATE FUNCTION pg_temp.save_event() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM public.fn_occurrence_save(${json(value)}); RETURN 'committed'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN raise_exception THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'version-conflict'; END IF; RAISE; WHEN deadlock_detected THEN RETURN 'deadlock'; END $test$; GRANT EXECUTE ON FUNCTION pg_temp.save_event() TO authenticated;`,
              run: `${claims()} SELECT pg_temp.save_event()`,
            })),
          );
        const retries = await race([request, request]);
        expect(retries.filter((value) => value === "committed")).toHaveLength(
          isolation === "READ COMMITTED" ? 2 : 1,
        );
        expect(
          retries.every(
            (value) => value === "committed" || value === "stale-snapshot",
          ),
        ).toBe(true);
        expect(
          JSON.parse(
            await isolated.sql(
              `SELECT jsonb_build_object('flow',(SELECT version FROM public.flows WHERE id='${flow}'),'receipts',(SELECT count(*) FROM public.mutation_receipts),'payments',(SELECT count(*) FROM public.transactions))`,
            ),
          ),
        ).toEqual({ flow: 2, receipts: 1, payments: 3 });
        const requests = [61, 62].map((amount, index) => ({
          ...target,
          requestId: id(810 + index),
          expectedFlowVersion: 2,
          change: null,
          transactions: [{ ...update, expectedVersion: 2, patch: { amount } }],
        }));
        const outcomes = await race(requests);
        expect(outcomes.filter((value) => value === "committed")).toHaveLength(
          1,
        );
        expect(
          outcomes.every((value) =>
            ["committed", "stale-snapshot", "version-conflict"].includes(value),
          ),
        ).toBe(true);
        const amount = outcomes[0] === "committed" ? 61 : 62;
        expect(
          JSON.parse(
            await isolated.sql(
              `SELECT jsonb_build_object('flow',(SELECT version FROM public.flows WHERE id='${flow}'),'receipts',(SELECT count(*) FROM public.mutation_receipts),'amount',(SELECT amount FROM public.transactions WHERE id='${id(81)}'),'balance',(SELECT balance FROM public.accounts WHERE id='${destination}'))`,
            ),
          ),
        ).toEqual({ flow: 3, receipts: 2, amount, balance: 1960 - amount });
      } finally {
        await isolated.dispose();
      }
    });
    it(`orders ${isolation} combined saves against writer revocation`, async () => {
      const isolated = await DisposableDatabase.create();
      try {
        await initialize(isolated);
        await isolated.sql(fixture + seed);
        const outcomes = await synchronizedSql(isolated, isolation, [
          {
            prepare: `CREATE FUNCTION pg_temp.save_event() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM public.fn_occurrence_save(${json(request)}); RETURN 'committed'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN insufficient_privilege THEN IF SQLERRM='EB_DENIED' THEN RETURN 'denied'; END IF; RAISE; WHEN deadlock_detected THEN RETURN 'deadlock'; END $test$; GRANT EXECUTE ON FUNCTION pg_temp.save_event() TO authenticated;`,
            run: `${claims(2)} SELECT pg_temp.save_event()`,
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
        expect(
          JSON.parse(
            await isolated.sql(
              `SELECT jsonb_build_object('balances',(SELECT jsonb_agg(balance ORDER BY id) FROM public.accounts WHERE id IN ('${account}','${destination}')),'flow',(SELECT version FROM public.flows WHERE id='${flow}'),'receipts',(SELECT count(*) FROM public.mutation_receipts))`,
            ),
          ),
        ).toEqual(
          outcomes[0] === "committed"
            ? { balances: [1075, 1900], flow: 2, receipts: 1 }
            : { balances: [1000, 2000], flow: 1, receipts: 0 },
        );
      } finally {
        await isolated.dispose();
      }
    });
  }
});

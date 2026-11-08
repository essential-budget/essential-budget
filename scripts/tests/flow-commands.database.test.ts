import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  flowMutationResultSchema,
  scheduleEntityToProjection,
} from "../../packages/core/src/flows.js";
import { generateScheduleDueDates } from "../../packages/core/src/schedules.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { synchronizedSql } from "./database-race.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
const account = id(30),
  destination = id(31),
  expense = id(40),
  transfer = id(41),
  income = id(42),
  flow = id(50),
  schedule = id(60),
  otherSchedule = id(61);
const timing = {
  kind: "one-time",
  oneTimeDate: "2024-02-29",
  endDate: null,
  startingPosition: 1,
};
const monthly = {
  kind: "monthly",
  startDate: "2024-01-31",
  endDate: null,
  startingPosition: 1,
  intervalEvery: 1,
  monthDays: [32],
};
const seed = `INSERT INTO public.accounts(id,budget_id,name,type,balance) VALUES ('${account}','${budget}','Synthetic checking','checking',100),('${destination}','${budget}','Synthetic savings','savings',200);
INSERT INTO public.categories(id,budget_id,name,type) VALUES ('${expense}','${budget}','Synthetic expense','expense'),('${transfer}','${budget}','Synthetic transfer','transfer'),('${income}','${budget}','Synthetic income','income');
INSERT INTO public.flows(id,budget_id,account_id,category_id,name,description,bank_description,sort_order,created_at) VALUES ('${flow}','${budget}','${account}','${expense}','Synthetic flow','Synthetic description','Synthetic bank hint',7,'2024-02-29T23:59:59.123Z');
INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date,start_date,interval_every,month_days,created_at) VALUES
('${schedule}','${budget}','${flow}',123,'one-time','2024-02-29',NULL,NULL,'{}','2024-02-29T23:59:59.123Z'),
('${otherSchedule}','${budget}','${flow}',321,'monthly',NULL,'2024-01-31',1,'{32}','2024-02-29T23:59:59.123Z');`;
const create = {
  command: "flow.create",
  requestId: id(500),
  budgetId: budget,
  input: {
    name: " Synthetic new flow ",
    accountId: account,
    categoryId: expense,
  },
};
const update = {
  command: "flow.update",
  requestId: id(501),
  budgetId: budget,
  flowId: flow,
  expectedVersion: 1,
  patch: { name: "Synthetic renamed flow" },
};
const unchanged = [
  { id: schedule, amount: 123, timing },
  { id: otherSchedule, amount: 321, timing: monthly },
];
const save = (request: unknown) =>
  `SELECT set_config('synthetic.result',public.fn_flow_mutate(${json(request)})::text,true);`;
const reject = (request: unknown, condition: string, message: string) =>
  `DO $assert$ BEGIN BEGIN PERFORM public.fn_flow_mutate(${json(request)}); EXCEPTION WHEN ${condition} THEN IF SQLERRM='${message}' THEN RETURN; END IF; RAISE; END; RAISE EXCEPTION 'Expected exact flow command rejection'; END $assert$;`;
const lastJson = (output: string): unknown =>
  JSON.parse(output.split("\n").at(-2) ?? "");
const transaction = `INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state) VALUES ('${id(70)}','${budget}','${flow}','${schedule}','${schedule}',1,'2024-02-29',123,'manual','inert');`;
const change = `INSERT INTO public.occurrence_changes(id,budget_id,flow_id,schedule_id,position) VALUES ('${id(71)}','${budget}','${flow}','${schedule}',1);`;
const receipt = `INSERT INTO public.receipts(id,budget_id,currency,schedule_id,live_schedule_id,position) VALUES ('${id(72)}','${budget}','JPY','${schedule}','${schedule}',1);`;
const history = `INSERT INTO public.history(id,budget_id,flow_id,schedule_id,live_schedule_id,position,status,due_date,pay_on_date,name,amount,account_id,category_id,account_snapshot,category_snapshot,schedule_snapshot) VALUES
('${id(73)}','${budget}','${flow}','${schedule}','${schedule}',1,'resolved','2024-02-29','2024-02-29','Synthetic original history',-123,'${account}','${expense}',
${json({ id: account, name: "Synthetic account snapshot", iconName: null, type: "checking" })},${json({ id: expense, name: "Synthetic category snapshot", iconName: null, type: "expense", parent: null, paletteIndex: null })},${json({ id: schedule, flowId: flow, amount: 123, timing })});`;

describe("authorized flow aggregates and stable schedule commands", () => {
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
  it.each([1, 2, 4])(
    "allows writer %s to create an empty definition with complete server defaults",
    async (actor) => {
      const result = flowMutationResultSchema.parse(
        await run(save(create), undefined, actor),
      );
      expect(result).toMatchObject({
        requestId: create.requestId,
        scopeRevision: 1,
        deleted: [],
        entities: [
          {
            kind: "flow",
            entity: {
              budgetId: budget,
              name: "Synthetic new flow",
              description: null,
              accountId: account,
              categoryId: expense,
              transferToAccountId: null,
              autoPay: false,
              showProgress: false,
              spansPeriod: false,
              bankDescription: null,
              sortOrder: "8",
              version: 1,
              schedules: [],
            },
          },
        ],
      });
      expect(result.entities[0]?.entity.id).toMatch(/-7[0-9a-f]{3}-[89ab]/);
      expect(result.entities[0]?.entity.createdAt).toBe(
        result.entities[0]?.entity.updatedAt,
      );
    },
  );
  it("creates all recurrence kinds with exact amounts, normalized selections and atomic child identity", async () => {
    const result = flowMutationResultSchema.parse(
      await run(
        save({
          ...create,
          input: {
            ...create.input,
            autoPay: true,
            showProgress: true,
            spansPeriod: true,
            sortOrder: "0." + "0".repeat(59) + "1",
            schedules: [
              { amount: Number.MAX_SAFE_INTEGER, timing },
              {
                amount: 0,
                timing: {
                  kind: "weekly",
                  startDate: "2024-03-10",
                  endDate: "2024-04-01",
                  startingPosition: 7,
                  intervalEvery: 2,
                  weekdays: [7, 1],
                },
              },
              { amount: 321, timing: monthly },
            ],
          },
        }),
      ),
    );
    const entity = result.entities[0]!.entity;
    expect(entity.schedules).toHaveLength(3);
    expect(entity.schedules.map((s) => s.id)).toEqual(
      entity.schedules.map((s) => s.id).toSorted(),
    );
    expect(entity.schedules.find((s) => s.kind === "one-time")).toMatchObject({
      flowId: entity.id,
      budgetId: budget,
      amount: Number.MAX_SAFE_INTEGER,
      intervalEvery: null,
      oneTimeDate: "2024-02-29",
      startDate: null,
      weekdays: [],
      monthDays: [],
      resolvedPositions: [],
      deletedPositions: [],
      version: 1,
    });
    expect(entity.schedules.find((s) => s.kind === "weekly")).toMatchObject({
      amount: 0,
      weekdays: [1, 7],
      startingPosition: 7,
      intervalEvery: 2,
      oneTimeDate: null,
      monthDays: [],
    });
    expect(
      generateScheduleDueDates(
        scheduleEntityToProjection(
          entity.schedules.find((s) => s.kind === "monthly")!,
        ).timing,
        "2024-03-31",
      ),
    ).toEqual(["2024-01-31", "2024-02-29", "2024-03-31"]);
  });
  it("preserves omitted metadata, schedules, child versions and instants across time zones", async () => {
    const result = flowMutationResultSchema.parse(
      await run(
        save(update),
        undefined,
        2,
        seed +
          "SET LOCAL TIME ZONE 'Pacific/Auckland'; SET LOCAL datestyle='SQL, DMY';",
      ),
    );
    expect(result.entities[0]?.entity).toMatchObject({
      name: "Synthetic renamed flow",
      description: "Synthetic description",
      bankDescription: "Synthetic bank hint",
      version: 2,
      createdAt: "2024-02-29T23:59:59.123Z",
    });
    expect(result.entities[0]?.entity.schedules[0]).toMatchObject({
      id: schedule,
      version: 1,
      oneTimeDate: "2024-02-29",
      createdAt: "2024-02-29T23:59:59.123Z",
    });
    expect(result.entities[0]?.entity.schedules[1]).toMatchObject({
      id: otherSchedule,
      version: 1,
      startDate: "2024-01-31",
    });
  });
  it("clears nullable hints, supports explicit empty text and applies coherent transfer changes", async () => {
    for (const description of [null, ""]) {
      const result = flowMutationResultSchema.parse(
        await run(
          save({
            ...update,
            patch: {
              description,
              bankDescription: null,
              autoPay: true,
              showProgress: true,
              spansPeriod: true,
              categoryId: transfer,
              transferToAccountId: destination,
            },
          }),
        ),
      );
      expect(result.entities[0]?.entity).toMatchObject({
        description,
        bankDescription: null,
        autoPay: true,
        categoryId: transfer,
        transferToAccountId: destination,
      });
    }
    const result = flowMutationResultSchema.parse(
      await run(
        `${save({ ...update, patch: { categoryId: transfer, transferToAccountId: destination } })} ${save({ ...update, requestId: id(502), expectedVersion: 2, patch: { categoryId: income, transferToAccountId: null } })}`,
      ),
    );
    expect(result.entities[0]?.entity).toMatchObject({
      categoryId: income,
      transferToAccountId: null,
      version: 3,
    });
  });
  it("replaces unused schedules atomically while retaining unchanged child metadata", async () => {
    const result = flowMutationResultSchema.parse(
      await run(
        save({
          ...update,
          patch: {
            schedules: [
              unchanged[1],
              {
                id: schedule,
                amount: 999,
                timing: { ...timing, oneTimeDate: "2024-03-01" },
              },
              { amount: 777, timing },
            ],
          },
        }),
      ),
    );
    const children = result.entities[0]!.entity.schedules;
    expect(children).toHaveLength(3);
    expect(children[0]).toMatchObject({
      id: schedule,
      amount: 999,
      oneTimeDate: "2024-03-01",
      version: 2,
    });
    expect(children[1]).toMatchObject({
      id: otherSchedule,
      version: 1,
      createdAt: "2024-02-29T23:59:59.123Z",
    });
    expect(children[2]).toMatchObject({ amount: 777, version: 1 });
    const removed = flowMutationResultSchema.parse(
      await run(save({ ...update, patch: { schedules: [unchanged[1]] } })),
    );
    expect(removed.entities[0]?.entity.schedules.map((s) => s.id)).toEqual([
      otherSchedule,
    ]);
    const empty = flowMutationResultSchema.parse(
      await run(save({ ...update, patch: { schedules: [] } })),
    );
    expect(empty.entities[0]?.entity.schedules).toEqual([]);
  });
  it("rejects unknown and cross-flow schedules without partially writing the aggregate", async () => {
    const setup =
      seed +
      `INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES ('${id(51)}','${budget}','${account}','${expense}','Synthetic other flow'); INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES ('${id(62)}','${budget}','${id(51)}',1,'one-time','2024-02-29');`;
    for (const foreign of [id(62), id(99)])
      expect(
        await run(
          reject(
            {
              ...update,
              patch: {
                name: "Synthetic forbidden partial",
                schedules: [
                  { amount: 1, timing },
                  { id: foreign, amount: 1, timing },
                ],
              },
            },
            "foreign_key_violation",
            "EB_SCHEDULE_NOT_FOUND",
          ),
          `jsonb_build_object('name',(SELECT name FROM public.flows WHERE id='${flow}'),'schedules',(SELECT count(*) FROM public.schedules),'receipts',(SELECT count(*) FROM public.mutation_receipts))`,
          1,
          setup,
        ),
      ).toEqual({ name: "Synthetic flow", schedules: 3, receipts: 0 });
  });
  it.each([
    change,
    transaction,
    receipt,
    history,
    history +
      `INSERT INTO public.schedule_positions(budget_id,schedule_id,position,state,history_id) VALUES ('${budget}','${schedule}',1,'resolved','${id(73)}');`,
    receipt +
      `INSERT INTO public.receipt_postings(id,budget_id,receipt_id,flow_id,schedule_id,live_schedule_id,position,amount,state) VALUES ('${id(74)}','${budget}','${id(72)}','${flow}','${schedule}','${schedule}',1,123,'inert');`,
  ])(
    "preserves dependent schedules and financial context for fixture %#",
    async (dependent) => {
      for (const patch of [
        { schedules: [] },
        { schedules: [{ amount: 777, timing }] },
        { schedules: [{ ...unchanged[0], amount: 124 }, unchanged[1]] },
        {
          schedules: [
            {
              ...unchanged[0],
              timing: { ...timing, oneTimeDate: "2024-03-01" },
            },
            unchanged[1],
          ],
        },
        { accountId: destination },
        { categoryId: income },
      ])
        expect(
          await run(
            reject(
              { ...update, patch },
              "foreign_key_violation",
              "EB_DEPENDENCY_CONFLICT",
            ),
            `jsonb_build_object('version',(SELECT version FROM public.flows WHERE id='${flow}'),'schedules',(SELECT count(*) FROM public.schedules),'receipts',(SELECT count(*) FROM public.mutation_receipts))`,
            1,
            seed + dependent,
          ),
        ).toEqual({ version: 1, schedules: 2, receipts: 0 });
      const valid = flowMutationResultSchema.parse(
        await run(
          save({
            ...update,
            patch: {
              name: "Synthetic safe rename",
              accountId: account,
              categoryId: expense,
              schedules: unchanged,
            },
          }),
          undefined,
          1,
          seed + dependent,
        ),
      );
      expect(valid.entities[0]?.entity).toMatchObject({
        version: 2,
        name: "Synthetic safe rename",
      });
      expect(valid.entities[0]?.entity.schedules[0]?.version).toBe(1);
    },
  );
  it("returns retained resolution summaries and leaves historical labels and balance state unchanged", async () => {
    const setup =
      seed +
      history +
      `INSERT INTO public.schedule_positions(budget_id,schedule_id,position,state,history_id) VALUES ('${budget}','${schedule}',1,'resolved','${id(73)}');` +
      transaction;
    const result = flowMutationResultSchema.parse(
      await run(save(update), undefined, 1, setup),
    );
    expect(result.entities[0]?.entity.schedules[0]).toMatchObject({
      resolvedPositions: [1],
      deletedPositions: [],
    });
    expect(
      await run(
        save(update),
        `jsonb_build_object('history',(SELECT name FROM public.history),'state',(SELECT balance_state FROM public.transactions),'balance',(SELECT sum(balance) FROM public.accounts))`,
        1,
        setup,
      ),
    ).toEqual({
      history: "Synthetic original history",
      state: "inert",
      balance: 300,
    });
  });
  it("allows independent schedule edits while preserving detached transactions and import guards", async () => {
    const setup =
      seed +
      transaction +
      `UPDATE public.transactions SET live_schedule_id=NULL WHERE id='${id(70)}';
      INSERT INTO public.source_identities(id,budget_id,account_id,source,source_account_key,source_key) VALUES ('${id(75)}','${budget}','${account}','synthetic-import','synthetic-account-key','synthetic-stable-key');`;
    const result = flowMutationResultSchema.parse(
      await run(
        save({
          ...update,
          patch: {
            schedules: [
              unchanged[0],
              { ...unchanged[1], amount: 999 },
              { amount: 777, timing },
            ],
          },
        }),
        undefined,
        1,
        setup,
      ),
    );
    expect(result.entities[0]?.entity.schedules).toHaveLength(3);
    expect(result.entities[0]?.entity.schedules[0]).toMatchObject({
      id: schedule,
      amount: 123,
      version: 1,
    });
    expect(result.entities[0]?.entity.schedules[1]).toMatchObject({
      id: otherSchedule,
      amount: 999,
      version: 2,
    });
    expect(
      await run(
        save(update),
        `jsonb_build_object('transaction',(SELECT jsonb_build_object('id',id,'scheduleId',schedule_id,'amount',amount,'live',live_schedule_id) FROM public.transactions),'guard',(SELECT source_key FROM public.source_identities))`,
        1,
        setup,
      ),
    ).toEqual({
      transaction: {
        id: id(70),
        scheduleId: schedule,
        amount: 123,
        live: null,
      },
      guard: "synthetic-stable-key",
    });
    await run(
      reject(
        {
          ...update,
          patch: {
            schedules: [{ ...unchanged[0], amount: 999 }, unchanged[1]],
          },
        },
        "foreign_key_violation",
        "EB_DEPENDENCY_CONFLICT",
      ),
      "true",
      1,
      setup,
    );
  });
  it("retains deleted position summaries and refuses context changes after live schedules disappear", async () => {
    const setup =
      seed +
      history.replace("1,'resolved'", "1,'deleted'") +
      `INSERT INTO public.schedule_positions(budget_id,schedule_id,position,state,history_id) VALUES ('${budget}','${schedule}',1,'deleted','${id(73)}');`;
    const result = flowMutationResultSchema.parse(
      await run(save(update), undefined, 1, setup),
    );
    expect(result.entities[0]?.entity.schedules[0]).toMatchObject({
      resolvedPositions: [],
      deletedPositions: [1],
    });
    await run(
      reject(
        { ...update, patch: { accountId: destination } },
        "foreign_key_violation",
        "EB_DEPENDENCY_CONFLICT",
      ),
      "true",
      1,
      seed + history + `DELETE FROM public.schedules WHERE flow_id='${flow}';`,
    );
  });
  it("rejects foreign financial references and incoherent transfers", async () => {
    for (const [input, message, condition] of [
      [{ accountId: id(99) }, "EB_ACCOUNT_NOT_FOUND", "foreign_key_violation"],
      [
        { categoryId: id(99) },
        "EB_CATEGORY_NOT_FOUND",
        "foreign_key_violation",
      ],
      [{ categoryId: transfer }, "EB_TRANSFER_CATEGORY", "check_violation"],
      [
        { transferToAccountId: destination },
        "EB_TRANSFER_CATEGORY",
        "check_violation",
      ],
      [
        { categoryId: transfer, transferToAccountId: account },
        "EB_TRANSFER_ACCOUNT",
        "check_violation",
      ],
      [
        { categoryId: transfer, transferToAccountId: id(99) },
        "EB_ACCOUNT_NOT_FOUND",
        "foreign_key_violation",
      ],
    ] as const)
      await run(
        reject(
          { ...create, input: { ...create.input, ...input } },
          condition,
          message,
        ),
        "true",
      );
    const setup =
      seed +
      `INSERT INTO public.budgets(id,name,currency) VALUES ('${id(21)}','Synthetic foreign budget','JPY'); INSERT INTO public.accounts(id,budget_id,name,type) VALUES ('${id(32)}','${id(21)}','Synthetic foreign account','checking'); INSERT INTO public.categories(id,budget_id,name,type) VALUES ('${id(43)}','${id(21)}','Synthetic foreign category','expense');`;
    await run(
      reject(
        { ...create, input: { ...create.input, accountId: id(32) } },
        "foreign_key_violation",
        "EB_ACCOUNT_NOT_FOUND",
      ),
      "true",
      1,
      setup,
    );
    await run(
      reject(
        { ...create, input: { ...create.input, categoryId: id(43) } },
        "foreign_key_violation",
        "EB_CATEGORY_NOT_FOUND",
      ),
      "true",
      1,
      setup,
    );
  });
  it.each([3, 5, 6])(
    "denies nonwriting actor %s and unknown targets",
    async (actor) => {
      const message = actor === 3 ? "EB_MEMBERSHIP_REQUIRED" : "EB_DENIED";
      await run(
        `${reject(create, "insufficient_privilege", message)} ${reject(update, "insufficient_privilege", message)}`,
        "true",
        actor,
      );
      await run(
        `${reject({ ...create, budgetId: id(99) }, "insufficient_privilege", "EB_DENIED")} ${reject({ ...update, flowId: id(99) }, "insufficient_privilege", "EB_DENIED")}`,
        "true",
      );
    },
  );
  it("denies anonymous, service, direct child writes and unready local use", async () => {
    await database.sql(
      `BEGIN; ${fixture} SET LOCAL ROLE authenticated; ${reject(create, "insufficient_privilege", "EB_UNAUTHENTICATED")} ROLLBACK;`,
    );
    for (const role of ["anon", "service_role"])
      await database.sql(
        `BEGIN; SET LOCAL ROLE ${role}; DO $assert$ BEGIN BEGIN PERFORM public.fn_flow_mutate(${json(create)}); EXCEPTION WHEN insufficient_privilege THEN RETURN; END; RAISE EXCEPTION 'Unexpected flow execution'; END $assert$; ROLLBACK;`,
      );
    for (const table of ["flows", "schedules"])
      await run(
        `DO $assert$ BEGIN BEGIN DELETE FROM public.${table}; EXCEPTION WHEN insufficient_privilege THEN RETURN; END; RAISE EXCEPTION 'Unexpected direct DML'; END $assert$;`,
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
  it("rejects forged authority, malformed schedules, dates, fractional money and excessive bounds", async () => {
    for (const input of [
      { ...create.input, actorId: id(2) },
      { ...create.input, categoryType: "expense" },
      { ...create.input, autoPay: null },
      { ...create.input, description: 1 },
      { ...create.input, schedules: null },
      ...[
        null,
        1,
        {},
        { id: schedule, amount: 1, timing },
        { amount: 1, timing: { ...timing, resolvedPositions: [] } },
        { amount: 1, timing: { ...timing, oneTimeDate: "2023-02-29" } },
        { amount: 1, timing: { ...timing, endDate: "2024-02-28" } },
        { amount: 1, timing: { ...monthly, monthDays: [1, 1] } },
        { amount: 1, timing: { ...monthly, monthDays: [1.5] } },
        { amount: 1, timing: { ...monthly, monthDays: [null] } },
        { amount: 1, timing: { ...monthly, monthDays: "32" } },
        { amount: 1, timing: { ...monthly, monthDays: [33] } },
        { amount: 1, timing: { ...monthly, intervalEvery: 10001 } },
      ].map((s) => ({ ...create.input, schedules: [s] })),
    ])
      await run(
        reject(
          { ...create, input },
          "invalid_parameter_value",
          "EB_INVALID_INPUT",
        ),
        "true",
      );
    for (const [amount, message, condition] of [
      [0.5, "EB_FRACTIONAL_MINOR_UNITS", "invalid_parameter_value"],
      [-1, "EB_INVALID_MONEY", "invalid_parameter_value"],
      ["1", "EB_INVALID_MONEY", "invalid_parameter_value"],
      [
        Number.MAX_SAFE_INTEGER + 1,
        "EB_AMOUNT_OVERFLOW",
        "numeric_value_out_of_range",
      ],
    ] as const)
      await run(
        reject(
          {
            ...create,
            input: { ...create.input, schedules: [{ amount, timing }] },
          },
          condition,
          message,
        ),
        "true",
      );
    for (const patch of [
      {},
      { version: 2 },
      { schedules: [unchanged[0], unchanged[0]] },
      { schedules: [{ ...unchanged[0], resolvedPositions: [1] }] },
    ])
      await run(
        reject(
          { ...update, patch },
          "invalid_parameter_value",
          "EB_INVALID_INPUT",
        ),
        "true",
      );
  });
  it("enforces Unicode names and exact rank precision without locale dependence", async () => {
    const first = {
      ...create,
      input: { ...create.input, name: "Synthetic ÁRBOL" },
    };
    const isolated = await DisposableDatabase.create();
    try {
      await isolated.sql(
        readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
      );
      const { manifest, sources } = readMigrations(process.cwd());
      await isolated.sql(
        migrationTransaction(
          {
            ...manifest,
            migrations: manifest.migrations.filter(
              (migration) => migration.id < "0114_",
            ),
          },
          "hosted",
          sources,
        ),
      );
      await isolated.sql(
        'ALTER TABLE public.flows ALTER COLUMN name TYPE text COLLATE "C";',
      );
      await isolated.sql(migrationTransaction(manifest, "hosted", sources));
      expect(
        await isolated.sql(
          "SELECT attcollation::regcollation::text FROM pg_attribute WHERE attrelid='public.flows'::regclass AND attname='name';",
        ),
      ).toBe('"C"');
      expect(
        lastJson(
          await isolated.sql(`BEGIN;${fixture}${seed}${claims()}
        ${save(first)} ${reject({ ...first, requestId: id(503), input: { ...first.input, name: "synthetic árbol" } }, "unique_violation", "EB_DUPLICATE_NAME")}
        RESET ROLE;SELECT to_jsonb((SELECT count(*) FROM public.flows));ROLLBACK;`),
        ),
      ).toBe(2);
    } finally {
      await isolated.dispose();
    }
    const result = flowMutationResultSchema.parse(
      await run(
        save({
          ...create,
          input: {
            ...create.input,
            name: "\ufeff" + "🥕".repeat(200),
            description: "🥕".repeat(1000),
          },
        }),
      ),
    );
    expect(result.entities[0]?.entity.name).toBe("🥕".repeat(200));
    for (const input of [
      { ...create.input, name: " " },
      { ...create.input, name: "🥕".repeat(201) },
      { ...create.input, description: "🥕".repeat(1001) },
    ])
      await run(
        reject(
          { ...create, input },
          "invalid_parameter_value",
          "EB_INVALID_INPUT",
        ),
        "true",
      );
    await run(
      reject(
        { ...create, input: { ...create.input, sortOrder: "1.0" } },
        "invalid_parameter_value",
        "EB_INVALID_DECIMAL",
      ),
      "true",
    );
    await run(
      reject(
        {
          ...create,
          input: { ...create.input, sortOrder: "0." + "0".repeat(60) + "1" },
        },
        "invalid_parameter_value",
        "EB_SORT_PRECISION",
      ),
      "true",
    );
  });
  it("replays normalized amounts and timing without duplicating children, versions or events", async () => {
    const request = {
      ...create,
      input: {
        ...create.input,
        schedules: [
          { amount: 123, timing: { ...monthly, monthDays: [32, 1] } },
        ],
      },
    };
    const body = `${save(request)} SELECT set_config('synthetic.first',current_setting('synthetic.result'),true); SELECT set_config('synthetic.result',public.fn_flow_mutate(${json(
      {
        ...request,
        input: {
          ...request.input,
          name: "Synthetic new flow",
          schedules: [
            { amount: 123, timing: { ...monthly, monthDays: [1, 32] } },
          ],
        },
      },
    )
      .replace('"amount":123', '"amount":123.0')
      .replace(
        '"startingPosition":1',
        '"startingPosition":1.0',
      )})::text,true);`;
    expect(
      await run(
        body,
        `jsonb_build_object('same',current_setting('synthetic.first')::jsonb=current_setting('synthetic.result')::jsonb,'flows',(SELECT count(*) FROM public.flows),'schedules',(SELECT count(*) FROM public.schedules),'receipts',(SELECT count(*) FROM public.mutation_receipts),'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'),'events',(SELECT count(*) FROM public.scope_changes),'deliveries',(SELECT count(*) FROM public.change_delivery))`,
      ),
    ).toEqual({
      same: true,
      flows: 2,
      schedules: 3,
      receipts: 1,
      revision: 1,
      events: 1,
      deliveries: 1,
    });
    await run(
      `${save(create)} ${reject({ ...create, input: { ...create.input, name: "Synthetic different" } }, "invalid_parameter_value", "EB_DUPLICATE_REQUEST_MISMATCH")}`,
      "true",
    );
  });
  it("checks current writing permission on replay and keeps request identities shared across commands", async () => {
    await run(
      `${save(create)} RESET ROLE; UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(2)}'; ${claims(2)} ${reject(create, "insufficient_privilege", "EB_DENIED")}`,
      "true",
      2,
    );
    await run(
      `SELECT public.fn_category_mutate(${json({ command: "category.create", requestId: create.requestId, budgetId: budget, input: { name: "Synthetic separate category", type: "expense" } })}); ${reject(create, "invalid_parameter_value", "EB_DUPLICATE_REQUEST_MISMATCH")}`,
      "true",
    );
  });
  it("uses one root version and change record without adjusting balances", async () => {
    expect(
      await run(
        save({
          ...update,
          patch: { schedules: [{ id: schedule, amount: 999, timing }] },
        }),
        `jsonb_build_object('balance',(SELECT sum(balance) FROM public.accounts),'event',(SELECT jsonb_build_object('kind',entity_kind,'id',entity_id,'version',entity_version,'operation',operation) FROM public.scope_changes),'actor',(SELECT actor_id FROM public.mutation_receipts))`,
        2,
      ),
    ).toEqual({
      balance: 300,
      event: { kind: "flow", id: flow, version: 2, operation: "upsert" },
      actor: id(2),
    });
  });
  it("rejects permanent conflicts, child/root/revision overflow and outer rollback", async () => {
    expect(
      await run(
        `${save(update)} ${reject({ ...update, requestId: id(504) }, "raise_exception", "EB_VERSION_CONFLICT")}`,
        `(SELECT count(*) FROM public.mutation_receipts)`,
      ),
    ).toBe(1);
    for (const [extra, request, message] of [
      [
        `UPDATE public.flows SET version=9007199254740991 WHERE id='${flow}';`,
        { ...update, expectedVersion: Number.MAX_SAFE_INTEGER },
        "EB_VERSION_OVERFLOW",
      ],
      [
        `UPDATE public.schedules SET version=9007199254740991 WHERE id='${schedule}';`,
        {
          ...update,
          patch: { schedules: [{ id: schedule, amount: 999, timing }] },
        },
        "EB_VERSION_OVERFLOW",
      ],
      [
        `UPDATE public.scope_revisions SET revision=9007199254740991 WHERE kind='budget' AND id='${budget}';`,
        update,
        "EB_REVISION_OVERFLOW",
      ],
    ] as const)
      expect(
        await run(
          reject(request, "numeric_value_out_of_range", message),
          `jsonb_build_object('name',(SELECT name FROM public.flows WHERE id='${flow}'),'receipts',(SELECT count(*) FROM public.mutation_receipts))`,
          1,
          seed + extra,
        ),
      ).toEqual({ name: "Synthetic flow", receipts: 0 });
    await database.sql(
      `BEGIN; ${fixture} ${seed} ${claims()} ${save(create)} ROLLBACK;`,
    );
    expect(
      await database.sql(
        "SELECT (SELECT count(*) FROM public.flows)+(SELECT count(*) FROM public.mutation_receipts)+(SELECT count(*) FROM public.scope_changes)",
      ),
    ).toBe("0");
  });
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
    it(`serializes ${isolation} duplicate aggregate creation and conflicting schedule updates`, async () => {
      const isolated = await DisposableDatabase.create();
      try {
        await isolated.sql(
          readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
        );
        const { manifest, sources } = readMigrations(process.cwd());
        await isolated.sql(migrationTransaction(manifest, "hosted", sources));
        await isolated.sql(fixture + seed);
        const race = (requests: unknown[]) =>
          synchronizedSql(
            isolated,
            isolation,
            requests.map((request) => ({
              prepare: `CREATE FUNCTION pg_temp.flow_write() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM public.fn_flow_mutate(${json(request)}); RETURN 'committed'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN raise_exception THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'conflict'; END IF; RAISE; WHEN deadlock_detected THEN RETURN 'deadlock'; END $test$; GRANT EXECUTE ON FUNCTION pg_temp.flow_write() TO authenticated;`,
              run: `${claims()} SELECT pg_temp.flow_write()`,
            })),
          );
        const request = {
          ...create,
          input: { ...create.input, schedules: [{ amount: 123, timing }] },
        };
        const creates = await race([request, request]);
        expect(creates.filter((v) => v === "committed")).toHaveLength(
          isolation === "READ COMMITTED" ? 2 : 1,
        );
        if (isolation === "REPEATABLE READ")
          expect(creates).toContain("stale-snapshot");
        expect(
          await isolated.sql("SELECT count(*) FROM public.schedules"),
        ).toBe("3");
        const results = await race(
          [111, 222].map((amount, i) => ({
            ...update,
            requestId: id(510 + i),
            patch: { schedules: [{ id: schedule, amount, timing }] },
          })),
        );
        expect(results.filter((v) => v === "committed")).toHaveLength(1);
        expect(results).toContain(
          isolation === "READ COMMITTED" ? "conflict" : "stale-snapshot",
        );
        expect(
          await isolated.sql(
            `SELECT version FROM public.flows WHERE id='${flow}'`,
          ),
        ).toBe("2");
        expect(
          await isolated.sql("SELECT count(*) FROM public.mutation_receipts"),
        ).toBe("2");
      } finally {
        await isolated.dispose();
      }
    });
    it(`orders ${isolation} schedule writes against membership revocation`, async () => {
      const isolated = await DisposableDatabase.create();
      try {
        await isolated.sql(
          readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
        );
        const { manifest, sources } = readMigrations(process.cwd());
        await isolated.sql(migrationTransaction(manifest, "hosted", sources));
        await isolated.sql(fixture + seed);
        const result = await synchronizedSql(isolated, isolation, [
          {
            prepare: `CREATE FUNCTION pg_temp.flow_write() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM public.fn_flow_mutate(${json({ ...update, patch: { schedules: [] } })}); RETURN 'committed'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN insufficient_privilege THEN IF SQLERRM='EB_DENIED' THEN RETURN 'denied'; END IF; RAISE; WHEN deadlock_detected THEN RETURN 'deadlock'; END $test$; GRANT EXECUTE ON FUNCTION pg_temp.flow_write() TO authenticated;`,
            run: `${claims(2)} SELECT pg_temp.flow_write()`,
          },
          {
            prepare: `CREATE FUNCTION pg_temp.flow_revoke() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}'; RETURN 'revoked'; EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; WHEN deadlock_detected THEN RETURN 'deadlock'; END $test$;`,
            run: "SELECT pg_temp.flow_revoke()",
          },
        ]);
        if (isolation === "READ COMMITTED") {
          expect(result[1]).toBe("revoked");
          expect(["committed", "denied"]).toContain(result[0]);
        } else
          expect([
            ["committed", "stale-snapshot"],
            ["stale-snapshot", "revoked"],
          ]).toContainEqual(result);
        expect(
          await isolated.sql("SELECT count(*) FROM public.schedules"),
        ).toBe(result[0] === "committed" ? "0" : "2");
        expect(
          await isolated.sql("SELECT count(*) FROM public.mutation_receipts"),
        ).toBe(result[0] === "committed" ? "1" : "0");
      } finally {
        await isolated.dispose();
      }
    });
  }
});

import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { flowMutationResultSchema } from "../../packages/core/src/flows.js";
import { matchesFlowReceipt } from "../../packages/core/src/flow-receipt.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
import { synchronizedSql } from "./database-race.js";

const seed = `INSERT INTO public.accounts(id,budget_id,name,balance,type) VALUES ('${id(90)}','${budget}','Synthetic account',385,'checking');
INSERT INTO public.categories(id,budget_id,name,type) VALUES ('${id(91)}','${budget}','Synthetic expense','expense');
INSERT INTO public.flows(id,budget_id,account_id,category_id,name,description,bank_description,sort_order)
 VALUES ('${id(30)}','${budget}','${id(90)}','${id(91)}','Synthetic first','Keep first','Hint one',1.1),
 ('${id(31)}','${budget}','${id(90)}','${id(91)}','Synthetic second',NULL,NULL,1.1),
 ('${id(32)}','${budget}','${id(90)}','${id(91)}','Synthetic third','','Hint three',1.100000000000000000000000000000000000000000000000000000000001);
INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,start_date,interval_every,month_days)
 VALUES ('${id(60)}','${budget}','${id(30)}',125,'monthly','2024-01-31',1,'{32}');`;
const request = {
  command: "flow.reorder",
  requestId: id(330),
  budgetId: budget,
  order: [32, 30, 31].map((n) => ({ flowId: id(n), expectedVersion: 1 })),
};
const save = (value: unknown = request) =>
  `SELECT set_config('synthetic.result',public.fn_flow_mutate(${json(value)})::text,true);`;
const reject = (
  value: unknown,
  condition = "raise_exception",
  message = "EB_VERSION_CONFLICT",
) => `DO $test$ BEGIN
 BEGIN PERFORM public.fn_flow_mutate(${json(value)}); EXCEPTION WHEN ${condition} THEN IF SQLERRM='${message}' THEN RETURN; END IF; RAISE; END;
 RAISE EXCEPTION 'Expected flow order rejection'; END $test$;`;
const last = (output: string): unknown =>
  JSON.parse(output.split("\n").at(-2) ?? "");
const unchanged = `jsonb_build_object('versions',(SELECT jsonb_agg(version ORDER BY id) FROM public.flows WHERE budget_id='${budget}'),
 'receipts',(SELECT count(*) FROM public.mutation_receipts),'events',(SELECT count(*) FROM public.scope_changes),'deliveries',(SELECT count(*) FROM public.change_delivery))`;

async function isolatedFixture() {
  const database = await DisposableDatabase.create();
  try {
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
    await database.sql(fixture + seed);
    return database;
  } catch (error) {
    await database.dispose();
    throw error;
  }
}

const raceCall = (value: unknown, actor: number) => ({
  prepare: `CREATE FUNCTION pg_temp.flow_order_attempt() RETURNS text LANGUAGE plpgsql AS $test$
    BEGIN PERFORM public.fn_flow_mutate(${json(value)}); RETURN 'committed';
    EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';
      WHEN raise_exception THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'conflict'; END IF; RAISE;
      WHEN insufficient_privilege THEN IF SQLERRM IN ('EB_DENIED','EB_UNAUTHENTICATED') THEN RETURN 'denied'; END IF; RAISE;
    END $test$; GRANT EXECUTE ON FUNCTION pg_temp.flow_order_attempt() TO authenticated;`,
  run: `${claims(actor)} SELECT pg_temp.flow_order_attempt()`,
});

describe("atomic complete flow ordering", () => {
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
    extra = "",
  ) =>
    last(
      await database.sql(
        `BEGIN; ${fixture} ${seed} ${extra} ${claims(actor)} ${body} RESET ROLE; SELECT to_jsonb(${query}); ROLLBACK;`,
      ),
    );

  it.each([1, 2, 4])(
    "allows writer %s to rebalance ties and exhausted precision without altering financial fields",
    async (actor) => {
      const result = flowMutationResultSchema.parse(
        await run(save(), undefined, actor),
      );
      expect(matchesFlowReceipt(request, result)).toBe(true);
      expect(
        result.entities.map(({ entity }) => [
          entity.id,
          entity.sortOrder,
          entity.version,
          entity.accountId,
        ]),
      ).toEqual([
        [id(32), "1", 2, id(90)],
        [id(30), "2", 2, id(90)],
        [id(31), "3", 2, id(90)],
      ]);
      expect(result.scopeRevision).toBe(1);
      expect(result.entities[0]?.entity).toMatchObject({
        name: "Synthetic third",
        description: "",
        bankDescription: "Hint three",
      });
      expect(result.entities[1]?.entity).toMatchObject({
        name: "Synthetic first",
        description: "Keep first",
        bankDescription: "Hint one",
      });
      expect(result.entities[2]?.entity).toMatchObject({
        name: "Synthetic second",
        description: null,
        bankDescription: null,
      });
    },
  );

  it("preserves complete definitions, resolved history, transaction identities and balances while emitting one revision", async () => {
    const preserved = `jsonb_build_object('flows',(SELECT jsonb_agg(to_jsonb(f)-ARRAY['sort_order','version','updated_at'] ORDER BY id) FROM public.flows f WHERE budget_id='${budget}'),
      'schedules',(SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM public.schedules s),
      'positions',(SELECT jsonb_agg(to_jsonb(p) ORDER BY schedule_id,position) FROM public.schedule_positions p),
      'history',(SELECT jsonb_agg(to_jsonb(h) ORDER BY id) FROM public.history h),
      'transactions',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.transactions t),
      'changes',(SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM public.occurrence_changes c),
      'accounts',(SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM public.accounts a))`;
    const timing = {
      kind: "monthly",
      startDate: "2024-01-31",
      endDate: null,
      startingPosition: 1,
      intervalEvery: 1,
      monthDays: [32],
    };
    const extra = `INSERT INTO public.occurrence_changes(id,budget_id,flow_id,schedule_id,position) VALUES('${id(70)}','${budget}','${id(30)}','${id(60)}',2);
      INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state)
        VALUES('${id(71)}','${budget}','${id(30)}','${id(60)}','${id(60)}',1,'2024-01-31',125,'manual','inert');
      INSERT INTO public.history(id,budget_id,flow_id,schedule_id,live_schedule_id,position,status,due_date,pay_on_date,name,amount,account_id,category_id,account_snapshot,category_snapshot,schedule_snapshot)
        VALUES('${id(72)}','${budget}','${id(30)}','${id(60)}','${id(60)}',1,'resolved','2024-01-31','2024-01-31','Synthetic history',-125,'${id(90)}','${id(91)}',
        ${json({ id: id(90), name: "Synthetic prior account", iconName: null, type: "checking" })},
        ${json({ id: id(91), name: "Synthetic prior expense", iconName: null, type: "expense", parent: null, paletteIndex: null })},
        ${json({ id: id(60), flowId: id(30), amount: 125, timing })});
      INSERT INTO public.schedule_positions(budget_id,schedule_id,position,state,history_id) VALUES('${budget}','${id(60)}',1,'resolved','${id(72)}');
      SELECT set_config('synthetic.before',(${preserved})::text,true);`;
    expect(
      await run(
        save(),
        `jsonb_build_object('preserved',current_setting('synthetic.before')::jsonb=${preserved},
      'revisions',(SELECT jsonb_agg(DISTINCT revision) FROM public.scope_changes),
      'ordinals',(SELECT jsonb_agg(ordinal ORDER BY ordinal) FROM public.scope_changes),
      'operations',(SELECT jsonb_agg(operation ORDER BY ordinal) FROM public.scope_changes),
      'deliveries',(SELECT count(*) FROM public.change_delivery),'receipts',(SELECT count(*) FROM public.mutation_receipts))`,
        2,
        extra,
      ),
    ).toEqual({
      preserved: true,
      revisions: [1],
      ordinals: [1, 2, 3],
      operations: ["upsert", "upsert", "upsert"],
      deliveries: 1,
      receipts: 1,
    });
    const receipt = flowMutationResultSchema.parse(
      await run(save(), undefined, 2, extra),
    );
    expect(receipt.entities[1]!.entity.schedules[0]).toMatchObject({
      id: id(60),
      version: 1,
      resolvedPositions: [1],
      amount: 125,
    });
  });

  it.each([3, 5, 6])(
    "denies non-writer %s before revealing the collection",
    async (actor) => {
      expect(
        await run(
          reject(
            request,
            "insufficient_privilege",
            actor === 3 ? "EB_MEMBERSHIP_REQUIRED" : "EB_DENIED",
          ),
          unchanged,
          actor,
        ),
      ).toEqual({ versions: [1, 1, 1], receipts: 0, events: 0, deliveries: 0 });
    },
  );

  it("rejects hostile input without accepting ranks, identity or duplicate flow entries", async () => {
    for (const value of [
      { ...request, actor: id(2) },
      { ...request, order: null },
      { ...request, order: [] },
      { ...request, order: [request.order[0], request.order[0]] },
      { ...request, order: [{ flowId: id(30), expectedVersion: 0 }] },
      { ...request, order: [{ flowId: id(30), expectedVersion: "1" }] },
      {
        ...request,
        order: [{ flowId: id(30), expectedVersion: 1, sortOrder: "5" }],
      },
      { ...request, order: [{ flowId: null, expectedVersion: 1 }] },
      {
        ...request,
        order: [
          { flowId: id(30), expectedVersion: Number.MAX_SAFE_INTEGER + 1 },
        ],
      },
    ])
      expect(
        await run(
          reject(value, "invalid_parameter_value", "EB_INVALID_INPUT"),
          unchanged,
        ),
      ).toEqual({ versions: [1, 1, 1], receipts: 0, events: 0, deliveries: 0 });
  });

  it("rejects missing, foreign and stale membership without partially changing rank", async () => {
    const extra = `INSERT INTO public.budgets(id,name,currency) VALUES('${id(21)}','Synthetic other budget','USD');
      INSERT INTO public.accounts(id,budget_id,name,type) VALUES('${id(92)}','${id(21)}','Synthetic foreign account','checking');
      INSERT INTO public.categories(id,budget_id,name,type) VALUES('${id(93)}','${id(21)}','Synthetic foreign category','expense');
      INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES('${id(39)}','${id(21)}','${id(92)}','${id(93)}','Synthetic foreign');`;
    for (const order of [
      request.order.slice(1),
      [...request.order, { flowId: id(39), expectedVersion: 1 }],
      [
        request.order[0],
        request.order[1],
        { flowId: id(39), expectedVersion: 1 },
      ],
      request.order.map((entry) => ({ ...entry, expectedVersion: 2 })),
    ]) {
      expect(
        await run(reject({ ...request, order }), unchanged, 1, extra),
      ).toEqual({ versions: [1, 1, 1], receipts: 0, events: 0, deliveries: 0 });
    }
  });

  it("returns the exact normalized receipt after later edits and rejects altered replay", async () => {
    const edit = {
      command: "flow.update",
      requestId: id(331),
      budgetId: budget,
      flowId: id(30),
      expectedVersion: 2,
      patch: { name: "Synthetic later edit" },
    };
    const replay = json(request).replaceAll(
      '"expectedVersion":1',
      '"expectedVersion":1.0',
    );
    expect(
      await run(
        `${save()} SELECT set_config('synthetic.first',current_setting('synthetic.result'),true);
      SELECT public.fn_flow_mutate(${json(edit)});
      SELECT set_config('synthetic.result',public.fn_flow_mutate(${replay})::text,true);
      ${reject({ ...request, order: [...request.order].reverse() }, "invalid_parameter_value", "EB_DUPLICATE_REQUEST_MISMATCH")}`,
        `jsonb_build_object('same',current_setting('synthetic.first')::jsonb=current_setting('synthetic.result')::jsonb,
      'versions',(SELECT jsonb_agg(version ORDER BY id) FROM public.flows),'receipts',(SELECT count(*) FROM public.mutation_receipts),'deliveries',(SELECT count(*) FROM public.change_delivery))`,
      ),
    ).toEqual({ same: true, versions: [3, 2, 2], receipts: 2, deliveries: 2 });
  });

  it("requires current writer authority when replaying a committed order", async () => {
    expect(
      await run(
        `${save()} RESET ROLE; UPDATE public.budget_access SET role='view' WHERE budget_id='${budget}' AND user_id='${id(2)}';
      ${claims(2)} ${reject(request, "insufficient_privilege", "EB_DENIED")}`,
        unchanged,
        2,
      ),
    ).toEqual({ versions: [2, 2, 2], receipts: 1, events: 3, deliveries: 1 });
  });

  it.each(["version", "revision"])(
    "rolls back the entire reorder on %s exhaustion",
    async (kind) => {
      const extra =
        kind === "version"
          ? `UPDATE public.flows SET version=9007199254740991 WHERE id='${id(31)}';`
          : `UPDATE public.scope_revisions SET revision=9007199254740991 WHERE kind='budget' AND id='${budget}';`;
      const value =
        kind === "version"
          ? {
              ...request,
              order: request.order.map((entry) => ({
                ...entry,
                expectedVersion:
                  entry.flowId === id(31) ? Number.MAX_SAFE_INTEGER : 1,
              })),
            }
          : request;
      expect(
        await run(
          reject(
            value,
            "numeric_value_out_of_range",
            kind === "version" ? "EB_VERSION_OVERFLOW" : "EB_REVISION_OVERFLOW",
          ),
          `jsonb_build_object('ranks',(SELECT jsonb_agg(trim_scale(sort_order)::text ORDER BY id) FROM public.flows),'receipts',(SELECT count(*) FROM public.mutation_receipts),'events',(SELECT count(*) FROM public.scope_changes),'deliveries',(SELECT count(*) FROM public.change_delivery))`,
          1,
          extra,
        ),
      ).toEqual({
        ranks: [
          "1.1",
          "1.1",
          "1.100000000000000000000000000000000000000000000000000000000001",
        ],
        receipts: 0,
        events: 0,
        deliveries: 0,
      });
    },
  );
});

for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
  it.each(["create", "edit", "reorder"] as const)(
    `serializes ${isolation} ordering against concurrent %s without losing either change`,
    async (operation) => {
      const database = await isolatedFixture();
      try {
        const other =
          operation === "create"
            ? {
                command: "flow.create",
                requestId: id(331),
                budgetId: budget,
                input: {
                  name: "Synthetic new flow",
                  accountId: id(90),
                  categoryId: id(91),
                },
              }
            : operation === "edit"
              ? {
                  command: "flow.update",
                  requestId: id(331),
                  budgetId: budget,
                  flowId: id(30),
                  expectedVersion: 1,
                  patch: { name: "Synthetic changed" },
                }
              : {
                  ...request,
                  requestId: id(331),
                  order: [...request.order].reverse(),
                };
        const outcomes = await synchronizedSql(database, isolation, [
          raceCall(request, 1),
          raceCall(other, 2),
        ]);
        if (isolation === "REPEATABLE READ")
          expect([
            ["committed", "stale-snapshot"],
            ["stale-snapshot", "committed"],
          ]).toContainEqual(outcomes);
        else if (operation === "create")
          expect([
            ["committed", "committed"],
            ["conflict", "committed"],
          ]).toContainEqual(outcomes);
        else
          expect([
            ["committed", "conflict"],
            ["conflict", "committed"],
          ]).toContainEqual(outcomes);
        const committed = outcomes.filter(
          (value) => value === "committed",
        ).length;
        expect(
          await database.sql("SELECT count(*) FROM public.mutation_receipts"),
        ).toBe(String(committed));
        expect(
          await database.sql("SELECT count(*) FROM public.change_delivery"),
        ).toBe(String(committed));
        expect(
          await database.sql(
            `SELECT name FROM public.flows WHERE id='${id(30)}'`,
          ),
        ).toBe(
          operation === "edit" && outcomes[1] === "committed"
            ? "Synthetic changed"
            : "Synthetic first",
        );
        expect(await database.sql("SELECT count(*) FROM public.flows")).toBe(
          operation === "create" && outcomes[1] === "committed" ? "4" : "3",
        );
        if (outcomes[0] === "committed") {
          const order = JSON.parse(
            await database.sql(
              `SELECT jsonb_agg(id ORDER BY sort_order,id) FROM public.flows WHERE id IN ('${id(30)}','${id(31)}','${id(32)}')`,
            ),
          );
          expect(order).toEqual([id(32), id(30), id(31)]);
          expect(
            await database.sql(
              `SELECT count(*) FROM public.flows WHERE id IN ('${id(30)}','${id(31)}','${id(32)}') AND version=2`,
            ),
          ).toBe("3");
        }
      } finally {
        await database.dispose();
      }
    },
  );
  it.each(["membership", "identity"] as const)(
    `orders ${isolation} flow reordering against %s revocation`,
    async (operation) => {
      const database = await isolatedFixture();
      try {
        const outcomes = await synchronizedSql(database, isolation, [
          raceCall(request, 2),
          {
            prepare: `CREATE FUNCTION pg_temp.revoke_order_writer() RETURNS text LANGUAGE plpgsql AS $test$
              BEGIN ${operation === "membership" ? `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}'` : `DELETE FROM auth.users WHERE id='${id(2)}'`}; RETURN 'revoked';
              EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot'; END $test$;`,
            run: "SELECT pg_temp.revoke_order_writer()",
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
        expect(
          await database.sql("SELECT count(*) FROM public.mutation_receipts"),
        ).toBe(outcomes[0] === "committed" ? "1" : "0");
        expect(
          await database.sql(
            `SELECT count(*) FROM public.flows WHERE version=${outcomes[0] === "committed" ? 2 : 1}`,
          ),
        ).toBe("3");
        expect(
          await database.sql("SELECT sum(balance) FROM public.accounts"),
        ).toBe("385");
      } finally {
        await database.dispose();
      }
    },
  );
}

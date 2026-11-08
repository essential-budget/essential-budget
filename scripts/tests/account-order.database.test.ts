import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { accountMutationResultSchema } from "../../packages/core/src/accounts.js";
import { matchesAccountReceipt } from "../../packages/core/src/account-receipt.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
import { synchronizedSql } from "./database-race.js";

const seed = `INSERT INTO public.accounts(id,budget_id,name,balance,type,description,icon_name,sort_order)
 VALUES ('${id(30)}','${budget}','Synthetic first',-125,'checking','Keep first','Landmark',1.1),
 ('${id(31)}','${budget}','Synthetic second',500,'savings',NULL,NULL,1.1),
 ('${id(32)}','${budget}','Synthetic third',10,'checking','','Wallet',1.100000000000000000000000000000000000000000000000000000000001);`;
const request = {
  command: "account.reorder",
  requestId: id(330),
  budgetId: budget,
  order: [32, 30, 31].map((n) => ({ accountId: id(n), expectedVersion: 1 })),
};
const save = (value: unknown = request) =>
  `SELECT set_config('synthetic.result',public.fn_account_mutate(${json(value)})::text,true);`;
const reject = (
  value: unknown,
  condition = "raise_exception",
  message = "EB_VERSION_CONFLICT",
) => `DO $test$ BEGIN
 BEGIN PERFORM public.fn_account_mutate(${json(value)}); EXCEPTION WHEN ${condition} THEN IF SQLERRM='${message}' THEN RETURN; END IF; RAISE; END;
 RAISE EXCEPTION 'Expected account order rejection'; END $test$;`;
const last = (output: string): unknown =>
  JSON.parse(output.split("\n").at(-2) ?? "");
const unchanged = `jsonb_build_object('versions',(SELECT jsonb_agg(version ORDER BY id) FROM public.accounts WHERE budget_id='${budget}'),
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
  prepare: `CREATE FUNCTION pg_temp.account_order_attempt() RETURNS text LANGUAGE plpgsql AS $test$
    BEGIN PERFORM public.fn_account_mutate(${json(value)}); RETURN 'committed';
    EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';
      WHEN raise_exception THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'conflict'; END IF; RAISE;
      WHEN insufficient_privilege THEN IF SQLERRM IN ('EB_DENIED','EB_UNAUTHENTICATED') THEN RETURN 'denied'; END IF; RAISE;
    END $test$; GRANT EXECUTE ON FUNCTION pg_temp.account_order_attempt() TO authenticated;`,
  run: `${claims(actor)} SELECT pg_temp.account_order_attempt()`,
});

describe("atomic complete account ordering", () => {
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
      const result = accountMutationResultSchema.parse(
        await run(save(), undefined, actor),
      );
      expect(matchesAccountReceipt(request, result)).toBe(true);
      expect(
        result.entities.map(({ entity }) => [
          entity.id,
          entity.sortOrder,
          entity.version,
          entity.balance,
          entity.lastModifiedBy,
        ]),
      ).toEqual([
        [id(32), "1", 2, 10, id(actor)],
        [id(30), "2", 2, -125, id(actor)],
        [id(31), "3", 2, 500, id(actor)],
      ]);
      expect(result.scopeRevision).toBe(1);
      expect(result.entities[0]?.entity).toMatchObject({
        name: "Synthetic third",
        description: "",
        iconName: "Wallet",
        type: "checking",
      });
      expect(result.entities[1]?.entity).toMatchObject({
        name: "Synthetic first",
        description: "Keep first",
        iconName: "Landmark",
      });
      expect(result.entities[2]?.entity).toMatchObject({
        name: "Synthetic second",
        description: null,
        iconName: null,
        type: "savings",
      });
    },
  );

  it("preserves bank links and created timestamps, and emits one minimal batch revision", async () => {
    const preserved = `(SELECT jsonb_agg(to_jsonb(a)-ARRAY['sort_order','version','updated_at','last_modified_by'] ORDER BY id) FROM public.accounts a WHERE budget_id='${budget}')`;
    const extra = `INSERT INTO public.bank_connections(id,budget_id,owner_user_id) VALUES('${id(40)}','${budget}','${id(1)}');
      INSERT INTO public.bank_accounts(id,budget_id,connection_id,external_id,name,currency) VALUES('${id(41)}','${budget}','${id(40)}','synthetic-bank','Synthetic bank','JPY');
      UPDATE public.accounts SET bank_account_id='${id(41)}' WHERE id='${id(30)}';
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

  it("rejects hostile input without accepting ranks, identity or duplicate account entries", async () => {
    for (const value of [
      { ...request, actor: id(2) },
      { ...request, order: null },
      { ...request, order: [] },
      { ...request, order: [request.order[0], request.order[0]] },
      { ...request, order: [{ accountId: id(30), expectedVersion: 0 }] },
      { ...request, order: [{ accountId: id(30), expectedVersion: "1" }] },
      {
        ...request,
        order: [{ accountId: id(30), expectedVersion: 1, sortOrder: "5" }],
      },
      { ...request, order: [{ accountId: null, expectedVersion: 1 }] },
      {
        ...request,
        order: [
          { accountId: id(30), expectedVersion: Number.MAX_SAFE_INTEGER + 1 },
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
      INSERT INTO public.accounts(id,budget_id,name,type) VALUES('${id(39)}','${id(21)}','Synthetic foreign','checking');`;
    for (const order of [
      request.order.slice(1),
      [...request.order, { accountId: id(39), expectedVersion: 1 }],
      [
        request.order[0],
        request.order[1],
        { accountId: id(39), expectedVersion: 1 },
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
      command: "account.update",
      requestId: id(331),
      budgetId: budget,
      accountId: id(30),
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
      SELECT public.fn_account_mutate(${json(edit)});
      SELECT set_config('synthetic.result',public.fn_account_mutate(${replay})::text,true);
      ${reject({ ...request, order: [...request.order].reverse() }, "invalid_parameter_value", "EB_DUPLICATE_REQUEST_MISMATCH")}`,
        `jsonb_build_object('same',current_setting('synthetic.first')::jsonb=current_setting('synthetic.result')::jsonb,
      'versions',(SELECT jsonb_agg(version ORDER BY id) FROM public.accounts),'receipts',(SELECT count(*) FROM public.mutation_receipts),'deliveries',(SELECT count(*) FROM public.change_delivery))`,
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
          ? `UPDATE public.accounts SET version=9007199254740991 WHERE id='${id(31)}';`
          : `UPDATE public.scope_revisions SET revision=9007199254740991 WHERE kind='budget' AND id='${budget}';`;
      const value =
        kind === "version"
          ? {
              ...request,
              order: request.order.map((entry) => ({
                ...entry,
                expectedVersion:
                  entry.accountId === id(31) ? Number.MAX_SAFE_INTEGER : 1,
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
          `jsonb_build_object('ranks',(SELECT jsonb_agg(trim_scale(sort_order)::text ORDER BY id) FROM public.accounts),'receipts',(SELECT count(*) FROM public.mutation_receipts),'events',(SELECT count(*) FROM public.scope_changes),'deliveries',(SELECT count(*) FROM public.change_delivery))`,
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
                command: "account.create",
                requestId: id(331),
                budgetId: budget,
                input: { name: "Synthetic new account", balance: 25 },
              }
            : operation === "edit"
              ? {
                  command: "account.adjustBalance",
                  requestId: id(331),
                  budgetId: budget,
                  accountId: id(30),
                  expectedVersion: 1,
                  input: { balance: 999 },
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
            `SELECT balance FROM public.accounts WHERE id='${id(30)}'`,
          ),
        ).toBe(
          operation === "edit" && outcomes[1] === "committed" ? "999" : "-125",
        );
        expect(await database.sql("SELECT count(*) FROM public.accounts")).toBe(
          operation === "create" && outcomes[1] === "committed" ? "4" : "3",
        );
        if (outcomes[0] === "committed") {
          const order = JSON.parse(
            await database.sql(
              `SELECT jsonb_agg(id ORDER BY sort_order,id) FROM public.accounts WHERE id IN ('${id(30)}','${id(31)}','${id(32)}')`,
            ),
          );
          expect(order).toEqual([id(32), id(30), id(31)]);
          expect(
            await database.sql(
              `SELECT count(*) FROM public.accounts WHERE id IN ('${id(30)}','${id(31)}','${id(32)}') AND version=2`,
            ),
          ).toBe("3");
        }
      } finally {
        await database.dispose();
      }
    },
  );
  it.each(["membership", "identity"] as const)(
    `orders ${isolation} account reordering against %s revocation`,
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
            `SELECT count(*) FROM public.accounts WHERE version=${outcomes[0] === "committed" ? 2 : 1}`,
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

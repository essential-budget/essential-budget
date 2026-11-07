import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { flowMutationResultSchema } from "../../packages/core/src/flows.js";
import { changeHintSchema } from "../../packages/core/src/changes.js";
import { matchesFlowReceipt } from "../../packages/core/src/flow-receipt.js";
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
import { synchronizedSql } from "./database-race.js";
import { seed as backupSeed, remember } from "./backup-snapshot-fixture.js";
import { captureStage, target } from "./portable-restore-fixture.js";
const request = {
  command: "flow.delete",
  requestId: id(9800),
  budgetId: budget,
  flowId: id(50),
  expectedVersion: 1,
  expectedScopeRevision: 0,
  replacement: { flowId: id(51), expectedVersion: 1 },
};
const save = (value: unknown = request) =>
  `SELECT set_config('synthetic.result',public.fn_flow_mutate(${json(value)})::text,true);`;
const reject = (
  value: unknown = request,
  code = "P0001",
  message = "EB_VERSION_CONFLICT",
) =>
  `DO $assert$ BEGIN BEGIN PERFORM public.fn_flow_mutate(${json(value)});EXCEPTION WHEN OTHERS THEN IF SQLSTATE='${code}' AND SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;RAISE EXCEPTION 'Expected flow deletion rejection';END $assert$;`;
const tables = [
  "accounts",
  "categories",
  "flows",
  "schedules",
  "occurrence_changes",
  "schedule_positions",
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
describe("atomic flow deletion and explicit product reassignment", () => {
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
    actor: number | null = 1,
    extra = "",
  ) {
    const result = await database.sql(
      `BEGIN;${fixture}${seed}${schedules}${dependencies}${relations}${references}${extra}${actor === null ? "SET LOCAL ROLE authenticated;" : claims(actor)}${body}RESET ROLE;SET CONSTRAINTS ALL IMMEDIATE;SELECT to_jsonb(${query});ROLLBACK;`,
    );
    return JSON.parse(result.split("\n").at(-2) ?? "") as unknown;
  }
  async function rollback(
    extra = "",
    value: unknown = request,
    code = "P0001",
    message = "EB_VERSION_CONFLICT",
    actor: number | null = 1,
  ) {
    expect(
      await run(
        reject(value, code, message),
        `${snapshot}=current_setting('synthetic.before')::jsonb`,
        actor,
        extra +
          `SELECT set_config('synthetic.before',(${snapshot})::text,true);`,
      ),
    ).toBe(true);
  }
  it.each([1, 2, 4])(
    "writer %s receives exactly one scoped deletion receipt",
    async (actor) => {
      const receipt = flowMutationResultSchema.parse(
        await run(save(), undefined, actor),
      );
      expect(receipt).toEqual({
        requestId: id(9800),
        scopeRevision: 1,
        entities: [],
        deleted: [{ kind: "flow", id: id(50), budgetId: budget, version: 2 }],
      });
      expect(matchesFlowReceipt(request, receipt)).toBe(true);
    },
  );
  it("deletes an empty flow without affecting its neighbors or inventing dependencies", async () => {
    const remove = { ...request, flowId: id(56), replacement: null };
    const result = await run(
      save(remove),
      `jsonb_build_object('receipt',current_setting('synthetic.result')::jsonb,'neighbors',(SELECT count(*) FROM public.flows),'schedules',(SELECT count(*) FROM public.schedules),'events',(SELECT count(*) FROM public.scope_changes),'payments',(SELECT count(*) FROM public.transactions),'history',(SELECT count(*) FROM public.history))`,
      1,
      `INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES('${id(56)}','${budget}','${id(30)}','${id(40)}','Synthetic empty');`,
    );
    expect(result).toEqual({
      receipt: {
        requestId: id(9800),
        entities: [],
        deleted: [{ kind: "flow", id: id(56), budgetId: budget, version: 2 }],
        scopeRevision: 1,
      },
      neighbors: 6,
      schedules: 9,
      events: 2,
      payments: 2,
      history: 4,
    });
  });
  it("removes only the target schedules, changes, markers and sync rules", async () => {
    expect(
      await run(
        save(),
        `jsonb_build_object('flows',(SELECT jsonb_agg(id ORDER BY id) FROM public.flows),'schedules',(SELECT jsonb_agg(id ORDER BY id) FROM public.schedules),'changes',(SELECT jsonb_agg(id ORDER BY id) FROM public.occurrence_changes),'positions',(SELECT count(*) FROM public.schedule_positions),'rules',(SELECT count(*) FROM public.receipt_sync_rules))`,
      ),
    ).toEqual({
      flows: [51, 52, 53, 54, 55].map(id),
      schedules: [61, 62, 63, 64, 65].map(id),
      changes: [72, 73, 75].map(id),
      positions: 0,
      rules: 0,
    });
  });
  it("moves only selected product mappings without altering the replacement aggregate", async () => {
    expect(
      await run(
        save(),
        `jsonb_build_object('mapping',(SELECT jsonb_build_array(flow_id,version,product_key,source,created_by) FROM public.product_mappings WHERE id='${id(240)}'),'replacement',eb_private.fn_flow_json('${budget}','${id(51)}')=current_setting('synthetic.replacement')::jsonb)`,
        1,
        `SELECT set_config('synthetic.replacement',eb_private.fn_flow_json('${budget}','${id(51)}')::text,true);`,
      ),
    ).toEqual({
      mapping: [id(51), 2, "synthetic-product", "manual", null],
      replacement: true,
    });
  });
  it("explicit no replacement removes mappings", async () => {
    expect(
      await run(
        save({ ...request, replacement: null }),
        `(SELECT count(*) FROM public.product_mappings)`,
      ),
    ).toBe(0);
  });
  it("preserves immutable history, financial contributions and source links", async () => {
    const preserved = `jsonb_build_object('accounts',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.accounts r),'history',(SELECT jsonb_agg(to_jsonb(r)-ARRAY['flow_id','live_schedule_id','change_id','version','updated_at'] ORDER BY id) FROM public.history r WHERE id IN ('${id(90)}','${id(91)}','${id(280)}','${id(281)}')),'payments',(SELECT jsonb_agg(to_jsonb(r)-ARRAY['flow_id','live_schedule_id','history_id','version','updated_at'] ORDER BY id) FROM public.transactions r),'receipts',(SELECT jsonb_agg(to_jsonb(r)-ARRAY['live_schedule_id','version','updated_at'] ORDER BY id) FROM public.receipts r),'postings',(SELECT jsonb_agg(to_jsonb(r)-ARRAY['flow_id','live_schedule_id','version','updated_at'] ORDER BY id) FROM public.receipt_postings r),'identities',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.source_identities r),'bank',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.bank_transactions r),'imports',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.import_batches r))`;
    expect(
      await run(
        save(),
        `${preserved}=current_setting('synthetic.preserved')::jsonb`,
        1,
        `SELECT set_config('synthetic.preserved',(${preserved})::text,true);`,
      ),
    ).toBe(true);
  });
  it("detaches live references with one version per changed row and retains archived keys", async () => {
    expect(
      await run(
        save(),
        `jsonb_build_object('history',(SELECT jsonb_agg(jsonb_build_array(id,flow_id,live_schedule_id,change_id,version,schedule_id,position) ORDER BY id) FROM public.history WHERE id IN ('${id(280)}','${id(281)}')),'transaction',(SELECT jsonb_build_array(flow_id,live_schedule_id,version,schedule_id,position) FROM public.transactions WHERE id='${id(80)}'),'receipt',(SELECT jsonb_build_array(live_schedule_id,version,schedule_id,position) FROM public.receipts WHERE id='${id(230)}'),'posting',(SELECT jsonb_build_array(flow_id,live_schedule_id,version,schedule_id,position) FROM public.receipt_postings WHERE id='${id(231)}'))`,
      ),
    ).toEqual({
      history: [
        [id(280), null, null, null, 2, id(66), 1],
        [id(281), null, null, null, 2, id(67), 1],
      ],
      transaction: [null, null, 2, id(60), 1],
      receipt: [null, 2, id(60), 1],
      posting: [null, null, 2, id(60), 1],
    });
  });
  it("preserves detached marker history without changing its version", async () => {
    const value = `(SELECT to_jsonb(h) FROM public.history h WHERE id='${id(280)}')`;
    expect(
      await run(
        save(),
        `${value}=current_setting('synthetic.history')::jsonb`,
        1,
        `UPDATE public.history SET flow_id=NULL,live_schedule_id=NULL WHERE id='${id(280)}';SELECT set_config('synthetic.history',(${value})::text,true);`,
      ),
    ).toBe(true);
  });
  it("detaches change-only history before removing its customization", async () => {
    expect(
      await run(
        save(),
        `(SELECT jsonb_build_array(change_id,version) FROM public.history WHERE id='${id(280)}')`,
        1,
        `INSERT INTO public.occurrence_changes(id,budget_id,flow_id,schedule_id,position,patch) VALUES('${id(76)}','${budget}','${id(50)}','${id(66)}',1,'{}');UPDATE public.history SET flow_id=NULL,live_schedule_id=NULL,change_id='${id(76)}' WHERE id='${id(280)}';`,
      ),
    ).toEqual([null, 2]);
  });
  it("records one revision, delivery and receipt with coherent versioned events", async () => {
    expect(
      await run(
        save(),
        `jsonb_build_object('revision',(SELECT revision FROM public.scope_revisions WHERE id='${budget}'),'deliveries',(SELECT count(*) FROM public.change_delivery),'receipts',(SELECT count(*) FROM public.mutation_receipts),'events',(SELECT jsonb_agg(jsonb_build_array(entity_kind,entity_id,entity_version,operation) ORDER BY entity_kind,entity_id) FROM public.scope_changes))`,
      ),
    ).toEqual({
      revision: 1,
      deliveries: 1,
      receipts: 1,
      events: [
        ["budget", id(20), 1, "invalidate"],
        ["flow", id(50), 2, "delete"],
        ["history", id(280), 2, "upsert"],
        ["history", id(281), 2, "upsert"],
        ["history", expect.stringMatching(/^[0-9a-f-]{36}$/), 1, "upsert"],
        ["occurrence-change", id(70), 2, "delete"],
        ["occurrence-change", id(71), 2, "delete"],
        ["transaction", id(80), 2, "upsert"],
      ],
    });
  });
  it("publishes only supported hints and includes complete budget invalidation", async () => {
    const hints = changeHintSchema
      .array()
      .parse(
        await run(
          save(),
          `(SELECT jsonb_agg(jsonb_build_object('entityKind',entity_kind,'entityId',entity_id,'entityVersion',entity_version,'scopeRevision',revision,'operation',operation,'requestId',request_id) ORDER BY ordinal) FROM public.scope_changes)`,
        ),
      );
    expect(hints).toHaveLength(8);
    expect(hints.at(-1)).toMatchObject({
      entityKind: "budget",
      entityId: budget,
      operation: "invalidate",
      scopeRevision: 1,
      requestId: id(9800),
    });
  });
  it("replays deletion without repeating effects after unrelated writes", async () => {
    expect(
      await run(
        save() +
          `SELECT set_config('synthetic.before',current_setting('synthetic.result'),true);SELECT public.fn_flow_mutate(${json({ command: "flow.update", requestId: id(9801), budgetId: budget, flowId: id(51), expectedVersion: 1, patch: { name: "Synthetic changed replacement" } })});` +
          save(),
        `current_setting('synthetic.before')=current_setting('synthetic.result') AND (SELECT count(*)=1 FROM public.mutation_receipts WHERE command='flow.delete')`,
      ),
    ).toBe(true);
  });
  it("rejects changed request identities and rechecks authority before replay", async () => {
    expect(
      await run(
        save() +
          reject(
            { ...request, replacement: null },
            "22023",
            "EB_DUPLICATE_REQUEST_MISMATCH",
          ),
        `(SELECT count(*) FROM public.mutation_receipts)`,
      ),
    ).toBe(1);
    for (const update of [
      "UPDATE public.budget_access SET role='view' WHERE user_id=",
      "DELETE FROM public.budget_access WHERE user_id=",
    ]) {
      expect(
        await run(
          save() +
            `RESET ROLE;${update}'${id(2)}';${claims(2)}` +
            reject(request, "42501", "EB_DENIED"),
          `(SELECT count(*) FROM public.mutation_receipts)`,
          2,
        ),
      ).toBe(1);
    }
  });
  it.each([5, 6])(
    "denies nonwriter %s and preserves every row",
    async (actor) => {
      await rollback("", request, "42501", "EB_DENIED", actor);
    },
  );
  it("requires a current session and instance membership", async () => {
    await rollback("", request, "42501", "EB_UNAUTHENTICATED", null);
    await rollback("", request, "42501", "EB_MEMBERSHIP_REQUIRED", 3);
    await rollback(
      `DELETE FROM auth.sessions WHERE user_id='${id(2)}';`,
      request,
      "42501",
      "EB_UNAUTHENTICATED",
      2,
    );
    await rollback(
      `DELETE FROM public.instance_members WHERE user_id='${id(2)}';`,
      request,
      "42501",
      "EB_MEMBERSHIP_REQUIRED",
      2,
    );
  });
  it("rejects stale root, scope and replacement reviews with complete rollback", async () => {
    for (const patch of [
      { expectedVersion: 2 },
      { expectedScopeRevision: 1 },
      { replacement: { flowId: id(51), expectedVersion: 2 } },
    ])
      await rollback("", { ...request, ...patch });
    await rollback(
      `UPDATE public.scope_revisions SET revision=1 WHERE id='${budget}';`,
    );
    await rollback(`UPDATE public.flows SET version=2 WHERE id='${id(50)}';`);
  });
  it("rejects missing, foreign and self replacements", async () => {
    await rollback("", { ...request, flowId: id(999) }, "42501", "EB_DENIED");
    await rollback("", { ...request, budgetId: id(999) }, "42501", "EB_DENIED");
    await rollback(
      "",
      { ...request, replacement: { flowId: id(999), expectedVersion: 1 } },
      "23503",
      "EB_FLOW_NOT_FOUND",
    );
    await rollback(
      "",
      { ...request, replacement: { flowId: id(50), expectedVersion: 1 } },
      "22023",
      "EB_INVALID_INPUT",
    );
    await rollback(
      `INSERT INTO public.budgets(id,name,currency) VALUES('${id(21)}','Synthetic foreign','JPY');INSERT INTO public.accounts(id,budget_id,name,type) VALUES('${id(34)}','${id(21)}','Synthetic foreign','checking');INSERT INTO public.categories(id,budget_id,name,type) VALUES('${id(42)}','${id(21)}','Synthetic foreign','expense');INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES('${id(57)}','${id(21)}','${id(34)}','${id(42)}','Synthetic foreign');`,
      { ...request, replacement: { flowId: id(57), expectedVersion: 1 } },
      "23503",
      "EB_FLOW_NOT_FOUND",
    );
  });
  it.each([
    { replacement: undefined },
    { replacement: {} },
    { replacement: { flowId: id(51), expectedVersion: 0 } },
    { replacement: { flowId: id(51), expectedVersion: 1, moveHistory: true } },
    { expectedScopeRevision: -1 },
    { expectedScopeRevision: 0.5 },
    { expectedScopeRevision: Number.MAX_SAFE_INTEGER + 1 },
    { expectedVersion: 0 },
    { actorId: id(1) },
    { affected: { schedules: 0 } },
    { flowId: null },
  ])("rejects malformed or client-derived command %j", async (patch) => {
    await rollback("", { ...request, ...patch }, "22023", "EB_INVALID_INPUT");
  });
  it.each([
    ["flows", 50],
    ["schedules", 60],
    ["occurrence_changes", 70],
    ["history", 280],
    ["transactions", 80],
    ["receipts", 230],
    ["receipt_postings", 231],
    ["product_mappings", 240],
    ["receipt_sync_rules", 241],
  ] as const)("refuses exhausted %s versions atomically", async (table, n) => {
    await rollback(
      `UPDATE public.${table} SET version=9007199254740991 WHERE id='${id(n)}';`,
      {
        ...request,
        ...(table === "flows"
          ? { expectedVersion: Number.MAX_SAFE_INTEGER }
          : {}),
      },
      "22003",
      "EB_VERSION_OVERFLOW",
    );
  });
  it("rolls back every change if the final revision cannot advance", async () => {
    await rollback(
      `UPDATE public.scope_revisions SET revision=9007199254740991 WHERE id='${budget}';`,
      { ...request, expectedScopeRevision: Number.MAX_SAFE_INTEGER },
      "22003",
      "EB_REVISION_OVERFLOW",
    );
  });
  it("does not increment the unchanged replacement", async () => {
    expect(
      await run(
        save({
          ...request,
          replacement: {
            flowId: id(51),
            expectedVersion: Number.MAX_SAFE_INTEGER,
          },
        }),
        `(SELECT version FROM public.flows WHERE id='${id(51)}')`,
        1,
        `UPDATE public.flows SET version=9007199254740991 WHERE id='${id(51)}';`,
      ),
    ).toBe(Number.MAX_SAFE_INTEGER);
  });
  it("refuses direct helper execution and table deletion", async () => {
    expect(
      await run(
        `DO $test$ BEGIN BEGIN PERFORM eb_private.fn_flow_delete(${json(request)},'${id(1)}');EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Private deletion callable';END $test$;DO $test$ BEGIN BEGIN DELETE FROM public.flows WHERE id='${id(50)}';EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Direct flow deletion allowed';END $test$;`,
        `(SELECT count(*) FROM public.flows)`,
      ),
    ).toBe(6);
  });
  it.each([false, true])(
    "restores preserved financial history with product reassignment=%s",
    async (reassign) => {
      const destination = `(eb_private.fn_portable_restore_key(${target},'budget',${json([budget])})->>0)::uuid`;
      expect(
        await run(
          save({
            ...request,
            replacement: reassign ? request.replacement : null,
          }) +
            `RESET ROLE;${backupSeed}UPDATE public.jobs SET input_revision=1 WHERE id='${id(80)}';${remember}${captureStage}
      SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);SELECT eb_private.fn_portable_restore_history_map(${target});SELECT eb_private.fn_portable_restore_actor_map(${target});
      DO $project$ DECLARE result jsonb;cursor_value bigint:=0;BEGIN FOR n IN 1..10 LOOP result:=eb_private.fn_portable_restore_project_step(${target},cursor_value);IF result->>'state'='projected' THEN RETURN;END IF;cursor_value:=(result->>'nextOffset')::bigint;END LOOP;RAISE EXCEPTION 'Synthetic projection did not finish';END $project$;
      SELECT eb_private.fn_portable_restore_materialize_graph(${target});`,
          `jsonb_build_object('balances',(SELECT jsonb_agg(balance ORDER BY name) FROM public.accounts WHERE budget_id=${destination}),
      'flows',(SELECT count(*) FROM public.flows WHERE budget_id=${destination}),
      'schedules',(SELECT count(*) FROM public.schedules WHERE budget_id=${destination}),
      'transactions',(SELECT count(*) FROM public.transactions WHERE budget_id=${destination}),
      'detachedPayments',(SELECT count(*) FROM public.transactions WHERE budget_id=${destination} AND flow_id IS NULL AND live_schedule_id IS NULL AND balance_state='applied'),
      'history',(SELECT jsonb_agg(jsonb_build_array(name,amount) ORDER BY name) FROM public.history WHERE budget_id=${destination}),
      'linked',(SELECT count(*) FROM public.receipt_postings p JOIN public.transactions t ON t.id=p.transaction_id WHERE p.budget_id=${destination} AND t.source_identity IS NOT NULL AND t.receipt_id=p.receipt_id),
      'mappings',(SELECT count(*) FROM public.product_mappings m JOIN public.flows f ON f.id=m.flow_id WHERE m.budget_id=${destination} AND f.name='Synthetic destination'))`,
          1,
          `UPDATE eb_private.budget_guards SET currency_locked=true WHERE budget_id='${budget}';`,
        ),
      ).toEqual({
        balances: [-125, 100, 0, 500],
        flows: 5,
        schedules: 5,
        transactions: 2,
        detachedPayments: 1,
        history: [
          ["Synthetic deleted event", -13],
          ["Synthetic detached history", -20],
          ["Synthetic override", -10],
          ["Synthetic resolved event", -12],
          ["Synthetic retained history", -10],
        ],
        linked: 1,
        mappings: reassign ? 1 : 0,
      });
    },
  );
  for (const isolation of ["READ COMMITTED", "REPEATABLE READ"] as const) {
    it.each([
      "duplicate",
      "target",
      "replacement",
      "occurrence",
      "payment",
      "revoke",
    ] as const)(`serializes ${isolation} deletion against %s`, async (kind) => {
      const isolated = await createDatabase();
      try {
        await isolated.sql(
          "BEGIN;" +
            fixture +
            seed +
            schedules +
            dependencies +
            relations +
            references +
            "COMMIT;",
        );
        const contender =
          kind === "duplicate"
            ? `PERFORM public.fn_flow_mutate(${json(request)});`
            : kind === "target" || kind === "replacement"
              ? `PERFORM public.fn_flow_mutate(${json({ command: "flow.update", requestId: id(9801), budgetId: budget, flowId: id(kind === "target" ? 50 : 51), expectedVersion: 1, patch: { name: "Synthetic concurrent name" } })});`
              : kind === "occurrence"
                ? `PERFORM public.fn_occurrence_mutate(${json({ command: "occurrence.update", requestId: id(9802), budgetId: budget, flowId: id(50), scheduleId: id(60), position: 1, expectedFlowVersion: 1, expectedVersion: 1, patch: { name: { operation: "set", value: "Synthetic concurrent occurrence" } } })});`
                : kind === "payment"
                  ? `PERFORM public.fn_transaction_mutate(${json({ command: "transaction.create", requestId: id(9803), budgetId: budget, flowId: id(50), scheduleId: id(68), position: 1, expectedFlowVersion: 1, input: { amount: 1, date: "2026-10-04" } })});`
                  : `DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}';`;
        const participant = (body: string, auth: boolean) => ({
          prepare: `CREATE FUNCTION pg_temp.flow_delete_race() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN ${body}RETURN 'committed';EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';WHEN raise_exception THEN IF SQLERRM='EB_VERSION_CONFLICT' THEN RETURN 'conflict';END IF;RAISE;WHEN insufficient_privilege THEN IF SQLERRM='EB_DENIED' THEN RETURN 'denied';END IF;RAISE;END $test$;GRANT EXECUTE ON FUNCTION pg_temp.flow_delete_race() TO authenticated;`,
          run: `${auth ? claims(2) : ""}SELECT pg_temp.flow_delete_race()`,
        });
        const outcomes = await synchronizedSql(isolated, isolation, [
          participant(`PERFORM public.fn_flow_mutate(${json(request)});`, true),
          participant(contender, kind !== "revoke"),
        ]);
        if (isolation === "REPEATABLE READ") {
          expect(
            outcomes.filter((value) => value === "committed"),
          ).toHaveLength(1);
          expect(outcomes).toContain("stale-snapshot");
        } else if (kind === "duplicate")
          expect(outcomes).toEqual(["committed", "committed"]);
        else if (kind === "replacement" || kind === "revoke") {
          expect(outcomes[1]).toBe("committed");
          expect([
            "committed",
            kind === "revoke" ? "denied" : "conflict",
          ]).toContain(outcomes[0]);
        } else {
          expect(
            outcomes.filter((value) => value === "committed"),
          ).toHaveLength(1);
          expect(["conflict", "denied"]).toContain(
            outcomes.find((value) => value !== "committed"),
          );
        }
        const removed =
          outcomes[0] === "committed" ||
          (kind === "duplicate" && outcomes[1] === "committed");
        expect(
          await isolated.sql(
            `SELECT count(*) FROM public.flows WHERE id='${id(50)}'`,
          ),
        ).toBe(removed ? "0" : "1");
        expect(
          await isolated.sql(
            "SELECT count(*) FROM public.mutation_receipts WHERE command='flow.delete'",
          ),
        ).toBe(removed ? "1" : "0");
        expect(
          await isolated.sql(
            `SELECT balance FROM public.accounts WHERE id='${id(30)}'`,
          ),
        ).toBe(
          kind === "payment" && outcomes[1] === "committed" ? "-126" : "-125",
        );
        await isolated.sql("SET CONSTRAINTS ALL IMMEDIATE;");
      } finally {
        await isolated.dispose();
      }
    });
  }
});

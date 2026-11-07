import { createAdapterScope } from "../../packages/platform/src/adapter-scope.js";
import { createDataAdapter } from "../../packages/platform/src/data-adapter.js";
import {
  createFlowCollection,
  type FlowCollection,
} from "../../packages/platform/src/flow-collection.js";
import { createBrowserFlowJournal } from "../../packages/platform/src/flow-journal.js";
import { memoryStorage } from "../../packages/platform/tests/restore-setup-fixture.js";
import { platformError } from "../../packages/core/src/errors.js";
import { flowCommandSchema } from "../../packages/core/src/flows.js";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { flowMutationResultSchema } from "../../packages/core/src/flows.js";
import { matchesFlowReceipt } from "../../packages/core/src/flow-receipt.js";
import { changeHintSchema } from "../../packages/core/src/changes.js";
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
    endDate: null,
    startingPosition: 1,
  },
}));
function command(removed = [60]) {
  return {
    command: "flow.update",
    requestId: id(9850),
    budgetId: budget,
    flowId: id(50),
    expectedVersion: 1,
    patch: {
      name: "Synthetic saved",
      schedules: definitions.filter((row) => !removed.map(id).includes(row.id)),
    },
    scheduleRemovals: {
      expectedScopeRevision: 0,
      schedules: removed.map((number) => ({
        scheduleId: id(number),
        expectedVersion: 1,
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
const financial = `jsonb_build_object(${["accounts", "categories", "source_identities", "bank_transactions", "import_batches", "product_mappings", "receipt_sync_rules", "history", "transactions", "receipts", "receipt_postings"].map((table) => `'${table}',(SELECT jsonb_agg(to_jsonb(r)-ARRAY['live_schedule_id','change_id','version','updated_at']${table === "transactions" ? "-ARRAY['history_id']" : ""} ORDER BY r.id) FROM public.${table} r${table === "history" ? ` WHERE id IN ('${id(90)}','${id(91)}','${id(280)}','${id(281)}')` : ""})`).join(",")})`;
const save = (value: unknown = request) =>
  `SELECT set_config('synthetic.result',public.fn_flow_mutate(${json(value)})::text,true);`;
const reject = (
  value: unknown,
  message = "EB_VERSION_CONFLICT",
  code = "P0001",
) =>
  `DO $assert$ BEGIN BEGIN PERFORM public.fn_flow_mutate(${json(value)});EXCEPTION WHEN OTHERS THEN IF SQLSTATE='${code}' AND SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;RAISE EXCEPTION 'Expected reviewed schedule removal rejection';END $assert$;`;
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
describe("atomic reviewed schedule removal in complete flow updates", () => {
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
    const output = await database.sql(
      `BEGIN;${rows}${extra}${actor === null ? "SET LOCAL ROLE authenticated;" : claims(actor)}${body}RESET ROLE;SET CONSTRAINTS ALL IMMEDIATE;SELECT to_jsonb(${query});ROLLBACK;`,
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
        actor,
        extra +
          `SELECT set_config('synthetic.before',(${snapshot})::text,true);`,
      ),
    ).toBe(true);
  }
  it.each([1, 2, 4])(
    "writer %s commits the complete retained aggregate and one revision",
    async (actor) => {
      const result = flowMutationResultSchema.parse(
        await run(save(), undefined, actor),
      );
      expect(matchesFlowReceipt(request, result)).toBe(true);
      expect(result.entities[0]?.entity).toMatchObject({
        id: id(50),
        name: "Synthetic saved",
        version: 2,
      });
      expect(result.entities[0]?.entity.schedules.map((row) => row.id)).toEqual(
        [66, 67, 68].map(id),
      );
      expect(
        result.entities[0]?.entity.schedules.every((row) => row.version === 1),
      ).toBe(true);
      expect(result.scopeRevision).toBe(1);
    },
  );
  it.each(
    [[60], [66], [67], [68], [60, 66, 67, 68]].map((removed) => ({ removed })),
  )(
    "preserves every financial value, history identity and flow mapping while removing $removed",
    async ({ removed }) => {
      expect(
        await run(
          save(command(removed)),
          `jsonb_build_object(
      'financial',current_setting('synthetic.financial')::jsonb=${financial},
      'archived',(SELECT count(*) FROM public.transactions t JOIN public.history h ON h.id=t.history_id WHERE t.id='${id(80)}' AND h.status='deleted' AND h.amount=-10 AND h.account_snapshot->>'id'='${id(30)}' AND h.category_snapshot->>'id'='${id(40)}'),
      'schedules',(SELECT count(*) FROM public.schedules WHERE flow_id='${id(50)}'),
      'flow',(SELECT count(*) FROM public.flows WHERE id='${id(50)}'),
      'receipts',(SELECT count(*) FROM public.mutation_receipts),
      'delivery',(SELECT count(*) FROM public.change_delivery))`,
          1,
          `SELECT set_config('synthetic.financial',(${financial})::text,true);`,
        ),
      ).toEqual({
        financial: true,
        archived: removed.includes(60) ? 1 : 0,
        schedules: 4 - removed.length,
        flow: 1,
        receipts: 1,
        delivery: 1,
      });
    },
  );
  it("preserves complete unrelated rows and exact metadata of retained schedules", async () => {
    const unchanged = `jsonb_build_object('flows',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.flows r WHERE id<>'${id(50)}'),
      'schedules',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.schedules r WHERE id<>'${id(60)}'),
      'changes',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.occurrence_changes r WHERE id<>'${id(70)}'),
      'history',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.history r WHERE id IN ('${id(90)}','${id(91)}','${id(280)}','${id(281)}')),
      'positions',(SELECT jsonb_agg(to_jsonb(r) ORDER BY schedule_id) FROM public.schedule_positions r),
      'transactions',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.transactions r WHERE id<>'${id(80)}'),
      'accounts',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.accounts r))`;
    expect(
      await run(
        save(),
        `current_setting('synthetic.unchanged')::jsonb=${unchanged}`,
        1,
        `SELECT set_config('synthetic.unchanged',(${unchanged})::text,true);`,
      ),
    ).toBe(true);
  });
  it("commits a new anonymous schedule with the reviewed removal in the same aggregate", async () => {
    const added = { amount: 9, timing: definitions[0]!.timing };
    const value = {
      ...request,
      patch: {
        ...request.patch,
        schedules: [...request.patch.schedules, added],
      },
    };
    const result = flowMutationResultSchema.parse(await run(save(value)));
    expect(matchesFlowReceipt(value, result)).toBe(true);
    const children = result.entities[0]!.entity.schedules;
    expect(children).toHaveLength(4);
    expect(children.some((child) => child.id === id(60))).toBe(false);
    expect(
      children.filter(
        (child) => !definitions.some((original) => original.id === child.id),
      ),
    ).toMatchObject([
      { amount: 9, version: 1, resolvedPositions: [], deletedPositions: [] },
    ]);
    expect(result.scopeRevision).toBe(1);
  });
  it("detaches only live references and increments each changed financial row once", async () => {
    expect(
      await run(
        save(),
        `jsonb_build_object(
      'transaction',(SELECT jsonb_build_array(flow_id,live_schedule_id,schedule_id,version,balance_state) FROM public.transactions WHERE id='${id(80)}'),
      'receipt',(SELECT jsonb_build_array(live_schedule_id,schedule_id,version) FROM public.receipts WHERE id='${id(230)}'),
      'posting',(SELECT jsonb_build_array(flow_id,live_schedule_id,schedule_id,version) FROM public.receipt_postings WHERE id='${id(231)}'))`,
      ),
    ).toEqual({
      transaction: [id(50), null, id(60), 2, "applied"],
      receipt: [null, id(60), 2],
      posting: [id(50), null, id(60), 2],
    });
  });
  it("retains already detached history and financial rows byte for byte", async () => {
    const detached = `UPDATE public.history SET flow_id=NULL,live_schedule_id=NULL WHERE id='${id(280)}';
      UPDATE public.transactions SET flow_id=NULL,live_schedule_id=NULL WHERE id='${id(80)}';
      UPDATE public.receipts SET live_schedule_id=NULL WHERE id='${id(230)}';
      UPDATE public.receipt_postings SET flow_id=NULL,live_schedule_id=NULL WHERE id='${id(231)}';`;
    const unchanged = `jsonb_build_object(${["history", "transactions", "receipts", "receipt_postings"].map((table) => `'${table}',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.${table} r)`).join(",")})`;
    expect(
      await run(
        save(command([60, 66])),
        `current_setting('synthetic.detached')::jsonb=${unchanged}`,
        1,
        detached +
          `SELECT set_config('synthetic.detached',(${unchanged})::text,true);`,
      ),
    ).toBe(true);
  });
  it("clears change-only historical links without replacing immutable identity or flow links", async () => {
    const setup = `INSERT INTO public.history(id,budget_id,flow_id,schedule_id,live_schedule_id,position,status,due_date,pay_on_date,name,amount,account_snapshot,category_snapshot,schedule_snapshot,change_id)
      SELECT '${id(282)}','${budget}',NULL,'${id(68)}',NULL,1,'resolved','2026-10-04','2026-10-04','Synthetic change-only history',-4,
      account_snapshot,category_snapshot,'{"id":"${id(68)}","flowId":"${id(50)}","amount":14,"timing":{"kind":"one-time","oneTimeDate":"2026-10-04","startingPosition":1,"endDate":null}}','${id(71)}'
      FROM public.history WHERE id='${id(90)}';`;
    expect(
      await run(
        save(command([68])),
        `(SELECT jsonb_build_array(flow_id,live_schedule_id,change_id,schedule_id,position,amount,version) FROM public.history WHERE id='${id(282)}')`,
        1,
        setup,
      ),
    ).toEqual([null, null, null, id(68), 1, -4, 2]);
  });
  it("publishes supported exact hints and one final flow aggregate with a budget refresh", async () => {
    const value = await run(
      save(command([60, 66])),
      `(SELECT jsonb_agg(jsonb_build_object('entityKind',entity_kind,'entityId',entity_id,'entityVersion',entity_version,'scopeRevision',revision,'operation',operation,'requestId',request_id) ORDER BY ordinal) FROM public.scope_changes)`,
    );
    const hints = changeHintSchema.array().parse(value);
    expect(hints).toEqual(
      [
        {
          entityKind: "history",
          entityId: id(280),
          entityVersion: 2,
          operation: "upsert",
        },
        {
          entityKind: "occurrence-change",
          entityId: id(70),
          entityVersion: 2,
          operation: "delete",
        },
        {
          entityKind: "transaction",
          entityId: id(80),
          entityVersion: 2,
          operation: "upsert",
        },
        {
          entityKind: "history",
          entityId: expect.stringMatching(/^[0-9a-f-]{36}$/),
          entityVersion: 1,
          operation: "upsert",
        },
        {
          entityKind: "flow",
          entityId: id(50),
          entityVersion: 2,
          operation: "upsert",
        },
        {
          entityKind: "budget",
          entityId: budget,
          entityVersion: 1,
          operation: "invalidate",
        },
      ].map((hint) => ({
        ...hint,
        scopeRevision: 1,
        requestId: request.requestId,
      })),
    );
  });
  it("replays one exact receipt after the removed schedule is gone", async () => {
    expect(
      await run(
        save() +
          `SELECT set_config('synthetic.first',current_setting('synthetic.result'),true);` +
          save(),
        `jsonb_build_object('same',current_setting('synthetic.first')=current_setting('synthetic.result'),'receipts',(SELECT count(*) FROM public.mutation_receipts),'version',(SELECT version FROM public.flows WHERE id='${id(50)}'))`,
      ),
    ).toEqual({ same: true, receipts: 1, version: 2 });
  });
  it("rejects reuse of the request identity for a different review", async () => {
    expect(
      await run(
        save() +
          reject(command([66]), "EB_DUPLICATE_REQUEST_MISMATCH", "22023"),
        `(SELECT count(*) FROM public.mutation_receipts)`,
      ),
    ).toBe(1);
  });
  it("rechecks current writer authority before replay", async () => {
    expect(
      await run(
        save() +
          `RESET ROLE;UPDATE public.budget_access SET role='view' WHERE user_id='${id(2)}' AND budget_id='${budget}';${claims(2)}` +
          reject(request, "EB_DENIED", "42501"),
        `(SELECT count(*) FROM public.mutation_receipts)`,
        2,
      ),
    ).toBe(1);
  });
  it.each([6, 5])(
    "refuses nonwriter %s without changing rows",
    async (actor) => {
      await rollback(request, "EB_DENIED", "42501", "", actor);
    },
  );
  it("requires current membership and authenticated session", async () => {
    await rollback(request, "EB_MEMBERSHIP_REQUIRED", "42501", "", 3);
    await rollback(request, "EB_UNAUTHENTICATED", "42501", "", null);
    await rollback(
      request,
      "EB_UNAUTHENTICATED",
      "42501",
      `DELETE FROM auth.sessions WHERE user_id='${id(2)}';`,
      2,
    );
  });
  it.each([
    { label: "root", value: { ...request, expectedVersion: 2 } },
    {
      label: "revision",
      value: {
        ...request,
        scheduleRemovals: {
          ...request.scheduleRemovals,
          expectedScopeRevision: 1,
        },
      },
    },
    {
      label: "child",
      value: {
        ...request,
        scheduleRemovals: {
          ...request.scheduleRemovals,
          schedules: [{ scheduleId: id(60), expectedVersion: 2 }],
        },
      },
    },
  ])("rolls back stale $label review", async ({ value }) => {
    await rollback(value);
  });
  it.each([61, 999])(
    "refuses missing or other-flow removal %s",
    async (number) => {
      await rollback(
        {
          ...request,
          scheduleRemovals: {
            ...request.scheduleRemovals,
            schedules: [{ scheduleId: id(number), expectedVersion: 1 }],
          },
        },
        "EB_SCHEDULE_NOT_FOUND",
        "23503",
      );
    },
  );
  it("refuses foreign-budget schedule identity even when the writer owns both budgets", async () => {
    const extra = `INSERT INTO public.budgets(id,name,currency) VALUES('${id(21)}','Synthetic foreign','JPY');INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${id(21)}','${id(1)}','owner');INSERT INTO public.accounts(id,budget_id,name,type) VALUES('${id(34)}','${id(21)}','Synthetic foreign','checking');INSERT INTO public.categories(id,budget_id,name,type) VALUES('${id(42)}','${id(21)}','Synthetic foreign','expense');INSERT INTO public.flows(id,budget_id,account_id,category_id,name) VALUES('${id(57)}','${id(21)}','${id(34)}','${id(42)}','Synthetic foreign');INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,one_time_date) VALUES('${id(79)}','${id(21)}','${id(57)}',10,'one-time','2026-10-01');`;
    await rollback(
      {
        ...request,
        scheduleRemovals: {
          ...request.scheduleRemovals,
          schedules: [{ scheduleId: id(79), expectedVersion: 1 }],
        },
      },
      "EB_SCHEDULE_NOT_FOUND",
      "23503",
      extra,
    );
  });
  it.each(
    [
      null,
      {},
      [],
      { ...request, scheduleRemovals: null },
      { ...request, scheduleRemovals: {} },
      {
        ...request,
        scheduleRemovals: { ...request.scheduleRemovals, schedules: [] },
      },
      {
        ...request,
        scheduleRemovals: {
          ...request.scheduleRemovals,
          schedules: [
            ...request.scheduleRemovals.schedules,
            ...request.scheduleRemovals.schedules,
          ],
        },
      },
      {
        ...request,
        scheduleRemovals: {
          ...request.scheduleRemovals,
          schedules: [{ scheduleId: id(66), expectedVersion: 1 }],
        },
      },
      {
        ...request,
        scheduleRemovals: {
          ...request.scheduleRemovals,
          schedules: [{ scheduleId: "invalid", expectedVersion: 1 }],
        },
      },
      {
        ...request,
        scheduleRemovals: {
          ...request.scheduleRemovals,
          schedules: [{ scheduleId: id(60), expectedVersion: 1.5 }],
        },
      },
      {
        ...request,
        scheduleRemovals: {
          ...request.scheduleRemovals,
          schedules: [{ scheduleId: id(60), expectedVersion: 1, amount: 0 }],
        },
      },
      {
        ...request,
        scheduleRemovals: {
          ...request.scheduleRemovals,
          expectedScopeRevision: -1,
        },
      },
      {
        ...request,
        scheduleRemovals: {
          ...request.scheduleRemovals,
          expectedScopeRevision: Number.MAX_SAFE_INTEGER + 1,
        },
      },
      {
        ...request,
        scheduleRemovals: { ...request.scheduleRemovals, actorId: id(1) },
      },
      { ...request, patch: { name: "Synthetic only metadata" } },
    ].map((value) => ({ value })),
  )("rejects malformed or overlapping review $value", async ({ value }) => {
    await rollback(value, "EB_INVALID_INPUT", "22023");
  });
  it("retains unreviewed dependency refusal and rolls back a later unreviewed removal", async () => {
    const { scheduleRemovals: omitted, ...ordinary } = request;
    expect(omitted.schedules).toHaveLength(1);
    await rollback(ordinary, "EB_DEPENDENCY_CONFLICT", "23503");
    await rollback(
      {
        ...request,
        patch: {
          ...request.patch,
          schedules: definitions.filter(
            (row) => ![id(60), id(66)].includes(row.id),
          ),
        },
      },
      "EB_DEPENDENCY_CONFLICT",
      "23503",
    );
  });
  it("rolls back cleanup when a retained child later fails validation", async () => {
    await rollback(
      {
        ...request,
        patch: {
          ...request.patch,
          schedules: [
            ...request.patch.schedules,
            { ...definitions[0]!, id: id(61) },
          ],
        },
      },
      "EB_SCHEDULE_NOT_FOUND",
      "23503",
    );
    await rollback(
      {
        ...request,
        patch: {
          ...request.patch,
          schedules: request.patch.schedules.map((row) => ({
            ...row,
            amount: 99,
          })),
        },
      },
      "EB_DEPENDENCY_CONFLICT",
      "23503",
    );
  });
  it("keeps financial metadata checks ahead of reviewed cleanup", async () => {
    const all = command([60, 66, 67, 68]);
    await rollback(
      { ...all, patch: { ...all.patch, accountId: id(33) } },
      "EB_DEPENDENCY_CONFLICT",
      "23503",
    );
  });
  it.each([
    { table: "flows", number: 50 },
    { table: "schedules", number: 60 },
    { table: "occurrence_changes", number: 70 },
    { table: "transactions", number: 80 },
    { table: "receipts", number: 230 },
    { table: "receipt_postings", number: 231 },
    { table: "history", number: 280 },
  ])("rolls back exhausted $table version", async ({ table, number }) => {
    const value = command([60, 66]);
    if (table === "flows") value.expectedVersion = Number.MAX_SAFE_INTEGER;
    if (table === "schedules")
      value.scheduleRemovals.schedules[0]!.expectedVersion =
        Number.MAX_SAFE_INTEGER;
    await rollback(
      value,
      "EB_VERSION_OVERFLOW",
      "22003",
      `UPDATE public.${table} SET version=9007199254740991 WHERE id='${id(number)}';`,
    );
  });
  it("rolls back exhausted scope revision after preparing the complete removal", async () => {
    await rollback(
      {
        ...request,
        scheduleRemovals: {
          ...request.scheduleRemovals,
          expectedScopeRevision: Number.MAX_SAFE_INTEGER,
        },
      },
      "EB_REVISION_OVERFLOW",
      "22003",
      `UPDATE public.scope_revisions SET revision=9007199254740991 WHERE kind='budget' AND id='${budget}';`,
    );
  });
  it("refuses direct helper execution and direct schedule deletion", async () => {
    expect(
      await run(
        `DO $test$ BEGIN BEGIN PERFORM eb_private.fn_flow_schedule_remove('${budget}','${id(50)}',${json(request.scheduleRemovals)},now());EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Private removal callable';END $test$;DO $test$ BEGIN BEGIN DELETE FROM public.schedules WHERE id='${id(60)}';EXCEPTION WHEN insufficient_privilege THEN RETURN;END;RAISE EXCEPTION 'Direct schedule deletion allowed';END $test$;`,
        `(SELECT count(*) FROM public.schedules)`,
      ),
    ).toBe(9);
  });
  it("restores the surviving flow with preserved financial and historical links", async () => {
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
      'linked',(SELECT count(*) FROM public.receipt_postings p JOIN public.transactions t ON t.id=p.transaction_id WHERE p.budget_id=${destination} AND t.source_identity IS NOT NULL AND t.receipt_id=p.receipt_id AND t.flow_id=p.flow_id),
      'mappings',(SELECT count(*) FROM public.product_mappings m JOIN public.flows f ON f.id=m.flow_id WHERE m.budget_id=${destination} AND f.name='Synthetic saved'))`,
        1,
        `UPDATE eb_private.budget_guards SET currency_locked=true WHERE budget_id='${budget}';`,
      ),
    ).toEqual({
      balances: [-125, 100, 0, 500],
      flows: 6,
      schedules: 5,
      transactions: 2,
      detachedPayments: 1,
      history: 5,
      historyFlowLinks: 3,
      linked: 1,
      mappings: 1,
    });
  });
  it("recovers an actually committed removal through the adapter and durable journal after a lost reply", async () => {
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
      ).toEqual([66, 67, 68].map(id));
      await second.retry(request.requestId);
      expect(commands).toEqual([reviewed, reviewed]);
      expect(journal().read()).toEqual([]);
      const output = await isolated.sql(
        `SELECT jsonb_build_object('receipts',(SELECT count(*) FROM public.mutation_receipts),'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'),'flowVersion',(SELECT version FROM public.flows WHERE id='${id(50)}'),'linked',(SELECT count(*) FROM public.receipt_postings p JOIN public.transactions t ON t.id=p.transaction_id WHERE t.source_identity IS NOT NULL AND p.receipt_id=t.receipt_id AND t.flow_id=p.flow_id));`,
      );
      expect(JSON.parse(output)).toEqual({
        receipts: 1,
        revision: 1,
        flowVersion: 2,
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
      `serializes ${isolation} removal against %s changes`,
      async (kind) => {
        const db = await createDatabase();
        try {
          await db.sql("BEGIN;" + rows + "COMMIT;");
          const removal = command([60, 68]);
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
            participant(`PERFORM public.fn_flow_mutate(${json(removal)});`, 1),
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
          const removed = outcomes[0] === "committed";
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
            schedules: removed ? 2 : 4,
            transactions: paid ? 3 : 2,
            balance: paid ? -126 : -125,
            rootVersion: removed || kind !== "unrelated" ? 2 : 1,
          });
        } finally {
          await db.dispose();
        }
      },
    );
  }
  it.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
    "serializes %s reviewed writers so only one cleanup and receipt commit",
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
          `SELECT jsonb_build_object('receipts',(SELECT count(*) FROM public.mutation_receipts),'version',(SELECT version FROM public.flows WHERE id='${id(50)}'),'schedules',(SELECT count(*) FROM public.schedules WHERE flow_id='${id(50)}'));`,
        );
        expect(JSON.parse(output)).toEqual({
          receipts: 1,
          version: 2,
          schedules: 3,
        });
      } finally {
        await db.dispose();
      }
    },
  );
});

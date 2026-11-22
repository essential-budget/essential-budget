import { createAdapterScope } from "../../packages/platform/src/adapter-scope.js";
import { createDataAdapter } from "../../packages/platform/src/data-adapter.js";
import {
  createFlowCollection,
  type FlowCollection,
} from "../../packages/platform/src/flow-collection.js";
import { createBrowserFlowJournal } from "../../packages/platform/src/flow-journal.js";
import { memoryStorage } from "../../packages/platform/tests/restore-setup-fixture.js";
import { platformError } from "../../packages/core/src/errors.js";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  flowCommandSchema,
  flowMutationResultSchema,
} from "../../packages/core/src/flows.js";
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
import { seed as backupSeed, remember } from "./backup-snapshot-fixture.js";
import { captureStage, target } from "./portable-restore-fixture.js";
import { synchronizedSql } from "./database-race.js";

const proposed = {
  kind: "monthly",
  startDate: "2026-10-01",
  intervalEvery: 1,
  monthDays: [1],
  startingPosition: 1,
  endDate: null,
};
const definitions = [60, 66, 67, 68].map((number) => ({
  id: id(number),
  amount: number === 60 ? 10 : number - 54,
  timing: {
    kind: "one-time",
    oneTimeDate: `2026-10-0${number === 60 ? 1 : number - 64}`,
    startingPosition: 1,
    endDate: null,
  },
}));
function command(targets = [60]) {
  return {
    command: "flow.update",
    requestId: id(9900),
    budgetId: budget,
    flowId: id(50),
    expectedVersion: 1,
    patch: {
      name: "Synthetic updated",
      schedules: definitions.map((entry) =>
        targets.map(id).includes(entry.id)
          ? { ...entry, timing: proposed }
          : entry,
      ),
    },
    scheduleTimings: {
      expectedScopeRevision: 0,
      schedules: targets.map((number) => ({
        scheduleId: id(number),
        expectedVersion: 1,
        timing: proposed,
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
  "schedule_positions",
  "occurrence_changes",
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
const financial = `jsonb_build_object(${["accounts", "categories", "source_identities", "bank_transactions", "import_batches", "product_mappings", "receipt_sync_rules"].map((table) => `'${table}',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.${table} r)`).join(",")},'history',(SELECT jsonb_agg(to_jsonb(h)-ARRAY['live_schedule_id','change_id','version','updated_at'] ORDER BY id) FROM public.history h WHERE id IN ('${id(90)}','${id(91)}','${id(280)}','${id(281)}')))`;
const save = (value: unknown = request) =>
  `SELECT set_config('synthetic.result',public.fn_flow_mutate(${json(value)})::text,true);`;
const reject = (
  value: unknown,
  message = "EB_VERSION_CONFLICT",
  code = "P0001",
) =>
  `DO $test$ BEGIN BEGIN PERFORM public.fn_flow_mutate(${json(value)});EXCEPTION WHEN OTHERS THEN IF SQLSTATE='${code}' AND SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;RAISE EXCEPTION 'Expected timing operation refusal';END $test$;`;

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
describe("atomic reviewed schedule timing", () => {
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
    extra = "",
    actor: number | null = 1,
  ) {
    const output = await database.sql(
      `BEGIN;${rows}${extra}SELECT set_config('synthetic.before',(${snapshot})::text,true);SELECT set_config('synthetic.financial',(${financial})::text,true);${actor === null ? "SET LOCAL ROLE authenticated;" : claims(actor)}${body}RESET ROLE;SET CONSTRAINTS ALL IMMEDIATE;SELECT to_jsonb(${query});ROLLBACK;`,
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
        extra,
        actor,
      ),
    ).toBe(true);
  }
  it.each([1, 2, 4])(
    "writer %s preserves recorded keys in the exact committed aggregate",
    async (actor) => {
      const result = flowMutationResultSchema.parse(
        await run(save(), undefined, "", actor),
      );
      expect(matchesFlowReceipt(request, result)).toBe(true);
      expect(result.scopeRevision).toBe(1);
      expect(result.entities[0]?.entity).toMatchObject({
        id: id(50),
        name: "Synthetic updated",
        version: 2,
      });
      expect(
        result.entities[0]?.entity.schedules.find(
          (entry) => entry.id === id(60),
        ),
      ).toMatchObject({
        kind: "monthly",
        version: 2,
        deletedPositions: [1],
        resolvedPositions: [],
      });
      expect(
        result.entities[0]?.entity.schedules
          .filter((entry) => entry.id !== id(60))
          .every((entry) => entry.version === 1),
      ).toBe(true);
    },
  );
  it.each([[60], [66], [67], [68], [60, 66, 67, 68]])(
    "preserves financial values and immutable history for targets %s",
    async (...targets) => {
      const selected = targets as number[];
      expect(
        await run(
          save(command(selected)),
          `jsonb_build_object('financial',current_setting('synthetic.financial')::jsonb=${financial},'oldGuards',(SELECT count(*) FROM public.schedule_positions WHERE schedule_id IN ('${id(66)}','${id(67)}')),'newArchives',(SELECT count(*) FROM public.history WHERE schedule_id='${id(60)}'),'scope',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'))`,
        ),
      ).toEqual({
        financial: true,
        oldGuards: 2,
        newArchives: selected.includes(60) ? 1 : 0,
        scope: 1,
      });
    },
  );
  it("archives imported partial payments once with original context and preserves source/receipt association", async () => {
    expect(
      await run(
        save() + save(),
        `jsonb_build_object(
      'archive',(SELECT jsonb_build_array(h.name,h.amount,h.budgeted_amount,h.status,h.due_date,h.live_schedule_id,h.version) FROM public.history h WHERE h.schedule_id='${id(60)}'),
      'payment',(SELECT jsonb_build_array(amount,balance_state,source,source_identity,receipt_id,live_schedule_id,version,history_id IS NOT NULL) FROM public.transactions WHERE id='${id(80)}'),
      'receipt',(SELECT jsonb_build_array(schedule_id,position,live_schedule_id,matched_bank_transaction_id,version) FROM public.receipts WHERE id='${id(230)}'),
      'post',(SELECT jsonb_build_array(schedule_id,position,transaction_id,amount,state,live_schedule_id,version) FROM public.receipt_postings WHERE id='${id(231)}'),
      'changes',(SELECT count(*) FROM public.occurrence_changes WHERE schedule_id='${id(60)}'),
      'deliveries',(SELECT count(*) FROM public.change_delivery WHERE revision=1),
      'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE request_id='${id(9900)}'),
      'hints',(SELECT count(*) FROM public.scope_changes WHERE entity_kind='history' AND revision=1))`,
      ),
    ).toEqual({
      archive: [
        "Synthetic override",
        -10,
        10,
        "deleted",
        "2026-10-01",
        null,
        1,
      ],
      payment: [
        10,
        "applied",
        "bank-reconciled",
        id(220),
        id(230),
        null,
        2,
        true,
      ],
      receipt: [id(60), 1, null, id(221), 2],
      post: [id(60), 1, id(80), 10, "applied", null, 2],
      changes: 0,
      deliveries: 1,
      receipts: 1,
      hints: 1,
    });
  });
  it("keeps closed keys closed after a reset is reversed without recreating archives", async () => {
    const restore = {
      ...request,
      requestId: id(9901),
      expectedVersion: 2,
      patch: { schedules: definitions },
      scheduleTimings: {
        expectedScopeRevision: 1,
        schedules: [
          {
            scheduleId: id(60),
            expectedVersion: 2,
            timing: definitions[0]!.timing,
          },
        ],
      },
    };
    expect(
      await run(
        save() +
          save(restore) +
          `DO $test$ BEGIN BEGIN PERFORM public.fn_transaction_mutate(${json({ command: "transaction.create", requestId: id(9902), budgetId: budget, flowId: id(50), scheduleId: id(60), position: 1, expectedFlowVersion: 3, input: { date: "2026-10-01", amount: 1, description: null } })});EXCEPTION WHEN foreign_key_violation THEN IF SQLERRM='EB_OCCURRENCE_CLOSED' THEN RETURN;END IF;RAISE;END;RAISE EXCEPTION 'Archived position reopened';END $test$;`,
        `jsonb_build_object('guards',(SELECT jsonb_agg(jsonb_build_array(position,state) ORDER BY position) FROM public.schedule_positions WHERE schedule_id='${id(60)}'),'archives',(SELECT count(*) FROM public.history WHERE schedule_id='${id(60)}'),'version',(SELECT version FROM public.schedules WHERE id='${id(60)}'),'financial',current_setting('synthetic.financial')::jsonb=${financial})`,
      ),
    ).toEqual({
      guards: [[1, "deleted"]],
      archives: 1,
      version: 3,
      financial: true,
    });
  });
  it("composes disjoint removals, retained timing changes, additions and root edits in one receipt", async () => {
    const mixed = {
      ...command([60, 66]),
      patch: {
        name: "Synthetic mixed",
        schedules: [
          ...command([60, 66]).patch.schedules.filter(
            (entry) => entry.id !== id(67),
          ),
          { amount: 9, timing: proposed },
        ],
      },
      scheduleRemovals: {
        expectedScopeRevision: 0,
        schedules: [{ scheduleId: id(67), expectedVersion: 1 }],
      },
    };
    const result = flowMutationResultSchema.parse(await run(save(mixed)));
    expect(matchesFlowReceipt(mixed, result)).toBe(true);
    expect(result.scopeRevision).toBe(1);
    expect(result.entities[0]?.entity.schedules).toHaveLength(4);
    expect(
      result.entities[0]?.entity.schedules.some((entry) => entry.id === id(67)),
    ).toBe(false);
  });
  it("adds missing historical guards without changing or reattaching a detached snapshot", async () => {
    const next = { ...definitions[1]!.timing, endDate: "2026-12-31" };
    const value = {
      ...command([66]),
      patch: {
        schedules: definitions.map((entry) =>
          entry.id === id(66) ? { ...entry, timing: next } : entry,
        ),
      },
      scheduleTimings: {
        expectedScopeRevision: 0,
        schedules: [{ scheduleId: id(66), expectedVersion: 1, timing: next }],
      },
    };
    expect(
      await run(
        save(value),
        `jsonb_build_object('history',(SELECT jsonb_build_array(live_schedule_id,flow_id,version) FROM public.history WHERE id='${id(280)}'),'guard',(SELECT jsonb_build_array(position,state,history_id) FROM public.schedule_positions WHERE schedule_id='${id(66)}'))`,
        `DELETE FROM public.schedule_positions WHERE schedule_id='${id(66)}';UPDATE public.history SET live_schedule_id=NULL,flow_id=NULL WHERE id='${id(280)}';`,
      ),
    ).toEqual({ history: [null, null, 1], guard: [1, "resolved", id(280)] });
  });
  it.each([3, 5, 6])(
    "refuses nonwriting actor %s without effects",
    async (actor) => {
      await rollback(
        request,
        actor === 3 ? "EB_MEMBERSHIP_REQUIRED" : "EB_DENIED",
        "42501",
        "",
        actor,
      );
    },
  );
  it("requires current membership, a session and authority even on replay", async () => {
    await rollback(request, "EB_UNAUTHENTICATED", "42501", "", null);
    await rollback(
      request,
      "EB_MEMBERSHIP_REQUIRED",
      "42501",
      `DELETE FROM public.instance_members WHERE user_id='${id(2)}';`,
      2,
    );
    await rollback(
      request,
      "EB_UNAUTHENTICATED",
      "42501",
      `DELETE FROM auth.sessions WHERE user_id='${id(2)}';`,
      2,
    );
    await run(
      save() +
        `RESET ROLE;DELETE FROM public.budget_access WHERE user_id='${id(1)}';${claims()}` +
        reject(request, "EB_DENIED", "42501"),
    );
  });
  it("requires exact current root, child and scope versions", async () => {
    await rollback({ ...request, expectedVersion: 2 });
    await rollback({
      ...request,
      scheduleTimings: { ...request.scheduleTimings, expectedScopeRevision: 1 },
    });
    await rollback({
      ...request,
      scheduleTimings: {
        ...request.scheduleTimings,
        schedules: [
          { ...request.scheduleTimings.schedules[0], expectedVersion: 2 },
        ],
      },
    });
  });
  it("refuses missing or foreign retained targets", async () => {
    for (const number of [61, 999]) {
      await rollback(
        {
          ...request,
          patch: {
            schedules: [
              ...definitions,
              { id: id(number), amount: 1, timing: proposed },
            ],
          },
          scheduleTimings: {
            expectedScopeRevision: 0,
            schedules: [
              { scheduleId: id(number), expectedVersion: 1, timing: proposed },
            ],
          },
        },
        "EB_SCHEDULE_NOT_FOUND",
        "23503",
      );
    }
  });
  it("refuses unreviewed edits and cannot use review to bypass dependent amounts or siblings", async () => {
    const { scheduleTimings, ...unreviewed } = request;
    await rollback(unreviewed, "EB_DEPENDENCY_CONFLICT", "23503");
    for (const target of [60, 68]) {
      const reviewed = command([target]);
      await rollback(
        {
          ...reviewed,
          patch: {
            schedules: reviewed.patch.schedules.map((entry) =>
              entry.id === id(target) ? { ...entry, amount: 99 } : entry,
            ),
          },
        },
        "EB_DEPENDENCY_CONFLICT",
        "23503",
      );
    }
    await rollback(
      {
        ...request,
        patch: {
          schedules: request.patch.schedules.map((entry) =>
            entry.id === id(66) ? { ...entry, timing: proposed } : entry,
          ),
        },
      },
      "EB_DEPENDENCY_CONFLICT",
      "23503",
    );
    await rollback(
      {
        ...request,
        patch: {
          schedules: request.patch.schedules.filter(
            (entry) => entry.id !== id(66),
          ),
        },
      },
      "EB_DEPENDENCY_CONFLICT",
      "23503",
    );
    await rollback(
      { ...request, patch: { ...request.patch, accountId: id(31) } },
      "EB_DEPENDENCY_CONFLICT",
      "23503",
    );
    expect(scheduleTimings.schedules).toHaveLength(1);
  });
  it("refuses detached unarchived payments instead of inventing context", async () => {
    await rollback(
      request,
      "EB_DEPENDENCY_CONFLICT",
      "23503",
      `UPDATE public.transactions SET live_schedule_id=NULL WHERE id='${id(80)}';`,
    );
  });
  it("normalizes exact reviewed selection order for durable replay", async () => {
    const timing = { ...proposed, monthDays: [32, 1] };
    const value = {
      ...request,
      patch: {
        schedules: request.patch.schedules.map((entry) =>
          entry.id === id(60) ? { ...entry, timing } : entry,
        ),
      },
      scheduleTimings: {
        expectedScopeRevision: 0,
        schedules: [{ scheduleId: id(60), expectedVersion: 1, timing }],
      },
    };
    const normalized = flowCommandSchema.parse(value);
    expect(
      await run(
        save(value) +
          `SELECT set_config('synthetic.first',current_setting('synthetic.result'),true);` +
          save(normalized),
        `current_setting('synthetic.first')=current_setting('synthetic.result')`,
      ),
    ).toBe(true);
    await run(
      save() +
        reject(
          {
            ...request,
            patch: { ...request.patch, name: "Synthetic changed retry" },
          },
          "EB_DUPLICATE_REQUEST_MISMATCH",
          "22023",
        ),
    );
  });
  it("rejects malformed, contradictory and redundant timing reviews before effects", async () => {
    const review = request.scheduleTimings;
    for (const invalid of [
      { ...request, userId: id(1) },
      { ...request, scheduleTimings: null },
      { ...request, scheduleTimings: { ...review, schedules: [] } },
      {
        ...request,
        scheduleTimings: {
          ...review,
          schedules: [...review.schedules, ...review.schedules],
        },
      },
      { ...request, scheduleTimings: { ...review, expectedScopeRevision: -1 } },
      {
        ...request,
        scheduleTimings: {
          ...review,
          schedules: [{ ...review.schedules[0], expectedVersion: 0 }],
        },
      },
      {
        ...request,
        scheduleTimings: {
          ...review,
          schedules: [{ ...review.schedules[0], change: { kind: "reset" } }],
        },
      },
      {
        ...request,
        scheduleTimings: {
          ...review,
          schedules: [
            {
              ...review.schedules[0],
              timing: { ...proposed, startingPosition: 2 },
            },
          ],
        },
      },
      { ...request, patch: { name: "Synthetic incomplete" } },
      { ...request, patch: { schedules: [] } },
      {
        ...request,
        scheduleRemovals: {
          expectedScopeRevision: 1,
          schedules: [{ scheduleId: id(999), expectedVersion: 1 }],
        },
      },
      {
        ...request,
        scheduleRemovals: {
          expectedScopeRevision: 0,
          schedules: [{ scheduleId: id(60), expectedVersion: 1 }],
        },
      },
      {
        ...request,
        patch: { schedules: definitions },
        scheduleTimings: {
          ...review,
          schedules: [
            { ...review.schedules[0], timing: definitions[0]!.timing },
          ],
        },
      },
    ])
      await rollback(invalid, "EB_INVALID_INPUT", "22023");
  });
  it.each([
    ["flows", 50],
    ["schedules", 60],
    ["occurrence_changes", 70],
    ["transactions", 80],
    ["receipts", 230],
    ["receipt_postings", 231],
  ] as const)(
    "rolls back before %s version exhaustion",
    async (table, number) => {
      const value =
        table === "flows"
          ? { ...request, expectedVersion: Number.MAX_SAFE_INTEGER }
          : table === "schedules"
            ? {
                ...request,
                scheduleTimings: {
                  ...request.scheduleTimings,
                  schedules: [
                    {
                      ...request.scheduleTimings.schedules[0],
                      expectedVersion: Number.MAX_SAFE_INTEGER,
                    },
                  ],
                },
              }
            : request;
      await rollback(
        value,
        "EB_VERSION_OVERFLOW",
        "22003",
        `UPDATE public.${table} SET version=9007199254740991 WHERE id='${id(number)}';`,
      );
    },
  );
  it("rolls back affected history and later revision or root failures", async () => {
    await rollback(
      command([66]),
      "EB_VERSION_OVERFLOW",
      "22003",
      `UPDATE public.history SET version=9007199254740991 WHERE id='${id(280)}';`,
    );
    await rollback(
      {
        ...request,
        scheduleTimings: {
          ...request.scheduleTimings,
          expectedScopeRevision: Number.MAX_SAFE_INTEGER,
        },
      },
      "EB_REVISION_OVERFLOW",
      "22003",
      `UPDATE public.scope_revisions SET revision=9007199254740991 WHERE kind='budget' AND id='${budget}';`,
    );
    await rollback(
      { ...request, patch: { ...request.patch, name: "Synthetic unrelated" } },
      "EB_DUPLICATE_NAME",
      "23505",
    );
  });
  it("keeps timing cleanup private for every application principal", async () => {
    for (const role of ["anon", "authenticated", "service_role"])
      expect(
        await database.sql(
          `SELECT has_function_privilege('${role}','eb_private.fn_flow_schedule_timing(uuid,uuid,jsonb,jsonb,timestamptz)','EXECUTE')`,
        ),
      ).toBe("f");
  });
  it.each([
    ["2026-04-01", false],
    [null, false],
    ["2026-02-01", false],
    ["2026-04-01", true],
  ] as const)(
    "enforces actual undo for retained end %s with receipt protection %s",
    async (endDate, protectedReceipt) => {
      const before = {
        ...proposed,
        startDate: "2026-01-01",
        endDate: "2026-03-01",
      };
      const next = { ...before, endDate };
      const extra = `INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,start_date,end_date,interval_every,month_days) VALUES ('${id(76)}','${budget}','${id(50)}',10,'monthly','2026-01-01','2026-03-01',1,'{1}');`;
      const close = {
        command: "occurrence.resolve",
        requestId: id(9920),
        budgetId: budget,
        flowId: id(50),
        scheduleId: id(76),
        position: 2,
        expectedFlowVersion: 1,
        paidDate: "2026-02-01",
      };
      const edit = {
        ...request,
        expectedVersion: 2,
        patch: {
          schedules: [...definitions, { id: id(76), amount: 10, timing: next }],
        },
        scheduleTimings: {
          expectedScopeRevision: 1,
          schedules: [{ scheduleId: id(76), expectedVersion: 2, timing: next }],
        },
      };
      const undo = {
        command: "occurrence.unresolve",
        requestId: id(9921),
        budgetId: budget,
        flowId: id(50),
        scheduleId: id(76),
        position: 2,
        expectedFlowVersion: 3,
        expectedVersion: 1,
        reverseBalance: true,
      };
      const undoInput = `${json(undo)}||jsonb_build_object('historyId',(SELECT item->'entity'->>'id' FROM jsonb_array_elements(current_setting('synthetic.closed')::jsonb->'entities') AS entries(item) WHERE item->>'kind'='history'))`;
      if (protectedReceipt) {
        expect(
          await run(
            `SELECT set_config('synthetic.closed',public.fn_resolution_mutate(${json(close)})::text,true);` +
              save(edit) +
              `RESET ROLE;INSERT INTO public.receipts(budget_id,currency,schedule_id,live_schedule_id,position,history_id) SELECT '${budget}','JPY','${id(76)}','${id(76)}',2,id FROM public.history WHERE schedule_id='${id(76)}';SELECT set_config('synthetic.protected',(${snapshot})::text,true);${claims()}DO $test$ BEGIN BEGIN PERFORM public.fn_resolution_mutate(${undoInput});EXCEPTION WHEN foreign_key_violation THEN IF SQLERRM='EB_DEPENDENCY_CONFLICT' THEN RETURN;END IF;RAISE;END;RAISE EXCEPTION 'Protected undo committed';END $test$;`,
            `current_setting('synthetic.protected')::jsonb=${snapshot}`,
            extra,
          ),
        ).toBe(true);
        return;
      }
      expect(
        await run(
          `SELECT set_config('synthetic.closed',public.fn_resolution_mutate(${json(close)})::text,true);` +
            save(edit) +
            `SELECT public.fn_resolution_mutate(${undoInput});`,
          `jsonb_build_object('balance',(SELECT balance FROM public.accounts WHERE id='${id(30)}'),'history',(SELECT count(*) FROM public.history WHERE schedule_id='${id(76)}'),'guards',(SELECT count(*) FROM public.schedule_positions WHERE schedule_id='${id(76)}'),'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'))`,
          extra,
        ),
      ).toEqual({ balance: -125, history: 0, guards: 0, revision: 3 });
    },
  );
  it("archives only shortened positions and keeps them closed through re-extension after safe undo", async () => {
    const short = {
      ...proposed,
      startDate: "2026-01-01",
      endDate: "2026-02-01",
    };
    const long = { ...short, endDate: "2026-05-01" };
    const extra = `INSERT INTO public.schedules(id,budget_id,flow_id,amount,kind,start_date,interval_every,month_days) VALUES ('${id(76)}','${budget}','${id(50)}',10,'monthly','2026-01-01',1,'{1}');`;
    const payment = {
      command: "transaction.create",
      requestId: id(9922),
      budgetId: budget,
      flowId: id(50),
      scheduleId: id(76),
      position: 3,
      expectedFlowVersion: 1,
      input: {
        date: "2026-03-01",
        amount: 7,
        description: "Synthetic partial payment",
      },
    };
    const close = {
      command: "occurrence.resolve",
      requestId: id(9923),
      budgetId: budget,
      flowId: id(50),
      scheduleId: id(76),
      position: 2,
      expectedFlowVersion: 2,
      paidDate: "2026-02-01",
    };
    const edit = {
      ...request,
      expectedVersion: 3,
      patch: {
        schedules: [...definitions, { id: id(76), amount: 10, timing: short }],
      },
      scheduleTimings: {
        expectedScopeRevision: 2,
        schedules: [{ scheduleId: id(76), expectedVersion: 2, timing: short }],
      },
    };
    const undo = {
      command: "occurrence.unresolve",
      requestId: id(9924),
      budgetId: budget,
      flowId: id(50),
      scheduleId: id(76),
      position: 2,
      expectedFlowVersion: 4,
      expectedVersion: 1,
      reverseBalance: true,
    };
    const undoInput = `${json(undo)}||jsonb_build_object('historyId',(SELECT item->'entity'->>'id' FROM jsonb_array_elements(current_setting('synthetic.closed')::jsonb->'entities') AS entries(item) WHERE item->>'kind'='history'))`;
    const extend = {
      ...edit,
      requestId: id(9925),
      expectedVersion: 5,
      patch: {
        schedules: [...definitions, { id: id(76), amount: 10, timing: long }],
      },
      scheduleTimings: {
        expectedScopeRevision: 4,
        schedules: [{ scheduleId: id(76), expectedVersion: 4, timing: long }],
      },
    };
    const duplicate = {
      ...payment,
      requestId: id(9926),
      expectedFlowVersion: 6,
    };
    const body =
      `SELECT public.fn_transaction_mutate(${json(payment)});SELECT set_config('synthetic.closed',public.fn_resolution_mutate(${json(close)})::text,true);` +
      save(edit) +
      `SELECT public.fn_resolution_mutate(${undoInput});` +
      save(extend) +
      `DO $test$ BEGIN BEGIN PERFORM public.fn_transaction_mutate(${json(duplicate)});EXCEPTION WHEN foreign_key_violation THEN IF SQLERRM='EB_OCCURRENCE_CLOSED' THEN RETURN;END IF;RAISE;END;RAISE EXCEPTION 'Re-extension reopened an archive';END $test$;`;
    expect(
      await run(
        body,
        `jsonb_build_object('balance',(SELECT balance FROM public.accounts WHERE id='${id(30)}'),'history',(SELECT jsonb_build_array(position,status,name,amount,budgeted_amount,due_date,live_schedule_id,version) FROM public.history WHERE schedule_id='${id(76)}'),'guards',(SELECT jsonb_agg(jsonb_build_array(position,state) ORDER BY position) FROM public.schedule_positions WHERE schedule_id='${id(76)}'),'payment',(SELECT jsonb_build_array(amount,balance_state,live_schedule_id,history_id IS NOT NULL,version) FROM public.transactions WHERE schedule_id='${id(76)}'),'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'))`,
        extra,
      ),
    ).toEqual({
      balance: -132,
      history: [
        3,
        "deleted",
        "Synthetic source",
        -7,
        10,
        "2026-03-01",
        null,
        1,
      ],
      guards: [[3, "deleted"]],
      payment: [7, "applied", null, true, 2],
      revision: 5,
    });
  });
  it("restores changed timing with frozen history, closed positions and financial links", async () => {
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
      'guards',(SELECT count(*) FROM public.schedule_positions WHERE budget_id=${destination}),
      'frozenDates',(SELECT jsonb_agg(due_date ORDER BY due_date) FROM public.history WHERE budget_id=${destination} AND status='resolved'),
      'linked',(SELECT count(*) FROM public.receipt_postings p JOIN public.transactions t ON t.id=p.transaction_id WHERE p.budget_id=${destination} AND t.source_identity IS NOT NULL AND t.receipt_id=p.receipt_id AND t.flow_id=p.flow_id),
      'mappings',(SELECT count(*) FROM public.product_mappings m JOIN public.flows f ON f.id=m.flow_id WHERE m.budget_id=${destination} AND f.name='Synthetic updated'))`,
        `UPDATE eb_private.budget_guards SET currency_locked=true WHERE budget_id='${budget}';`,
      ),
    ).toEqual({
      balances: [-125, 100, 0, 500],
      flows: 6,
      schedules: 9,
      transactions: 2,
      detachedPayments: 1,
      history: 5,
      historyFlowLinks: 3,
      guards: 3,
      frozenDates: ["2026-10-01", "2026-10-01", "2026-10-02"],
      linked: 1,
      mappings: 1,
    });
  });
  it("recovers an actually committed timing edit through the adapter and durable journal after a lost reply", async () => {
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
      ).toEqual([60, 66, 67, 68].map(id));
      expect(
        second.getSnapshot().confirmed.find((row) => row.id === id(50))!
          .schedules[0],
      ).toMatchObject({
        id: id(60),
        kind: "monthly",
        version: 2,
        deletedPositions: [1],
      });
      await second.retry(request.requestId);
      expect(commands).toEqual([reviewed, reviewed]);
      expect(journal().read()).toEqual([]);
      const output = await isolated.sql(
        `SELECT jsonb_build_object('receipts',(SELECT count(*) FROM public.mutation_receipts),'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'),'flowVersion',(SELECT version FROM public.flows WHERE id='${id(50)}'),'archive',(SELECT count(*) FROM public.history WHERE schedule_id='${id(60)}'),'guard',(SELECT count(*) FROM public.schedule_positions WHERE schedule_id='${id(60)}'),'linked',(SELECT count(*) FROM public.receipt_postings p JOIN public.transactions t ON t.id=p.transaction_id WHERE t.source_identity IS NOT NULL AND p.receipt_id=t.receipt_id AND t.flow_id=p.flow_id));`,
      );
      expect(JSON.parse(output)).toEqual({
        receipts: 1,
        revision: 1,
        flowVersion: 2,
        archive: 1,
        guard: 1,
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
      `serializes ${isolation} timing against %s changes`,
      async (kind) => {
        const db = await createDatabase();
        try {
          await db.sql("BEGIN;" + rows + "COMMIT;");
          const timing = command([60, 68]);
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
            participant(`PERFORM public.fn_flow_mutate(${json(timing)});`, 1),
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
          const edited = outcomes[0] === "committed";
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
            schedules: 4,
            transactions: paid ? 3 : 2,
            balance: paid ? -126 : -125,
            rootVersion: edited || kind !== "unrelated" ? 2 : 1,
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
          `SELECT jsonb_build_object('receipts',(SELECT count(*) FROM public.mutation_receipts),'version',(SELECT version FROM public.flows WHERE id='${id(50)}'),'schedules',(SELECT count(*) FROM public.schedules WHERE flow_id='${id(50)}'),'archive',(SELECT count(*) FROM public.history WHERE schedule_id='${id(60)}'),'guard',(SELECT count(*) FROM public.schedule_positions WHERE schedule_id='${id(60)}'));`,
        );
        expect(JSON.parse(output)).toEqual({
          receipts: 1,
          version: 2,
          schedules: 4,
          archive: 1,
          guard: 1,
        });
      } finally {
        await db.dispose();
      }
    },
  );
  it("never restores undo for a reset historical key even after returning to its frozen timing", async () => {
    const restore = {
      ...request,
      requestId: id(9930),
      expectedVersion: 2,
      patch: { schedules: definitions },
      scheduleTimings: {
        expectedScopeRevision: 1,
        schedules: [
          {
            scheduleId: id(66),
            expectedVersion: 2,
            timing: definitions[1]!.timing,
          },
        ],
      },
    };
    const undo = {
      command: "occurrence.unresolve",
      requestId: id(9931),
      budgetId: budget,
      flowId: id(50),
      scheduleId: id(66),
      position: 1,
      historyId: id(280),
      expectedFlowVersion: 3,
      expectedVersion: 2,
      reverseBalance: true,
    };
    expect(
      await run(
        save(command([66])) +
          save(restore) +
          `DO $test$ BEGIN BEGIN PERFORM public.fn_resolution_mutate(${json(undo)});EXCEPTION WHEN foreign_key_violation THEN IF SQLERRM='EB_HISTORY_NOT_FOUND' THEN RETURN;END IF;RAISE;END;RAISE EXCEPTION 'Detached history regained undo';END $test$;`,
        `jsonb_build_object('history',(SELECT jsonb_build_array(status,due_date,amount,live_schedule_id,version) FROM public.history WHERE id='${id(280)}'),'guard',(SELECT jsonb_build_array(position,state,history_id) FROM public.schedule_positions WHERE schedule_id='${id(66)}'),'financial',current_setting('synthetic.financial')::jsonb=${financial},'revision',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'))`,
      ),
    ).toEqual({
      history: ["resolved", "2026-10-02", -12, null, 2],
      guard: [1, "resolved", id(280)],
      financial: true,
      revision: 2,
    });
  });
  it.each(["READ COMMITTED", "REPEATABLE READ"] as const)(
    "orders %s timing writes against membership revocation",
    async (isolation) => {
      const db = await createDatabase();
      try {
        await db.sql("BEGIN;" + rows + "COMMIT;");
        const outcomes = await synchronizedSql(db, isolation, [
          {
            prepare: `CREATE FUNCTION pg_temp.timing_write() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN PERFORM public.fn_flow_mutate(${json(request)});RETURN 'committed';EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';WHEN insufficient_privilege THEN IF SQLERRM='EB_DENIED' THEN RETURN 'denied';END IF;RAISE;WHEN deadlock_detected THEN RETURN 'deadlock';END $test$;GRANT EXECUTE ON FUNCTION pg_temp.timing_write() TO authenticated;`,
            run: `${claims(2)}SELECT pg_temp.timing_write()`,
          },
          {
            prepare: `CREATE FUNCTION pg_temp.timing_revoke() RETURNS text LANGUAGE plpgsql AS $test$ BEGIN DELETE FROM public.budget_access WHERE budget_id='${budget}' AND user_id='${id(2)}';RETURN 'revoked';EXCEPTION WHEN serialization_failure THEN RETURN 'stale-snapshot';WHEN deadlock_detected THEN RETURN 'deadlock';END $test$;`,
            run: "SELECT pg_temp.timing_revoke()",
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
        const committed = outcomes[0] === "committed";
        const output = await db.sql(
          `SELECT jsonb_build_object('receipts',(SELECT count(*) FROM public.mutation_receipts),'version',(SELECT version FROM public.flows WHERE id='${id(50)}'),'archives',(SELECT count(*) FROM public.history WHERE schedule_id='${id(60)}'),'guards',(SELECT count(*) FROM public.schedule_positions WHERE schedule_id='${id(60)}'),'balance',(SELECT balance FROM public.accounts WHERE id='${id(30)}'));`,
        );
        expect(JSON.parse(output)).toEqual({
          receipts: committed ? 1 : 0,
          version: committed ? 2 : 1,
          archives: committed ? 1 : 0,
          guards: committed ? 1 : 0,
          balance: -125,
        });
      } finally {
        await db.dispose();
      }
    },
  );
});

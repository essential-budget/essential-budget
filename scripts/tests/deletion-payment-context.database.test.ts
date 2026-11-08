import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { historyEntitySchema } from "../../packages/core/src/history.js";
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
import {
  seed as backupSeed,
  remember,
  refuse,
} from "./backup-snapshot-fixture.js";
import { captureStage, target } from "./portable-restore-fixture.js";

const rows =
  fixture +
  seed +
  schedules +
  dependencies +
  relations +
  `
INSERT INTO public.categories(id,budget_id,name,type) VALUES
 ('${id(42)}','${budget}','Synthetic effective category','expense');`;
const override = {
  command: "occurrence.update",
  requestId: id(9960),
  budgetId: budget,
  flowId: id(54),
  scheduleId: id(64),
  position: 1,
  expectedFlowVersion: 1,
  expectedVersion: null,
  patch: {
    accountId: { operation: "set", value: id(31) },
    categoryId: { operation: "set", value: id(42) },
    name: { operation: "set", value: "Synthetic effective name" },
    description: { operation: "set", value: "Synthetic effective description" },
    payOnDate: { operation: "set", value: "2026-10-03" },
    amount: { operation: "set", value: 12 },
  },
};
const removals = [
  {
    name: "schedule",
    rpc: "fn_flow_mutate",
    request: {
      command: "flow.update",
      requestId: id(9961),
      budgetId: budget,
      flowId: id(54),
      expectedVersion: 2,
      patch: { schedules: [] },
      scheduleRemovals: {
        expectedScopeRevision: 1,
        schedules: [{ scheduleId: id(64), expectedVersion: 1 }],
      },
    },
  },
  {
    name: "flow",
    rpc: "fn_flow_mutate",
    request: {
      command: "flow.delete",
      requestId: id(9961),
      budgetId: budget,
      flowId: id(54),
      expectedVersion: 2,
      expectedScopeRevision: 1,
      replacement: null,
    },
  },
  {
    name: "account",
    rpc: "fn_account_mutate",
    request: {
      command: "account.delete",
      requestId: id(9961),
      budgetId: budget,
      accountId: id(32),
      expectedVersion: 2,
      expectedScopeRevision: 1,
      replacement: null,
    },
  },
];
const preserved = `jsonb_build_object(
 'balances',(SELECT jsonb_agg(jsonb_build_array(id,balance) ORDER BY id) FROM public.accounts WHERE id<>'${id(32)}'),
 'history',(SELECT jsonb_agg(to_jsonb(h) ORDER BY id) FROM public.history h WHERE id IN ('${id(90)}','${id(91)}')),
 'sources',(SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM public.source_identities s),
 'banks',(SELECT jsonb_agg(to_jsonb(b) ORDER BY id) FROM public.bank_transactions b),
 'receipts',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.receipts r),
 'postings',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM public.receipt_postings p))`;

describe("deleted definitions retain open payment context", () => {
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
  async function run(body: string, query: string, extra = "", actor = 1) {
    const output = await database.sql(`BEGIN;${rows}${claims()}
      SELECT public.fn_occurrence_mutate(${json(override)});RESET ROLE;
      ${extra}SELECT set_config('synthetic.before',(${preserved})::text,true);
      ${claims(actor)}${body}RESET ROLE;SET CONSTRAINTS ALL IMMEDIATE;
      SELECT to_jsonb(${query});ROLLBACK;`);
    return JSON.parse(output.split("\n").at(-2) ?? "") as unknown;
  }
  it.each(removals)(
    "$name removal freezes effective context without changing financial evidence",
    async ({ rpc, request }) => {
      const result = await run(
        `SELECT public.${rpc}(${json(request)});`,
        `jsonb_build_object(
      'unchanged',current_setting('synthetic.before')::jsonb=${preserved},
      'history',(SELECT eb_private.fn_history_json('${budget}',history_id) FROM public.transactions WHERE id='${id(84)}'),
      'payment',(SELECT jsonb_build_array(amount,balance_state,live_schedule_id,version) FROM public.transactions WHERE id='${id(84)}'),
      'scope',(SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'),
      'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE request_id='${id(9961)}'))`,
      );
      expect(result).toMatchObject({
        unchanged: true,
        payment: [10, "applied", null, 2],
        scope: 2,
        receipts: 1,
      });
      expect(result).toHaveProperty(
        "history",
        expect.objectContaining({
          status: "deleted",
          name: "Synthetic effective name",
          description: "Synthetic effective description",
          amount: -10,
          budgetedAmount: 10,
          dueDate: "2026-10-01",
          payOnDate: "2026-10-03",
          paidDate: null,
          accountSnapshot: expect.objectContaining({ id: id(31) }),
          categorySnapshot: expect.objectContaining({ id: id(42) }),
          scheduleSnapshot: expect.objectContaining({
            id: id(64),
            flowId: id(54),
            amount: 10,
          }),
          transactionIds: [id(84)],
          version: 1,
        }),
      );
      if (
        typeof result !== "object" ||
        result === null ||
        !("history" in result)
      )
        throw new Error("Missing archived context");
      expect(historyEntitySchema.safeParse(result.history).success).toBe(true);
    },
  );
  it.each([false, true])(
    "mixed root labels preserve pre-edit payment context with overrides %s",
    async (keepOverride) => {
      const request = {
        ...removals[0]!.request,
        patch: {
          schedules: [],
          name: "Synthetic next name",
          description: "Synthetic next description",
        },
      };
      const result = await run(
        `SELECT public.fn_flow_mutate(${json(request)});`,
        `jsonb_build_object(
          'history',(SELECT jsonb_build_array(name,description,amount,budgeted_amount) FROM public.history WHERE schedule_id='${id(64)}'),
          'flow',(SELECT jsonb_build_array(name,description,version) FROM public.flows WHERE id='${id(54)}'),
          'unchanged',current_setting('synthetic.before')::jsonb=${preserved})`,
        `UPDATE public.flows SET description='Synthetic previous description' WHERE id='${id(54)}';
        ${keepOverride ? "" : `UPDATE public.occurrence_changes SET patch=patch-ARRAY['name','description'] WHERE schedule_id='${id(64)}';`}`,
      );
      expect(result).toEqual({
        history: [
          keepOverride ? "Synthetic effective name" : "Synthetic unrelated",
          keepOverride
            ? "Synthetic effective description"
            : "Synthetic previous description",
          -10,
          10,
        ],
        flow: ["Synthetic next name", "Synthetic next description", 3],
        unchanged: true,
      });
    },
  );
  it("rolls back archival when a mixed root rename later violates uniqueness", async () => {
    const request = {
      ...removals[0]!.request,
      patch: { schedules: [], name: "Synthetic source" },
    };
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
      "source_identities",
      "scope_revisions",
      "scope_changes",
      "change_delivery",
      "mutation_receipts",
    ];
    const snapshot = `jsonb_build_object(${tables.map((table) => `'${table}',(SELECT jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text) FROM public.${table} r)`).join(",")})`;
    expect(
      await run(
        `DO $test$ BEGIN BEGIN PERFORM public.fn_flow_mutate(${json(request)});EXCEPTION WHEN unique_violation THEN IF SQLERRM='EB_DUPLICATE_NAME' THEN RETURN;END IF;RAISE;END;RAISE EXCEPTION 'Duplicate flow name accepted';END $test$;`,
        `current_setting('synthetic.complete_before')::jsonb=${snapshot}`,
        `SELECT set_config('synthetic.complete_before',(${snapshot})::text,true);`,
      ),
    ).toBe(true);
  });
  it.each(removals)(
    "$name replay retains one archive, receipt and authoritative history hint",
    async ({ rpc, request }) => {
      expect(
        await run(
          `SELECT set_config('synthetic.first',public.${rpc}(${json(request)})::text,true);
      SELECT set_config('synthetic.replay',public.${rpc}(${json(request)})::text,true);`,
          `jsonb_build_object(
      'exact',current_setting('synthetic.first')=current_setting('synthetic.replay'),
      'archives',(SELECT count(*) FROM public.history WHERE schedule_id='${id(64)}'),
      'hints',(SELECT count(*) FROM public.scope_changes c JOIN public.transactions t ON c.entity_id=t.history_id
        WHERE t.id='${id(84)}' AND c.revision=2 AND c.entity_kind='history' AND c.entity_version=1 AND c.operation='upsert'),
      'deliveries',(SELECT count(*) FROM public.change_delivery WHERE revision=2),
      'receipts',(SELECT count(*) FROM public.mutation_receipts WHERE request_id='${id(9961)}'))`,
        ),
      ).toEqual({
        exact: true,
        archives: 1,
        hints: 1,
        deliveries: 1,
        receipts: 1,
      });
    },
  );
  it.each(["applied", "deferred", "inert"])(
    "groups %s payments without inventing a balance effect",
    async (state) => {
      const entry = removals[0]!;
      expect(
        await run(
          `SELECT public.${entry.rpc}(${json(entry.request)});`,
          `jsonb_build_object(
      'unchanged',current_setting('synthetic.before')::jsonb=${preserved},
      'amount',(SELECT amount FROM public.history WHERE schedule_id='${id(64)}'),
      'payments',(SELECT jsonb_agg(jsonb_build_array(amount,balance_state,version) ORDER BY id) FROM public.transactions WHERE schedule_id='${id(64)}'),
      'linked',(SELECT count(DISTINCT history_id) FROM public.transactions WHERE schedule_id='${id(64)}'),
      'archives',(SELECT count(*) FROM public.history WHERE schedule_id='${id(64)}'))`,
          `
      INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state)
      VALUES('${id(85)}','${budget}','${id(54)}','${id(64)}','${id(64)}',1,'2026-10-02',7,'manual','${state}');`,
        ),
      ).toEqual({
        unchanged: true,
        amount: state === "applied" ? -17 : -10,
        payments: [
          [10, "applied", 2],
          [7, state, 2],
        ],
        linked: 1,
        archives: 1,
      });
    },
  );
  it("retains a zero-effect context when every payment is inert", async () => {
    const entry = removals[0]!;
    expect(
      await run(
        `SELECT public.${entry.rpc}(${json(entry.request)});`,
        `(SELECT jsonb_build_array(h.amount,t.amount,t.balance_state) FROM public.transactions t JOIN public.history h ON h.id=t.history_id WHERE t.id='${id(84)}')`,
        `UPDATE public.transactions SET balance_state='inert' WHERE id='${id(84)}';`,
      ),
    ).toEqual([0, 10, "inert"]);
  });
  it("archives distinct occurrence contexts independently within one removed schedule", async () => {
    const entry = removals[0]!;
    expect(
      await run(
        `SELECT public.${entry.rpc}(${json(entry.request)});`,
        `(SELECT jsonb_agg(jsonb_build_array(h.position,h.amount,h.account_snapshot->>'id',h.category_snapshot->>'id',h.due_date,t.amount) ORDER BY h.position)
      FROM public.history h JOIN public.transactions t ON t.history_id=h.id WHERE h.schedule_id='${id(64)}')`,
        `
      UPDATE public.schedules SET kind='weekly',one_time_date=NULL,start_date='2026-10-01',interval_every=1,weekdays=ARRAY[5] WHERE id='${id(64)}';
      INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state)
      VALUES('${id(85)}','${budget}','${id(54)}','${id(64)}','${id(64)}',2,'2026-10-08',20,'manual','applied');`,
      ),
    ).toEqual([
      [1, -10, id(31), id(42), "2026-10-01", 10],
      [2, -20, id(32), id(40), "2026-10-08", 20],
    ]);
  });
  it("preserves imported receipt payment associations while archiving their financial context", async () => {
    const request = {
      command: "flow.delete",
      requestId: id(9961),
      budgetId: budget,
      flowId: id(50),
      expectedVersion: 1,
      expectedScopeRevision: 1,
      replacement: null,
    };
    expect(
      await run(
        `SELECT public.fn_flow_mutate(${json(request)});`,
        `(SELECT jsonb_build_object(
      'payment',jsonb_build_array(t.amount,t.source,t.balance_state,t.receipt_id,t.source_identity),
      'archive',jsonb_build_array(h.amount,h.account_snapshot->>'id',h.category_snapshot->>'id'),
      'source',s.transaction_id,'bank',b.matched_transaction_id,'posting',p.transaction_id)
      FROM public.transactions t JOIN public.history h ON h.id=t.history_id JOIN public.source_identities s ON s.id=t.source_identity
      JOIN public.bank_transactions b ON b.source_identity_id=s.id JOIN public.receipt_postings p ON p.transaction_id=t.id
      WHERE t.id='${id(80)}')`,
      ),
    ).toEqual({
      payment: [10, "bank-reconciled", "applied", id(230), id(220)],
      archive: [-10, id(30), id(40)],
      source: id(80),
      bank: id(80),
      posting: id(80),
    });
  });
  it("keeps an existing closed snapshot and its payment link without a second archive", async () => {
    const resolve = {
      command: "occurrence.resolve",
      requestId: id(9962),
      budgetId: budget,
      flowId: id(54),
      scheduleId: id(64),
      position: 1,
      expectedFlowVersion: 2,
      paidDate: "2026-10-03",
    };
    const request = {
      ...removals[1]!.request,
      expectedVersion: 3,
      expectedScopeRevision: 2,
    };
    expect(
      await run(
        `SELECT public.fn_resolution_mutate(${json(resolve)});RESET ROLE;
      SELECT set_config('synthetic.closed',(SELECT (to_jsonb(h)-ARRAY['flow_id','live_schedule_id','change_id','version','updated_at'])::text FROM public.history h WHERE schedule_id='${id(64)}'),true);
      ${claims()}SELECT public.fn_flow_mutate(${json(request)});`,
        `jsonb_build_object(
      'same',(SELECT to_jsonb(h)-ARRAY['flow_id','live_schedule_id','change_id','version','updated_at']=current_setting('synthetic.closed')::jsonb FROM public.history h WHERE schedule_id='${id(64)}'),
      'count',(SELECT count(*) FROM public.history WHERE schedule_id='${id(64)}'),
      'linked',(SELECT count(*) FROM public.transactions t JOIN public.history h ON h.id=t.history_id WHERE t.id='${id(84)}' AND h.status='resolved'))`,
      ),
    ).toEqual({ same: true, count: 1, linked: 1 });
  });
  it("does not invent context for an already detached payment", async () => {
    const entry = removals[1]!;
    expect(
      await run(
        `SELECT public.${entry.rpc}(${json(entry.request)});`,
        `(SELECT jsonb_build_array(history_id,amount,balance_state,version) FROM public.transactions WHERE id='${id(84)}')`,
        `UPDATE public.transactions SET flow_id=NULL,live_schedule_id=NULL WHERE id='${id(84)}';`,
      ),
    ).toEqual([null, 10, "applied", 1]);
  });
  it.each(removals)(
    "$name archives survive capture and portable materialization with remapped identities",
    async ({ rpc, request }) => {
      const destination = `(eb_private.fn_portable_restore_key(${target},'budget',${json([budget])})->>0)::uuid`;
      expect(
        await run(
          `SELECT public.${rpc}(${json(request)});RESET ROLE;
      ${backupSeed}UPDATE public.jobs SET input_revision=2 WHERE id='${id(80)}';${remember}${captureStage}
      SELECT eb_private.fn_portable_restore_map(${target},ARRAY[${target}]);SELECT eb_private.fn_portable_restore_history_map(${target});SELECT eb_private.fn_portable_restore_actor_map(${target});
      DO $project$ DECLARE result jsonb;cursor_value bigint:=0;BEGIN FOR n IN 1..10 LOOP result:=eb_private.fn_portable_restore_project_step(${target},cursor_value);IF result->>'state'='projected' THEN RETURN;END IF;cursor_value:=(result->>'nextOffset')::bigint;END LOOP;RAISE EXCEPTION 'Synthetic projection did not finish';END $project$;
      SELECT eb_private.fn_portable_restore_materialize_graph(${target});`,
          `(SELECT jsonb_build_object(
      'context',jsonb_build_array(h.name,h.amount,h.account_snapshot->>'name',h.category_snapshot->>'name'),
      'payment',jsonb_build_array(t.amount,t.balance_state,t.live_schedule_id),
      'identities',h.schedule_id=t.schedule_id AND h.schedule_snapshot->>'id'=t.schedule_id::text AND t.schedule_id<>'${id(64)}'::uuid,
      'account',(SELECT balance FROM public.accounts WHERE budget_id=${destination} AND id=(h.account_snapshot->>'id')::uuid),
      'category',(SELECT name FROM public.categories WHERE budget_id=${destination} AND id=(h.category_snapshot->>'id')::uuid))
      FROM public.history h JOIN public.transactions t ON t.budget_id=h.budget_id AND t.history_id=h.id
      WHERE h.budget_id=${destination} AND h.name='Synthetic effective name')`,
          `UPDATE eb_private.budget_guards SET currency_locked=true WHERE budget_id='${budget}';`,
        ),
      ).toEqual({
        context: [
          "Synthetic effective name",
          -10,
          "Synthetic transfer peer",
          "Synthetic effective category",
        ],
        payment: [10, "applied", null],
        identities: true,
        account: 490,
        category: "Synthetic effective category",
      });
    },
  );
  it("later category deletion keeps an archived override snapshot unchanged", async () => {
    const entry = removals[0]!;
    const request = {
      command: "category.delete",
      requestId: id(9963),
      budgetId: budget,
      categoryId: id(42),
      expectedVersion: 1,
      expectedScopeRevision: 2,
      replacement: null,
    };
    expect(
      await run(
        `SELECT public.${entry.rpc}(${json(entry.request)});RESET ROLE;
      SELECT set_config('synthetic.archive',(SELECT to_jsonb(h)::text FROM public.history h WHERE schedule_id='${id(64)}'),true);
      ${claims()}SELECT public.fn_category_mutate(${json(request)});`,
        `(SELECT to_jsonb(h)=current_setting('synthetic.archive')::jsonb FROM public.history h WHERE schedule_id='${id(64)}')`,
      ),
    ).toBe(true);
  });
  it.each(removals)(
    "$name amount overflow rolls back the complete operation",
    async ({ rpc, request }) => {
      const snapshot = `jsonb_build_object(${["accounts", "flows", "schedules", "history", "transactions", "occurrence_changes", "scope_revisions", "scope_changes", "change_delivery", "mutation_receipts"].map((table) => `'${table}',(SELECT jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text) FROM public.${table} r)`).join(",")})`;
      expect(
        await run(
          refuse(
            `PERFORM public.${rpc}(${json(request)})`,
            "22003",
            "EB_AMOUNT_OVERFLOW",
          ),
          `current_setting('synthetic.complete')::jsonb=${snapshot}`,
          `
      UPDATE public.transactions SET amount=9007199254740991 WHERE id='${id(84)}';
      INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state)
      VALUES('${id(85)}','${budget}','${id(54)}','${id(64)}','${id(64)}',1,'2026-10-02',1,'manual','applied');
      SELECT set_config('synthetic.complete',(${snapshot})::text,true);`,
        ),
      ).toBe(true);
    },
  );
  it.each([1, 2, 6])(
    "caller %s cannot execute the private archive helper",
    async (actor) => {
      expect(
        await run(
          refuse(
            `PERFORM eb_private.fn_archive_removed_payments('${budget}',ARRAY['${id(84)}'::uuid],now())`,
            "42501",
            "permission denied for schema eb_private",
          ),
          `(SELECT count(*) FROM public.history WHERE schedule_id='${id(64)}')`,
          "",
          actor,
        ),
      ).toBe(0);
    },
  );
  it("denies function execution independently of private-schema access", async () => {
    expect(
      await database.sql(`SELECT NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','eb_local_app')
      AND has_function_privilege(rolname,'eb_private.fn_archive_removed_payments(uuid,uuid[],timestamptz)','EXECUTE'))`),
    ).toBe("t");
  });
  it.each(["income", "transfer"])(
    "freezes signed %s context and transfer snapshots",
    async (direction) => {
      const entry = removals[0]!;
      const patch = {
        ...override,
        requestId: id(9964),
        expectedFlowVersion: 2,
        expectedVersion: 1,
        patch: {
          categoryId: {
            operation: "set",
            value: direction === "income" ? id(43) : id(41),
          },
          ...(direction === "transfer"
            ? { transferToAccountId: { operation: "set", value: id(33) } }
            : {}),
        },
      };
      const request = {
        ...entry.request,
        expectedVersion: 3,
        scheduleRemovals: {
          expectedScopeRevision: 2,
          schedules: [{ scheduleId: id(64), expectedVersion: 1 }],
        },
      };
      expect(
        await run(
          `SELECT public.fn_occurrence_mutate(${json(patch)});
      SELECT public.fn_flow_mutate(${json(request)});`,
          `(SELECT jsonb_build_array(h.amount,h.category_snapshot->>'type',h.transfer_snapshot->>'id',t.amount,t.balance_state) FROM public.transactions t JOIN public.history h ON h.id=t.history_id WHERE t.id='${id(84)}')`,
          `INSERT INTO public.categories(id,budget_id,name,type) VALUES('${id(43)}','${budget}','Synthetic income','income');`,
        ),
      ).toEqual([
        direction === "income" ? 10 : -10,
        direction,
        direction === "transfer" ? id(33) : null,
        10,
        "applied",
      ]);
    },
  );
  it.each(removals)(
    "$name final revision exhaustion rolls back newly created archives",
    async ({ rpc, request }) => {
      const max = 9007199254740991;
      const exhausted =
        request.command === "flow.update"
          ? {
              ...request,
              scheduleRemovals: {
                expectedScopeRevision: max,
                schedules: [{ scheduleId: id(64), expectedVersion: 1 }],
              },
            }
          : { ...request, expectedScopeRevision: max };
      const snapshot = `jsonb_build_object(${["accounts", "flows", "schedules", "history", "transactions", "occurrence_changes", "scope_revisions", "scope_changes", "change_delivery", "mutation_receipts"].map((table) => `'${table}',(SELECT jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text) FROM public.${table} r)`).join(",")})`;
      expect(
        await run(
          refuse(
            `PERFORM public.${rpc}(${json(exhausted)})`,
            "22003",
            "EB_REVISION_OVERFLOW",
          ),
          `current_setting('synthetic.complete')::jsonb=${snapshot}`,
          `
      UPDATE public.scope_revisions SET revision=${max} WHERE kind='budget' AND id='${budget}';
      SELECT set_config('synthetic.complete',(${snapshot})::text,true);`,
        ),
      ).toBe(true);
    },
  );
  it.each(removals)(
    "$name viewer cannot archive or remove any context",
    async ({ rpc, request }) => {
      expect(
        await run(
          refuse(
            `PERFORM public.${rpc}(${json(request)})`,
            "42501",
            "EB_DENIED",
          ),
          `jsonb_build_array(
      (SELECT count(*) FROM public.history WHERE schedule_id='${id(64)}'),
      (SELECT count(*) FROM public.schedules WHERE id='${id(64)}'),
      (SELECT revision FROM public.scope_revisions WHERE kind='budget' AND id='${budget}'))`,
          "",
          6,
        ),
      ).toEqual([0, 1, 1]);
    },
  );
});

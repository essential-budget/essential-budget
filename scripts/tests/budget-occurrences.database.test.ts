import { readFileSync } from "node:fs";
import { setTimeout } from "node:timers/promises";
import { z } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAdapterScope } from "../../packages/platform/src/adapter-scope.js";
import { createDataAdapter } from "../../packages/platform/src/data-adapter.js";
import { createBudgetOccurrenceCollection } from "../../packages/platform/src/budget-occurrence-collection.js";
import { projectBudgetOccurrences } from "../../packages/core/src/budget-occurrences.js";
import {
  assembleBudgetOccurrencePages,
  budgetOccurrenceFamilySchema,
  budgetOccurrencePageSchema,
} from "../../packages/core/src/budget-occurrence-pages.js";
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

const request = { budgetId: budget };
const pageRequest = {
  ...request,
  family: "accounts",
  afterId: null,
  expectedScopeRevision: null,
};
const readExpression = `jsonb_build_array(${budgetOccurrenceFamilySchema.options.map((family) => `public.fn_budget_occurrences_read(${json({ ...pageRequest, family })})`).join(",")})`;
const rows = fixture + seed + schedules + dependencies + relations + references;
const lastJson = (output: string): unknown =>
  JSON.parse(output.split("\n").at(-2) ?? "");
async function createDatabase() {
  const database = await DisposableDatabase.create();
  try {
    await database.sql(
      readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
    );
    const { manifest, sources } = readMigrations(process.cwd());
    await database.sql(migrationTransaction(manifest, "hosted", sources));
    return database;
  } catch (error) {
    await database.dispose();
    throw error;
  }
}
describe("coherent reader occurrence snapshots", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await createDatabase();
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  async function read(actor = 1, extra = "", setup = rows) {
    const pages = budgetOccurrencePageSchema
      .array()
      .parse(
        lastJson(
          await database.sql(
            `BEGIN;${setup}${extra}${claims(actor)}SELECT ${readExpression};ROLLBACK;`,
          ),
        ),
      );
    return assembleBudgetOccurrencePages(budget, pages);
  }
  async function refuses(
    message: string,
    actor: number | null = 1,
    extra = "",
    target: unknown = pageRequest,
  ) {
    const code = message === "EB_INVALID_INPUT" ? "22023" : "42501";
    await database.sql(`BEGIN;${rows}${extra}${actor === null ? "SET LOCAL ROLE authenticated;" : claims(actor)}
      DO $assert$ BEGIN BEGIN PERFORM public.fn_budget_occurrences_read(${json(target)});
      EXCEPTION WHEN OTHERS THEN IF SQLSTATE='${code}' AND SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;
      RAISE EXCEPTION 'Expected occurrence read refusal';END $assert$;ROLLBACK;`);
  }
  it.each([1, 2, 4, 6])(
    "reader %s receives one complete scoped financial snapshot",
    async (actor) => {
      const result = await read(actor);
      expect(result).toMatchObject({
        budgetId: budget,
        scopeRevision: 0,
        permission: actor === 6 ? "view" : actor === 2 ? "edit" : "owner",
      });
      expect(result.accounts).toHaveLength(4);
      expect(result.categories).toHaveLength(2);
      expect(result.flows).toHaveLength(6);
      expect(result.changes).toHaveLength(5);
      expect(result.history).toHaveLength(4);
      expect(result.openTransactions.map((row) => row.id)).toEqual([
        id(80),
        id(84),
      ]);
      const projected = projectBudgetOccurrences(result, {
        from: null,
        until: "2026-10-31",
        locale: "en-US",
      });
      expect(
        projected.openOccurrences.find((row) => row.scheduleId === id(60)),
      ).toMatchObject({
        name: "Synthetic override",
        plannedAmount: -12,
        transactionTotal: 10,
        projectedAmount: -2,
      });
      expect(
        projected.openOccurrences.find((row) => row.scheduleId === id(64)),
      ).toMatchObject({ transactionTotal: 10, projectedAmount: 0 });
      expect(
        projected.openOccurrences.some((row) =>
          [id(62), id(66), id(67)].includes(row.scheduleId),
        ),
      ).toBe(false);
      expect(projected.history.find((row) => row.id === id(91))).toMatchObject({
        flowId: null,
        categoryId: null,
        name: "Synthetic detached history",
        amount: -20,
      });
    },
  );
  it("returns explicit empty collections with the current reader permission", async () => {
    expect(await read(6, "", fixture)).toEqual({
      budgetId: budget,
      permission: "view",
      scopeRevision: 0,
      accounts: [],
      categories: [],
      flows: [],
      changes: [],
      openTransactions: [],
      history: [],
    });
  });
  it("reads, retains and projects actual SQL through the scoped shared adapter", async () => {
    const db = await createDatabase();
    const scope = createAdapterScope();
    try {
      await db.sql(`BEGIN;${rows}COMMIT;`);
      const connection = scope.select({
        connectionId: id(900),
        mode: "hosted",
      });
      const adapter = createDataAdapter({
        scope,
        connection,
        timeoutMs: 30000,
        transport: {
          async execute(call) {
            const expression =
              call.operation === "bootstrap"
                ? "public.fn_session_bootstrap()"
                : call.operation === "budget-occurrences.read"
                  ? `public.fn_budget_occurrences_read(${json(call.request)})`
                  : null;
            if (expression === null)
              throw new Error("Unexpected synthetic occurrence operation");
            call.dispatched();
            return lastJson(
              await db.sql(`BEGIN;${claims(6)}SELECT ${expression};COMMIT;`),
            );
          },
        },
      });
      const context = scope.bind(
        connection,
        await adapter.bootstrap(connection),
      );
      const result = await adapter.readBudgetOccurrences(context, request);
      expect(result.permission).toBe("view");
      expect(result.scopeRevision).toBe(0);
      const collection = createBudgetOccurrenceCollection({
        context,
        lifetime: scope.captureSession(context).signal,
        data: adapter,
        initial: { budgetId: budget, permission: "view", scopeRevision: 0 },
      });
      expect(collection.getSnapshot().data).toBeNull();
      await collection.refresh();
      const retained = collection.getSnapshot().data;
      if (retained === null)
        throw new Error("Expected complete SQL occurrence snapshot");
      expect(retained).toEqual(result);
      expect(Object.isFrozen(retained.history[0]?.scheduleSnapshot)).toBe(true);
      expect(Object.isFrozen(retained.flows[0]?.schedules)).toBe(true);
      const projection = projectBudgetOccurrences(retained, {
        from: null,
        until: "2026-10-31",
        locale: "es-ES",
      });
      expect(
        projection.openOccurrences.find((row) => row.scheduleId === id(64)),
      ).toMatchObject({ transactionTotal: 10, projectedAmount: 0 });
      expect(projection.history).toHaveLength(4);
      scope.clear();
      await collection.settled();
      expect(collection.getSnapshot()).toMatchObject({
        status: "closed",
        data: null,
      });
    } finally {
      scope.clear();
      await db.dispose();
    }
  });
  it.each(["deferred", "inert"] as const)(
    "retains %s open payment identity with its own calculation semantics",
    async (state) => {
      const result = await read(
        6,
        `UPDATE public.transactions SET balance_state='${state}' WHERE id='${id(84)}';`,
      );
      expect(
        result.openTransactions.find((row) => row.id === id(84))?.balanceState,
      ).toBe(state);
      const projected = projectBudgetOccurrences(result, {
        from: null,
        until: "2026-10-31",
        locale: "en-US",
      });
      expect(
        projected.openOccurrences.find((row) => row.scheduleId === id(64)),
      ).toMatchObject({
        transactionTotal: state === "inert" ? 0 : 10,
        projectedAmount: -10,
      });
    },
  );
  it("does not expose detached or archived payments as current open inputs", async () => {
    const extra = `UPDATE public.transactions SET live_schedule_id=NULL WHERE id='${id(84)}';
      INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,position,date,amount,source,balance_state,history_id)
      VALUES('${id(85)}','${budget}',NULL,'${id(69)}',1,'2026-10-01',20,'manual','applied','${id(91)}');`;
    const result = await read(6, extra);
    expect(result.openTransactions.map((row) => row.id)).toEqual([id(80)]);
    expect(
      result.history.find((row) => row.id === id(91))?.transactionIds,
    ).toEqual([id(85)]);
  });
  it("isolates other owned budgets and denies unknown budgets", async () => {
    const extra = `INSERT INTO public.budgets(id,name,currency) VALUES('${id(21)}','Synthetic foreign','JPY');
      INSERT INTO public.budget_access(budget_id,user_id,role) VALUES('${id(21)}','${id(1)}','owner');
      INSERT INTO public.accounts(id,budget_id,name,type) VALUES('${id(34)}','${id(21)}','Synthetic foreign','checking');`;
    expect(
      (await read(1, extra)).accounts.some((row) => row.id === id(34)),
    ).toBe(false);
    await refuses("EB_DENIED", 1, "", { ...pageRequest, budgetId: id(21) });
  });
  it("rechecks membership, session and budget authority without an administrator bypass", async () => {
    await refuses("EB_DENIED", 5);
    await refuses("EB_MEMBERSHIP_REQUIRED", 3);
    await refuses("EB_UNAUTHENTICATED", null);
    await refuses(
      "EB_DENIED",
      6,
      `DELETE FROM public.budget_access WHERE user_id='${id(6)}';`,
    );
    await refuses(
      "EB_MEMBERSHIP_REQUIRED",
      6,
      `DELETE FROM public.instance_members WHERE user_id='${id(6)}';`,
    );
    await refuses(
      "EB_UNAUTHENTICATED",
      6,
      `DELETE FROM auth.sessions WHERE user_id='${id(6)}';`,
    );
  });
  it.each(
    [
      null,
      [],
      {},
      { budgetId: "bad" },
      { budgetId: budget, userId: id(1) },
      { budgetId: budget, scopeRevision: 0 },
    ].map((target) => ({ target })),
  )(
    "rejects client authority or malformed request $target",
    async ({ target }) => {
      await refuses("EB_INVALID_INPUT", 1, "", target);
    },
  );
  it("does not mutate financial data, references, revisions, receipts or delivery", async () => {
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
      "source_identities",
      "bank_transactions",
      "scope_revisions",
      "scope_changes",
      "mutation_receipts",
      "change_delivery",
    ];
    const snapshot = `jsonb_build_object(${tables.map((table) => `'${table}',(SELECT jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text) FROM public.${table} r)`).join(",")})`;
    expect(
      lastJson(
        await database.sql(
          `BEGIN;${rows}SELECT set_config('synthetic.before',(${snapshot})::text,true);${claims(6)}SELECT ${readExpression};RESET ROLE;SELECT to_jsonb(current_setting('synthetic.before')::jsonb=${snapshot});ROLLBACK;`,
        ),
      ),
    ).toBe(true);
  });
  function pagedQuery(family: string, selection = "page") {
    return `WITH RECURSIVE pages(page) AS (
      SELECT public.fn_budget_occurrences_read(${json({ ...pageRequest, family })})
      UNION ALL SELECT public.fn_budget_occurrences_read(jsonb_build_object(
        'budgetId','${budget}','family','${family}','afterId',page->'nextAfterId',
        'expectedScopeRevision',page->'scopeRevision')) FROM pages WHERE page->'nextAfterId'<>'null'::jsonb
      ) SELECT jsonb_agg(${selection} ORDER BY page->>'afterId' NULLS FIRST) FROM pages`;
  }
  it("traverses more than two full record pages without truncating or repeating identities", async () => {
    const seed = `INSERT INTO public.accounts(id,budget_id,name,type)
      SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'${budget}','Synthetic paged account '||n,'checking'
      FROM generate_series(1000,1204) n;`;
    const pages = budgetOccurrencePageSchema
      .array()
      .parse(
        lastJson(
          await database.sql(
            `BEGIN;${fixture}${seed}${claims(6)}${pagedQuery("accounts")};ROLLBACK;`,
          ),
        ),
      );
    expect(pages.map((page) => page.items.length)).toEqual([100, 100, 5]);
    expect(pages.map((page) => page.nextAfterId)).toEqual([
      id(1099),
      id(1199),
      null,
    ]);
    expect(
      pages.every(
        (page) =>
          page.totalCount === 205 &&
          page.scopeRevision === 0 &&
          page.permission === "view",
      ),
    ).toBe(true);
    expect(pages.flatMap((page) => page.items.map((row) => row.id))).toEqual(
      Array.from({ length: 205 }, (_, index) => id(1000 + index)),
    );
  });
  function largeHistory(count: number, characters: number) {
    return `INSERT INTO public.history(id,budget_id,schedule_id,position,status,due_date,pay_on_date,name,description,amount,account_snapshot,category_snapshot,schedule_snapshot)
      SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,budget_id,schedule_id,n,status,due_date,pay_on_date,
        name,repeat('é',${characters}),amount,account_snapshot,category_snapshot,schedule_snapshot
      FROM public.history CROSS JOIN generate_series(1000,${999 + count}) n WHERE id='${id(91)}';`;
  }
  const pageSummary = `jsonb_build_object('count',jsonb_array_length(page->'items'),'total',page->'totalCount',
    'bytes',octet_length(page::text),'next',page->'nextAfterId','ids',(SELECT jsonb_agg(row->'id') FROM jsonb_array_elements(page->'items') row))`;
  const summarySchema = z.array(
    z.strictObject({
      count: z.number(),
      total: z.number(),
      bytes: z.number(),
      next: z.string().nullable(),
      ids: z.array(z.string()),
    }),
  );
  it("pages by UTF-8 bytes below the normal one MiB target as well as record count", async () => {
    const pages = summarySchema.parse(
      lastJson(
        await database.sql(
          `BEGIN;${rows}${largeHistory(3, 300000)}${claims(6)}${pagedQuery("history", pageSummary)};ROLLBACK;`,
        ),
      ),
    );
    expect(pages.map((page) => page.count)).toEqual([5, 1, 1]);
    expect(
      pages.every((page) => page.bytes < 1024 * 1024 && page.total === 7),
    ).toBe(true);
    expect(pages.flatMap((page) => page.ids)).toEqual([
      id(90),
      id(91),
      id(280),
      id(281),
      id(1000),
      id(1001),
      id(1002),
    ]);
    expect(pages.at(-1)?.next).toBeNull();
  });
  it("delivers a single larger record below the transport bound and refuses an oversized record", async () => {
    const pages = summarySchema.parse(
      lastJson(
        await database.sql(
          `BEGIN;${rows}${largeHistory(1, 600000)}${claims(6)}${pagedQuery("history", pageSummary)};ROLLBACK;`,
        ),
      ),
    );
    expect(pages.map((page) => page.count)).toEqual([4, 1]);
    expect(pages[1]!.bytes).toBeGreaterThan(1024 * 1024);
    expect(pages[1]!.bytes).toBeLessThan(8 * 1024 * 1024);
    await database.sql(`BEGIN;${rows}${largeHistory(1, 4200000)}${claims(6)}
      DO $assert$ BEGIN BEGIN PERFORM public.fn_budget_occurrences_read(${json({ ...pageRequest, family: "history" })});
      EXCEPTION WHEN OTHERS THEN IF SQLSTATE='54000' AND SQLERRM='EB_OCCURRENCE_READ_CAPACITY' THEN RETURN;END IF;RAISE;END;
      RAISE EXCEPTION 'Expected oversized record refusal';END $assert$;ROLLBACK;`);
  });
  it("requires valid family cursors and revision-fenced continuation", async () => {
    for (const target of [
      { ...pageRequest, family: "unknown" },
      { ...pageRequest, afterId: id(30) },
      { ...pageRequest, afterId: "bad", expectedScopeRevision: 0 },
      { ...pageRequest, expectedScopeRevision: -1 },
      { ...pageRequest, expectedScopeRevision: 9007199254740992 },
    ])
      await refuses("EB_INVALID_INPUT", 6, "", target);
    for (const cursor of [id(40), id(9999)])
      await refuses("EB_DENIED", 6, "", {
        ...pageRequest,
        afterId: cursor,
        expectedScopeRevision: 0,
      });
    await database.sql(`BEGIN;${rows}${claims(6)}DO $assert$ BEGIN BEGIN
      PERFORM public.fn_budget_occurrences_read(${json({ ...pageRequest, afterId: id(30), expectedScopeRevision: 1 })});
      EXCEPTION WHEN OTHERS THEN IF SQLSTATE='P0001' AND SQLERRM='EB_VERSION_CONFLICT' THEN RETURN;END IF;RAISE;END;
      RAISE EXCEPTION 'Expected stale revision refusal';END $assert$;ROLLBACK;`);
  });
  it("exposes only a hardened stable authenticated read", async () => {
    const output = await database.sql(
      `SELECT jsonb_build_object('authenticated',has_function_privilege('authenticated','public.fn_budget_occurrences_read(jsonb)','EXECUTE'),'anon',has_function_privilege('anon','public.fn_budget_occurrences_read(jsonb)','EXECUTE'),'service',has_function_privilege('service_role','public.fn_budget_occurrences_read(jsonb)','EXECUTE'),'definer',p.prosecdef,'volatility',p.provolatile,'config',p.proconfig) FROM pg_proc p WHERE p.oid='public.fn_budget_occurrences_read(jsonb)'::regprocedure;`,
    );
    expect(JSON.parse(output)).toEqual({
      authenticated: true,
      anon: false,
      service: false,
      definer: true,
      volatility: "s",
      config: ["search_path=pg_catalog"],
    });
  });
  it("keeps the statement snapshot when a writer commits before the read function executes", async () => {
    const db = await createDatabase();
    let control: Promise<string> | undefined;
    let reader: Promise<PromiseSettledResult<string>[]> | undefined;
    const waitFor = async (query: string, expected: string) => {
      for (let attempt = 0; attempt < 100; attempt++) {
        if ((await db.sql(query)) === expected) return;
        await setTimeout(25);
      }
      throw new Error("Occurrence read barrier timed out");
    };
    try {
      await db.sql(`BEGIN;${rows}COMMIT;`);
      control = db
        .sql(
          "SET application_name='synthetic-occurrence-read-control';SELECT pg_advisory_lock(90214);SELECT pg_sleep(20)",
        )
        .then(
          () => "expired",
          () => "cancelled",
        );
      await waitFor(
        "SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND objid=90214 AND granted",
        "1",
      );
      reader = Promise.allSettled([
        db.sql(
          `BEGIN;${claims(6)}WITH gate AS MATERIALIZED(SELECT pg_advisory_xact_lock_shared(90214)) SELECT public.fn_budget_occurrences_read(${json(pageRequest)}) FROM gate;COMMIT;`,
        ),
      ]);
      await waitFor(
        "SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND objid=90214 AND NOT granted",
        "1",
      );
      const command = {
        command: "account.update",
        requestId: id(9980),
        budgetId: budget,
        accountId: id(30),
        expectedVersion: 1,
        patch: { name: "Synthetic committed after read start" },
      };
      await db.sql(
        `BEGIN;${claims()}SELECT public.fn_account_mutate(${json(command)});COMMIT;`,
      );
      expect(
        await db.sql(
          "SELECT pg_cancel_backend(pid) FROM pg_stat_activity WHERE datname=current_database() AND usename=current_user AND application_name='synthetic-occurrence-read-control' AND query LIKE 'SELECT pg_sleep(20)%' AND pid<>pg_backend_pid()",
        ),
      ).toBe("t");
      const outcome = (await reader)[0]!;
      if (outcome.status === "rejected") throw outcome.reason;
      const before = budgetOccurrencePageSchema.parse(lastJson(outcome.value));
      expect(before.scopeRevision).toBe(0);
      expect(before.family).toBe("accounts");
      expect(before.items.find((row) => row.id === id(30))).toMatchObject({
        name: "Synthetic original",
      });
      const after = budgetOccurrencePageSchema.parse(
        lastJson(
          await db.sql(
            `BEGIN;${claims(6)}SELECT public.fn_budget_occurrences_read(${json(pageRequest)});COMMIT;`,
          ),
        ),
      );
      expect(after.scopeRevision).toBe(1);
      expect(after.family).toBe("accounts");
      expect(after.items.find((row) => row.id === id(30))).toMatchObject({
        name: "Synthetic committed after read start",
      });
      await db.sql(`BEGIN;${claims(6)}DO $assert$ BEGIN BEGIN
        PERFORM public.fn_budget_occurrences_read(${json({ ...pageRequest, afterId: id(30), expectedScopeRevision: before.scopeRevision })});
        EXCEPTION WHEN OTHERS THEN IF SQLSTATE='P0001' AND SQLERRM='EB_VERSION_CONFLICT' THEN RETURN;END IF;RAISE;END;
        RAISE EXCEPTION 'Expected committed revision refusal';END $assert$;COMMIT;`);
      expect(await control).toBe("cancelled");
    } finally {
      if (control) await control;
      if (reader) await reader;
      await db.dispose();
    }
  });
});

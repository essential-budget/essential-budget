import { z } from "zod";
import { historyPaymentPresentation } from "../../packages/core/src/history-presentation.js";
import {
  historyViewBaseline,
  historyViewPayments,
} from "../../packages/core/src/history-view.js";
import {
  assembleBudgetOccurrencePages,
  budgetOccurrenceFamilySchema,
  budgetOccurrencePageSchema,
} from "../../packages/core/src/budget-occurrence-pages.js";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  historyTransactionPageSchema,
  assembleHistoryTransactionPages,
} from "../../packages/core/src/history-transactions.js";
import { DisposableDatabase } from "../../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "../database-inputs.js";
import { migrationTransaction } from "../policy/migrations.js";
import { budget, claims, fixture, id, json } from "./mutation-fixture.js";
import { seed, schedules, dependencies } from "./account-deletion-fixture.js";

const request = {
  budgetId: budget,
  historyId: id(90),
  expectedVersion: 1,
  expectedScopeRevision: 0,
};
const pageRequest = { ...request, afterId: null };
const rows = fixture + seed + schedules + dependencies;
const payment = `INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state,history_id,version) VALUES
 ('${id(81)}','${budget}','${id(52)}','${id(62)}','${id(62)}',1,'2026-10-01',25,'manual','applied','${id(90)}',2);`;
const lastJson = (output: string): unknown =>
  JSON.parse(output.split("\n").at(-2) ?? "");
describe("authorized pinned archived payments", () => {
  let database: DisposableDatabase;
  beforeAll(async () => {
    database = await DisposableDatabase.create();
    try {
      await database.sql(
        readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
      );
      const { manifest, sources } = readMigrations(process.cwd());
      await database.sql(migrationTransaction(manifest, "hosted", sources));
    } catch (error) {
      await database.dispose();
      throw error;
    }
  });
  afterAll(async () => {
    if (database) await database.dispose();
  });
  async function read(actor = 1, extra = "", target: unknown = pageRequest) {
    return historyTransactionPageSchema.parse(
      lastJson(
        await database.sql(
          `BEGIN;${rows}${payment}${extra}${claims(actor)}SELECT public.fn_history_transactions_read(${json(target)});ROLLBACK;`,
        ),
      ),
    );
  }
  async function refuses(
    message: string,
    code: string,
    target: unknown = pageRequest,
    actor: number | null = 1,
    extra = "",
  ) {
    await database.sql(`BEGIN;${rows}${payment}${extra}${actor === null ? "SET LOCAL ROLE authenticated;" : claims(actor)}
      DO $assert$ BEGIN BEGIN PERFORM public.fn_history_transactions_read(${json(target)});
      EXCEPTION WHEN OTHERS THEN IF SQLSTATE='${code}' AND SQLERRM='${message}' THEN RETURN;END IF;RAISE;END;
      RAISE EXCEPTION 'Expected history payment refusal';END $assert$;ROLLBACK;`);
  }
  it.each([1, 6])(
    "reader %s pins actual SQL history and its complete archived payments",
    async (actor) => {
      const reads = budgetOccurrenceFamilySchema.options
        .map(
          (family) =>
            `public.fn_budget_occurrences_read(${json({ budgetId: budget, family, afterId: null, expectedScopeRevision: null })})`,
        )
        .join(",");
      const result = z
        .strictObject({
          snapshot: budgetOccurrencePageSchema.array(),
          archive: historyTransactionPageSchema,
        })
        .parse(
          lastJson(
            await database.sql(
              `BEGIN;${rows}${payment}${claims(actor)}SELECT jsonb_build_object('snapshot',jsonb_build_array(${reads}),'archive',public.fn_history_transactions_read(${json(pageRequest)}));ROLLBACK;`,
            ),
          ),
        );
      const snapshot = assembleBudgetOccurrencePages(budget, result.snapshot);
      const baseline = historyViewBaseline(snapshot, request.historyId);
      expect(baseline.request).toEqual(request);
      const archive = assembleHistoryTransactionPages(baseline.request, [
        result.archive,
      ]);
      const payments = historyViewPayments(baseline, archive);
      expect(historyPaymentPresentation(baseline, archive)).toMatchObject({
        actualAmount: 25,
        plannedAmount: 10,
        recordedAmount: -10,
        splitAmount: true,
        difference: 15,
        progress: { progress: 250, progressWidth: 100, progressTone: "danger" },
      });
      expect(payments).toEqual(result.archive.items);
      expect(payments.map((row) => row.id)).toEqual([id(81)]);
      expect(baseline.history.transactionIds).toEqual([id(81)]);
      expect(Object.isFrozen(baseline.history.accountSnapshot)).toBe(true);
      expect(Object.isFrozen(payments[0])).toBe(true);
      expect(() =>
        historyViewPayments(baseline, {
          ...archive,
          scopeRevision: archive.scopeRevision + 1,
        }),
      ).toThrow();
    },
  );
  it.each([1, 2, 4, 6])(
    "reader %s sees exact archived fields without changing financial rows",
    async (actor) => {
      const result = await read(actor);
      expect(result).toMatchObject({
        budgetId: budget,
        permission: actor === 6 ? "view" : actor === 2 ? "edit" : "owner",
        scopeRevision: 0,
        history: {
          id: id(90),
          version: 1,
          flowId: id(52),
          scheduleId: id(62),
          position: 1,
        },
        afterId: null,
        nextAfterId: null,
        totalCount: 1,
      });
      expect(result.items).toHaveLength(1);
      expect(result.items[0]).toMatchObject({
        id: id(81),
        budgetId: budget,
        historyId: id(90),
        flowId: id(52),
        scheduleId: id(62),
        position: 1,
        date: "2026-10-01",
        amount: 25,
        source: "manual",
        balanceState: "applied",
        version: 2,
      });
    },
  );
  it("returns complete empty history and detached archived payments", async () => {
    const empty = await read(6, "", { ...pageRequest, historyId: id(91) });
    expect(empty).toMatchObject({
      history: { flowId: null },
      totalCount: 0,
      items: [],
      nextAfterId: null,
    });
    const detached = await read(
      6,
      `UPDATE public.transactions SET flow_id=NULL,schedule_id='${id(69)}',live_schedule_id=NULL,history_id='${id(91)}' WHERE id='${id(81)}';`,
      { ...pageRequest, historyId: id(91) },
    );
    expect(detached.items[0]).toMatchObject({
      flowId: null,
      scheduleId: id(69),
      historyId: id(91),
    });
  });
  it.each(["bank-reconciled", "receipt"])(
    "keeps protected %s payments readable",
    async (source) => {
      const extra =
        source === "bank-reconciled"
          ? `INSERT INTO public.source_identities(id,budget_id,account_id,source,source_account_key,source_key,canonical_content,transaction_id)
      VALUES ('${id(220)}','${budget}','${id(30)}','file','synthetic-history','synthetic-row','{}','${id(81)}');
      UPDATE public.transactions SET source='bank-reconciled',source_identity='${id(220)}' WHERE id='${id(81)}';`
          : `INSERT INTO public.receipts(id,budget_id,currency,schedule_id,live_schedule_id,position,paid_from_account_id) VALUES ('${id(230)}','${budget}','JPY','${id(62)}','${id(62)}',1,'${id(30)}');
       UPDATE public.transactions SET source='receipt',receipt_id='${id(230)}' WHERE id='${id(81)}';`;
      const result = await read(6, extra + "SET CONSTRAINTS ALL IMMEDIATE;");
      expect(result.items[0]).toMatchObject({
        source,
        sourceIdentity: source === "bank-reconciled" ? id(220) : null,
        receiptId: source === "receipt" ? id(230) : null,
      });
    },
  );
  it("assembles more than 100 payments through exact ascending pages", async () => {
    const extra = `INSERT INTO public.transactions(id,budget_id,flow_id,schedule_id,live_schedule_id,position,date,amount,source,balance_state,history_id)
      SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'${budget}','${id(52)}','${id(62)}','${id(62)}',1,'2026-10-01',n,'manual','applied','${id(90)}' FROM generate_series(1000,1100) n;`;
    const first = await read(6, extra);
    expect(first.items).toHaveLength(100);
    expect(first.totalCount).toBe(102);
    expect(first.nextAfterId).toBe(first.items.at(-1)!.id);
    const last = await read(6, extra, {
      ...pageRequest,
      afterId: first.nextAfterId,
    });
    expect(last.items).toHaveLength(2);
    const result = assembleHistoryTransactionPages(request, [first, last]);
    expect(result.items.map((row) => row.id)).toEqual([
      id(81),
      ...Array.from({ length: 101 }, (_, n) => id(1000 + n)),
    ]);
    expect(last.nextAfterId).toBeNull();
  });
  it.each([
    null,
    {},
    { ...pageRequest, extra: true },
    { ...pageRequest, historyId: "invalid" },
    { ...pageRequest, historyId: null },
    { ...pageRequest, expectedVersion: 0 },
    { ...pageRequest, expectedVersion: null },
    { ...pageRequest, expectedVersion: 1.5 },
    { ...pageRequest, expectedScopeRevision: null },
    { ...pageRequest, expectedScopeRevision: -1 },
    { ...pageRequest, expectedScopeRevision: "0" },
    { ...pageRequest, afterId: "invalid" },
    { ...pageRequest, budgetId: null },
  ])("strictly rejects malformed input %#", async (target) => {
    await refuses("EB_INVALID_INPUT", "22023", target);
  });
  it.each([3, 5])("does not grant budget data to actor %s", async (actor) => {
    await refuses(
      actor === 3 ? "EB_MEMBERSHIP_REQUIRED" : "EB_DENIED",
      "42501",
      pageRequest,
      actor,
    );
  });
  it("requires a current authenticated session", async () => {
    await refuses("EB_UNAUTHENTICATED", "42501", pageRequest, null);
  });
  it("checks current membership before returning archived values", async () => {
    await refuses(
      "EB_DENIED",
      "42501",
      pageRequest,
      6,
      `DELETE FROM public.budget_access WHERE user_id='${id(6)}';`,
    );
  });
  it.each([id(999), id(92)])(
    "hides missing or foreign history %s",
    async (historyId) => {
      const extra =
        historyId === id(92)
          ? `INSERT INTO public.budgets(id,name,currency) VALUES ('${id(21)}','Synthetic foreign','JPY');INSERT INTO public.history(id,budget_id,flow_id,schedule_id,position,status,due_date,pay_on_date,name,amount,account_snapshot,category_snapshot,schedule_snapshot) SELECT '${id(92)}','${id(21)}',NULL,'${id(99)}',position,status,due_date,pay_on_date,name,amount,account_snapshot,category_snapshot,jsonb_set(schedule_snapshot,'{id}',to_jsonb('${id(99)}'::text)) FROM public.history WHERE id='${id(91)}';`
          : "";
      await refuses(
        "EB_HISTORY_NOT_FOUND",
        "23503",
        { ...pageRequest, historyId },
        6,
        extra,
      );
    },
  );
  it.each([{ expectedVersion: 2 }, { expectedScopeRevision: 1 }])(
    "refuses stale pinned context %j",
    async (patch) => {
      await refuses("EB_VERSION_CONFLICT", "P0001", {
        ...pageRequest,
        ...patch,
      });
    },
  );
  it.each([id(80), id(999)])(
    "refuses cursor outside selected history %s",
    async (afterId) => {
      await refuses("EB_DENIED", "42501", { ...pageRequest, afterId });
    },
  );
  it("restricts function execution and hardens the definer search path", async () => {
    const result: unknown = JSON.parse(
      await database.sql(`SELECT jsonb_build_object('authenticated',has_function_privilege('authenticated','public.fn_history_transactions_read(jsonb)','EXECUTE'),
      'anon',has_function_privilege('anon','public.fn_history_transactions_read(jsonb)','EXECUTE'),
      'service',has_function_privilege('service_role','public.fn_history_transactions_read(jsonb)','EXECUTE'),
      'definer',prosecdef,'volatility',provolatile,'settings',proconfig) FROM pg_proc WHERE oid='public.fn_history_transactions_read(jsonb)'::regprocedure;`),
    );
    expect(result).toEqual({
      authenticated: true,
      anon: false,
      service: false,
      definer: true,
      volatility: "s",
      settings: ["search_path=pg_catalog"],
    });
  });
});

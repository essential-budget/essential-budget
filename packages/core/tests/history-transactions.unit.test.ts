import { describe, expect, it } from "vitest";
import {
  historyTransactionsRequestSchema,
  historyTransactionPageSchema,
  matchesHistoryTransactionPage,
  advanceHistoryTransactionPage,
  assembleHistoryTransactionPages,
  type HistoryTransactionPage,
} from "../src/history-transactions.js";
import { payment } from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";

const request = {
  budgetId: id(20),
  historyId: id(90),
  expectedVersion: 1,
  expectedScopeRevision: 7,
};
const pageRequest = { ...request, afterId: null };
function page(patch: Record<string, unknown> = {}): HistoryTransactionPage {
  return historyTransactionPageSchema.parse({
    budgetId: id(20),
    permission: "view",
    scopeRevision: 7,
    history: {
      id: id(90),
      version: 1,
      flowId: id(1),
      scheduleId: id(2),
      position: 1,
    },
    afterId: null,
    nextAfterId: null,
    totalCount: 1,
    items: [{ ...payment(), historyId: id(90) }],
    ...patch,
  });
}
function sequence() {
  return [
    page({ totalCount: 2, nextAfterId: id(80) }),
    page({
      totalCount: 2,
      afterId: id(80),
      items: [{ ...payment(81), historyId: id(90) }],
    }),
  ];
}
describe("pinned archived transaction reads", () => {
  it("requires both exact original versions and rejects injected identity", () => {
    expect(historyTransactionsRequestSchema.parse(request)).toEqual(request);
    for (const value of [
      null,
      {},
      { ...request, expectedVersion: 0 },
      { ...request, expectedScopeRevision: null },
      { ...request, expectedScopeRevision: -1 },
      { ...request, userId: id(1) },
    ])
      expect(historyTransactionsRequestSchema.safeParse(value).success).toBe(
        false,
      );
  });
  it("assembles detached immutable input into complete ordered original entities", () => {
    const pages = freeze(sequence());
    const result = assembleHistoryTransactionPages(freeze(request), pages);
    expect(result).toEqual({
      budgetId: id(20),
      permission: "view",
      scopeRevision: 7,
      history: pages[0]!.history,
      totalCount: 2,
      items: pages.flatMap((row) => row.items),
    });
    result.items[0]!.amount = 999;
    expect(pages[0]!.items[0]!.amount).toBe(25);
  });
  it("accepts complete empty and multi-row pages", () => {
    expect(
      assembleHistoryTransactionPages(request, [
        page({ items: [], totalCount: 0 }),
      ]).items,
    ).toEqual([]);
    const rows = sequence().flatMap((row) => row.items);
    expect(
      assembleHistoryTransactionPages(request, [
        page({ items: rows, totalCount: 2 }),
      ]).items,
    ).toEqual(rows);
  });
  it.each(["bank-reconciled", "receipt"] as const)(
    "preserves protected %s original fields for inspection",
    (source) => {
      const row = {
        ...payment(),
        historyId: id(90),
        source,
        sourceIdentity: id(88),
        receiptId: id(89),
      };
      expect(
        assembleHistoryTransactionPages(request, [page({ items: [row] })])
          .items,
      ).toEqual([row]);
    },
  );
  it("retains detached history and transaction references", () => {
    const original = page();
    const detached = page({
      history: { ...original.history, flowId: null },
      items: [{ ...original.items[0]!, flowId: null }],
    });
    expect(
      assembleHistoryTransactionPages(request, [detached]).history.flowId,
    ).toBeNull();
  });
  it("rejects foreign, unrelated, unordered, oversized and nonadvancing rows", () => {
    const original = page();
    const row = original.items[0]!;
    const badRows = [
      { ...row, budgetId: id(21) },
      { ...row, historyId: null },
      { ...row, flowId: id(3) },
      { ...row, scheduleId: id(3) },
      { ...row, position: 2 },
    ];
    for (const value of [
      ...badRows.map((item) => ({ ...original, items: [item] })),
      { ...original, totalCount: 2, items: [{ ...row, id: id(81) }, row] },
      { ...original, totalCount: 2, items: [row, row] },
      { ...original, afterId: row.id },
      { ...original, totalCount: 0 },
      { ...original, nextAfterId: id(81) },
      { ...original, nextAfterId: row.id },
      { ...original, items: [], nextAfterId: row.id },
      {
        ...original,
        totalCount: 101,
        items: Array.from({ length: 101 }, (_, n) => ({
          ...row,
          id: id(100 + n),
        })),
      },
      { ...original, extra: true },
    ])
      expect(historyTransactionPageSchema.safeParse(value).success).toBe(false);
  });
  it("correlates each original identity, version and cursor", () => {
    const original = page();
    expect(matchesHistoryTransactionPage(pageRequest, original)).toBe(true);
    for (const value of [
      null,
      { ...pageRequest, budgetId: id(21) },
      { ...pageRequest, historyId: id(91) },
      { ...pageRequest, expectedVersion: 2 },
      { ...pageRequest, expectedScopeRevision: 8 },
      { ...pageRequest, afterId: id(79) },
    ])
      expect(matchesHistoryTransactionPage(value, original)).toBe(false);
    expect(matchesHistoryTransactionPage(pageRequest, null)).toBe(false);
    expect(() =>
      advanceHistoryTransactionPage(
        { ...pageRequest, expectedVersion: 2 },
        original,
        { received: 0, totalCount: null },
      ),
    ).toThrow("invalid_input");
  });
  it("refuses incomplete, duplicate, shifted and mixed authority traversals", () => {
    const [first, last] = sequence() as [
      HistoryTransactionPage,
      HistoryTransactionPage,
    ];
    const changed = (patch: Partial<HistoryTransactionPage["history"]>) => ({
      ...last,
      history: { ...last.history, ...patch },
      items: last.items.map((row) => ({ ...row, ...patch })),
    });
    for (const pages of [
      [],
      [first],
      [page(), page()],
      [first, first],
      [first, { ...last, permission: "edit" as const }],
      [first, changed({ flowId: null })],
      [first, changed({ scheduleId: id(3) })],
      [first, changed({ position: 2 })],
      [first, { ...last, scopeRevision: 8 }],
      [first, { ...last, history: { ...last.history, version: 2 } }],
      [first, { ...last, totalCount: 3 }],
    ])
      expect(() => assembleHistoryTransactionPages(request, pages)).toThrow();
  });
});

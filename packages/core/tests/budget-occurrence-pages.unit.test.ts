import { describe, expect, it } from "vitest";
import {
  advanceBudgetOccurrencePage,
  assembleBudgetOccurrencePages,
  budgetOccurrenceFamilySchema,
  budgetOccurrencePageRequestSchema,
  budgetOccurrencePageSchema,
  matchesBudgetOccurrencePage,
  type BudgetOccurrencePage,
  type BudgetOccurrencePageRequest,
} from "../src/budget-occurrence-pages.js";
import { snapshot, history } from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";

const request: BudgetOccurrencePageRequest = {
  budgetId: id(20),
  family: "history",
  afterId: null,
  expectedScopeRevision: null,
};
function page(patch: Record<string, unknown> = {}): BudgetOccurrencePage {
  return budgetOccurrencePageSchema.parse({
    budgetId: id(20),
    permission: "view",
    scopeRevision: 7,
    family: "history",
    afterId: null,
    nextAfterId: null,
    totalCount: 1,
    items: [history()],
    ...patch,
  });
}
function complete(): BudgetOccurrencePage[] {
  const data = snapshot();
  return budgetOccurrenceFamilySchema.options.map((family) =>
    budgetOccurrencePageSchema.parse({
      budgetId: data.budgetId,
      permission: data.permission,
      scopeRevision: data.scopeRevision,
      family,
      afterId: null,
      nextAfterId: null,
      totalCount: data[family].length,
      items: data[family],
    }),
  );
}
describe("bounded occurrence pages and complete assembly", () => {
  it("assembles all six strict row families without mutating them", () => {
    const pages = complete();
    expect(assembleBudgetOccurrencePages(id(20), freeze(pages))).toEqual(
      snapshot(),
    );
  });
  it("advances a counted history sequence and preserves complete frozen context", () => {
    const first = page({ totalCount: 2, nextAfterId: id(90) });
    const next = advanceBudgetOccurrencePage(freeze(request), freeze(first), {
      received: 0,
      totalCount: null,
    });
    expect(next).toEqual({
      progress: { received: 1, totalCount: 2 },
      next: { ...request, afterId: id(90), expectedScopeRevision: 7 },
    });
    const second = page({
      afterId: id(90),
      totalCount: 2,
      items: [{ ...history(), id: id(91), position: 2, transactionIds: [] }],
    });
    expect(
      advanceBudgetOccurrencePage(next.next!, second, next.progress),
    ).toEqual({ progress: { received: 2, totalCount: 2 }, next: null });
    const pages = complete().filter((row) => row.family !== "history");
    expect(
      assembleBudgetOccurrencePages(id(20), [first, ...pages, second]).history,
    ).toEqual([...first.items, ...second.items]);
  });
  it("accepts empty families and multiple ascending rows in one page", () => {
    const empty = page({ totalCount: 0, items: [] });
    expect(
      advanceBudgetOccurrencePage(request, empty, {
        received: 0,
        totalCount: null,
      }).next,
    ).toBeNull();
    expect(
      page({
        totalCount: 2,
        items: [
          history(),
          { ...history(), id: id(91), position: 2, transactionIds: [] },
        ],
      }).items,
    ).toHaveLength(2);
  });
  it("requires strict fenced continuation requests", () => {
    expect(budgetOccurrencePageRequestSchema.parse(request)).toEqual(request);
    expect(
      budgetOccurrencePageRequestSchema.parse({
        ...request,
        afterId: id(90),
        expectedScopeRevision: 0,
      }),
    ).toMatchObject({ expectedScopeRevision: 0 });
    for (const invalid of [
      null,
      {},
      { ...request, afterId: id(90) },
      { ...request, family: "unknown" },
      { ...request, expectedScopeRevision: -1 },
      { ...request, userId: id(1) },
    ])
      expect(budgetOccurrencePageRequestSchema.safeParse(invalid).success).toBe(
        false,
      );
  });
  it("rejects foreign, unordered, repeated, oversized or inconsistent page rows", () => {
    const valid = page();
    for (const invalid of [
      { ...valid, items: [{ ...history(), budgetId: id(21) }] },
      {
        ...valid,
        totalCount: 2,
        items: [{ ...history(), id: id(91) }, history()],
      },
      { ...valid, totalCount: 2, items: [history(), history()] },
      { ...valid, afterId: id(90) },
      { ...valid, totalCount: 0 },
      { ...valid, nextAfterId: id(91) },
      { ...valid, nextAfterId: id(90) },
      { ...valid, totalCount: 1, items: [], nextAfterId: id(90) },
      {
        ...valid,
        totalCount: 101,
        items: Array.from({ length: 101 }, (_, n) => ({
          ...history(),
          id: id(100 + n),
        })),
      },
      { ...valid, extra: true },
    ])
      expect(budgetOccurrencePageSchema.safeParse(invalid).success).toBe(false);
  });
  it("correlates budget, family, cursor and an optional exact revision", () => {
    const result = page();
    expect(matchesBudgetOccurrencePage(request, result)).toBe(true);
    expect(
      matchesBudgetOccurrencePage(
        { ...request, expectedScopeRevision: 7 },
        result,
      ),
    ).toBe(true);
    for (const invalid of [
      null,
      { ...request, budgetId: id(21) },
      { ...request, family: "accounts" },
      { ...request, afterId: id(89), expectedScopeRevision: 7 },
      { ...request, expectedScopeRevision: 8 },
    ])
      expect(matchesBudgetOccurrencePage(invalid, result)).toBe(false);
    expect(matchesBudgetOccurrencePage(request, null)).toBe(false);
  });
  it("refuses count changes, missing tails, overflow and impossible progress", () => {
    const first = page({ totalCount: 3, nextAfterId: id(90) });
    const nextRequest = {
      ...request,
      afterId: id(90),
      expectedScopeRevision: 7,
    };
    const last = page({
      totalCount: 3,
      afterId: id(90),
      items: [{ ...history(), id: id(91) }],
    });
    for (const [target, result, progress] of [
      [
        { ...request, budgetId: id(21) },
        first,
        { received: 0, totalCount: null },
      ],
      [request, first, { received: 1, totalCount: null }],
      [request, first, { received: 0, totalCount: 3 }],
      [nextRequest, last, { received: 0, totalCount: 3 }],
      [nextRequest, last, { received: 1, totalCount: null }],
      [nextRequest, last, { received: 1, totalCount: 4 }],
      [nextRequest, last, { received: 1, totalCount: 3 }],
      [nextRequest, last, { received: 3, totalCount: 3 }],
      [
        nextRequest,
        { ...last, totalCount: Number.MAX_SAFE_INTEGER },
        {
          received: Number.MAX_SAFE_INTEGER,
          totalCount: Number.MAX_SAFE_INTEGER,
        },
      ],
      [
        nextRequest,
        { ...last, nextAfterId: id(91) },
        { received: 2, totalCount: 3 },
      ],
    ] as const)
      expect(() =>
        advanceBudgetOccurrencePage(target, result, progress),
      ).toThrow("invalid_input");
  });
  it("rejects missing families, unfinished or additional pages and mixed scope", () => {
    const pages = complete();
    const first = page({ totalCount: 2, nextAfterId: id(90) });
    const invalidPages: BudgetOccurrencePage[][] = [
      [],
      pages.slice(1),
      [...pages, pages[0]!],
      [...pages.filter((row) => row.family !== "history"), first],
      pages.map((row, index) =>
        index === 0 ? { ...row, permission: "edit" as const } : row,
      ),
      pages.map((row, index) =>
        index === 0 ? { ...row, scopeRevision: 8 } : row,
      ),
      pages.map((row, index) =>
        index === 0
          ? { ...row, budgetId: id(21), items: [], totalCount: 0 }
          : row,
      ),
    ];
    for (const invalid of invalidPages)
      expect(() => assembleBudgetOccurrencePages(id(20), invalid)).toThrow();
  });
  it("still enforces complete history and parent integrity after page assembly", () => {
    const pages = complete();
    const flowPage = pages.find((row) => row.family === "flows")!;
    if (flowPage.family !== "flows")
      throw new Error("Synthetic flow page missing");
    flowPage.items[0]!.schedules[0]!.resolvedPositions = [1];
    expect(() => assembleBudgetOccurrencePages(id(20), pages)).toThrow();
    expect(() => assembleBudgetOccurrencePages(id(21), complete())).toThrow(
      "invalid_input",
    );
  });
});

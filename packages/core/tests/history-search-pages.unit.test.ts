import { describe, expect, it } from "vitest";
import {
  historySearchPageRequestSchema,
  historySearchPageSchema,
  historySearchRevisionSchema,
  historySearchStatusesSchema,
  matchesHistorySearchPage,
  advanceHistorySearchPage,
  assembleHistorySearchPages,
  type HistorySearchPage,
  type HistorySearchPageRequest,
} from "../src/history-search-pages.js";
import { history } from "./budget-occurrences-fixture.js";
import { id } from "./fixtures.js";

const revision = { generation: 0, afterId: null, completed: true };
const request = {
  budgetId: id(20),
  query: { kind: "text" as const, text: '"grocery store" OR rent -refund' },
  statuses: ["resolved" as const, "deleted" as const],
  expectedScopeRevision: null,
  expectedSearchRevision: null,
};
const firstRequest = { ...request, after: null };
function row(number: number) {
  return { ...history(), id: id(number), position: number, transactionIds: [] };
}
function cursor(value: ReturnType<typeof row>) {
  return { id: value.id, createdAt: value.createdAt };
}
function page(
  items = [row(300)],
  patch: Partial<HistorySearchPage> = {},
): HistorySearchPage {
  return {
    budgetId: request.budgetId,
    permission: "view",
    scopeRevision: 7,
    searchRevision: { ...revision },
    query: request.query,
    statuses: [...request.statuses],
    after: null,
    nextAfter: null,
    totalCount: items.length,
    items,
    ...patch,
  };
}
function pair() {
  const first = page([row(300)], {
    totalCount: 2,
    nextAfter: cursor(row(300)),
  });
  const second = page([row(200)], { after: cursor(row(300)), totalCount: 2 });
  return { first, second };
}

describe("History search wire boundaries", () => {
  it("canonicalizes a complete status set while preserving empty selection", () => {
    expect(historySearchStatusesSchema.parse(["deleted", "resolved"])).toEqual([
      "resolved",
      "deleted",
    ]);
    expect(historySearchStatusesSchema.parse([])).toEqual([]);
    for (const value of [
      ["resolved", "resolved"],
      ["other"],
      ["resolved", "deleted", "resolved"],
    ])
      expect(historySearchStatusesSchema.safeParse(value).success).toBe(false);
  });
  it("validates absent and running/completed reindex generations", () => {
    for (const value of [
      revision,
      { generation: 2, afterId: id(4), completed: false },
      { generation: 2, afterId: null, completed: true },
    ])
      expect(historySearchRevisionSchema.parse(value)).toEqual(value);
    for (const value of [
      { ...revision, completed: false },
      { ...revision, afterId: id(4) },
      { ...revision, generation: -1 },
      { ...revision, extra: true },
    ])
      expect(historySearchRevisionSchema.safeParse(value).success).toBe(false);
  });
  it("requires both revisions whenever a chronological cursor advances", () => {
    const after = cursor(row(300));
    expect(historySearchPageRequestSchema.parse(firstRequest)).toEqual(
      firstRequest,
    );
    for (const change of [
      {},
      { expectedScopeRevision: 7 },
      { expectedSearchRevision: revision },
    ])
      expect(
        historySearchPageRequestSchema.safeParse({
          ...firstRequest,
          after,
          ...change,
        }).success,
      ).toBe(false);
    expect(
      historySearchPageRequestSchema.parse({
        ...firstRequest,
        after,
        expectedScopeRevision: 7,
        expectedSearchRevision: revision,
      }).after,
    ).toEqual(after);
  });
  it("uses chronological descending order before the actual UUID tie-break", () => {
    const newer = { ...row(100), createdAt: "2026-02-01T00:00:00.000Z" };
    const older = row(300);
    expect(historySearchPageSchema.parse(page([newer, older])).items).toEqual([
      newer,
      older,
    ]);
    expect(
      historySearchPageSchema.safeParse(page([older, newer])).success,
    ).toBe(false);
    expect(
      historySearchPageSchema
        .parse(page([row(300), row(200)]))
        .items.map((value) => value.id),
    ).toEqual([id(300), id(200)]);
    expect(
      historySearchPageSchema.safeParse(page([row(200), row(300)])).success,
    ).toBe(false);
  });
  const invalid: [string, (input: HistorySearchPage) => void][] = [
    [
      "foreign row",
      (p) => {
        p.items[0]!.budgetId = id(99);
      },
    ],
    [
      "excluded status",
      (p) => {
        p.statuses = ["deleted"];
      },
    ],
    [
      "duplicate ID",
      (p) => {
        p.items.push({ ...p.items[0]! });
        p.totalCount++;
      },
    ],
    [
      "row before cursor",
      (p) => {
        p.after = cursor(row(200));
      },
    ],
    [
      "count below items",
      (p) => {
        p.totalCount = 0;
      },
    ],
    [
      "empty continuation",
      (p) => {
        p.items = [];
        p.nextAfter = cursor(row(300));
        p.totalCount = 1;
      },
    ],
    [
      "unnecessary continuation",
      (p) => {
        p.nextAfter = cursor(row(300));
      },
    ],
    [
      "wrong next identity",
      (p) => {
        p.totalCount = 2;
        p.nextAfter = cursor(row(301));
      },
    ],
    [
      "oversized page",
      (p) => {
        p.items = Array.from({ length: 101 }, (_, i) => row(1000 - i));
        p.totalCount = 101;
      },
    ],
    [
      "unsafe count",
      (p) => {
        p.totalCount = Number.MAX_SAFE_INTEGER + 1;
      },
    ],
  ];
  it.each(invalid)("rejects %s", (_label, modify) => {
    const result = page();
    modify(result);
    expect(historySearchPageSchema.safeParse(result).success).toBe(false);
  });
});

describe("exact History search page correlation", () => {
  it("correlates both captured and caller-pinned first-page revisions", () => {
    expect(matchesHistorySearchPage(firstRequest, page())).toBe(true);
    expect(
      matchesHistorySearchPage(
        {
          ...firstRequest,
          expectedScopeRevision: 7,
          expectedSearchRevision: revision,
        },
        page(),
      ),
    ).toBe(true);
    expect(matchesHistorySearchPage({}, page())).toBe(false);
    expect(matchesHistorySearchPage(firstRequest, {})).toBe(false);
  });
  const mismatches: [
    string,
    (r: HistorySearchPageRequest, p: HistorySearchPage) => void,
  ][] = [
    [
      "budget",
      (_r, p) => {
        p.budgetId = id(99);
        p.items[0]!.budgetId = id(99);
      },
    ],
    [
      "query",
      (_r, p) => {
        p.query = { kind: "text", text: "changed" };
      },
    ],
    [
      "status set",
      (_r, p) => {
        p.statuses = ["resolved"];
      },
    ],
    [
      "unexpected cursor",
      (_r, p) => {
        p.after = cursor(row(400));
      },
    ],
    [
      "missing cursor",
      (r) => {
        r.after = cursor(row(400));
      },
    ],
    [
      "different cursor",
      (r, p) => {
        r.after = cursor(row(500));
        p.after = cursor(row(400));
      },
    ],
    [
      "budget revision",
      (_r, p) => {
        p.scopeRevision++;
      },
    ],
    [
      "reindex generation",
      (_r, p) => {
        p.searchRevision = { generation: 1, afterId: null, completed: false };
      },
    ],
  ];
  it.each(mismatches)("rejects mismatched %s", (_label, modify) => {
    const r: HistorySearchPageRequest = {
      ...firstRequest,
      expectedScopeRevision: 7,
      expectedSearchRevision: { ...revision },
    };
    const p = page();
    modify(r, p);
    expect(matchesHistorySearchPage(r, p)).toBe(false);
    expect(() =>
      advanceHistorySearchPage(r, p, { received: 0, totalCount: null }),
    ).toThrow();
  });
  it("pins both exact revisions and keeps all query fields through advancement", () => {
    const { first, second } = pair();
    const advanced = advanceHistorySearchPage(firstRequest, first, {
      received: 0,
      totalCount: null,
    });
    expect(advanced.progress).toEqual({ received: 1, totalCount: 2 });
    expect(advanced.next).toEqual({
      ...firstRequest,
      after: cursor(row(300)),
      expectedScopeRevision: 7,
      expectedSearchRevision: revision,
    });
    expect(
      advanceHistorySearchPage(advanced.next!, second, advanced.progress),
    ).toEqual({ progress: { received: 2, totalCount: 2 }, next: null });
  });
});

describe("complete History search assembly", () => {
  it("detaches complete actual rows without changing input and supports an empty result", () => {
    const { first, second } = pair();
    const before = structuredClone([first, second]);
    const result = assembleHistorySearchPages(request, [first, second]);
    expect(result).toEqual({
      budgetId: id(20),
      permission: "view",
      scopeRevision: 7,
      searchRevision: revision,
      query: request.query,
      statuses: request.statuses,
      totalCount: 2,
      items: [row(300), row(200)],
    });
    expect([first, second]).toEqual(before);
    first.items[0]!.name = "Changed input";
    expect(result.items[0]!.name).toBe("Synthetic frozen");
    expect(
      assembleHistorySearchPages({ ...request, statuses: [] }, [
        page([], { statuses: [] }),
      ]).items,
    ).toEqual([]);
  });
  it("preserves complete reachability beyond one hundred records", () => {
    const items = Array.from({ length: 205 }, (_, i) => row(1000 - i));
    const pages = [
      page(items.slice(0, 100), {
        totalCount: 205,
        nextAfter: cursor(items[99]!),
      }),
      page(items.slice(100, 200), {
        totalCount: 205,
        after: cursor(items[99]!),
        nextAfter: cursor(items[199]!),
      }),
      page(items.slice(200), { totalCount: 205, after: cursor(items[199]!) }),
    ];
    expect(assembleHistorySearchPages(request, pages).items).toEqual(items);
  });
  it("refuses incomplete, surplus, permission-changing and count-changing page sequences", () => {
    const { first, second } = pair();
    for (const pages of [
      [],
      [first],
      [first, second, second],
      [first, { ...second, permission: "owner" as const }],
      [first, { ...second, totalCount: 3 }],
    ])
      expect(() => assembleHistorySearchPages(request, pages)).toThrow();
  });
  it("refuses duplicate identities even when a forged older timestamp would pass cursor ordering", () => {
    const { first, second } = pair();
    second.items[0] = { ...row(300), createdAt: "2025-01-01T00:00:00.000Z" };
    expect(historySearchPageSchema.safeParse(second).success).toBe(true);
    expect(() =>
      assembleHistorySearchPages(request, [first, second]),
    ).toThrow();
  });
  it.each([
    { generation: 2, afterId: id(20), completed: false },
    { generation: 1, afterId: id(30), completed: false },
    { generation: 1, afterId: id(20), completed: true },
  ])("refuses changed reindex progress between actual pages %#", (token) => {
    const { first, second } = pair();
    first.searchRevision = { generation: 1, afterId: id(20), completed: false };
    second.searchRevision = token;
    expect(() =>
      assembleHistorySearchPages(request, [first, second]),
    ).toThrow();
  });
});

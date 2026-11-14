import { expect, it } from "vitest";
import {
  retainedBudgetsRequestSchema,
  retainedBudgetsPageSchema,
  matchesRetainedBudgetsPage,
} from "../src/retained-budgets.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const stamp = "2026-11-13T12:00:00.000Z";
const first = {
  budgetId: id(20),
  deletedAt: stamp,
  name: "Synthetic retained",
  currency: "JPY",
  publishedBackups: 2,
};
const second = { ...first, budgetId: id(19) };
const cursor = { budgetId: second.budgetId, deletedAt: stamp };
const request = { limit: 2, cursor: null };
const page = { budgets: [first, second], nextCursor: cursor };
it("accepts ordered pages and detaches retained labels and cursors", () => {
  expect(matchesRetainedBudgetsPage(request, page)).toBe(true);
  const parsed = retainedBudgetsPageSchema.parse(page);
  parsed.budgets[0]!.name = "Changed";
  parsed.nextCursor!.budgetId = id(10);
  expect(first.name).toBe("Synthetic retained");
  expect(cursor.budgetId).toBe(id(19));
  expect(retainedBudgetsRequestSchema.parse(request)).toEqual(request);
});
it.each([
  null,
  {},
  { limit: 0, cursor: null },
  { limit: 51, cursor: null },
  { ...request, userId: id(1) },
  { ...request, cursor: { budgetId: id(1), deletedAt: "bad" } },
])("rejects malformed request %j", (value) => {
  expect(retainedBudgetsRequestSchema.safeParse(value).success).toBe(false);
  expect(matchesRetainedBudgetsPage(value, page)).toBe(false);
});
it.each([
  null,
  {},
  { ...page, ownerId: id(1) },
  { ...page, budgets: [{ ...first, publishedBackups: 0 }] },
  {
    ...page,
    budgets: [{ ...first, publishedBackups: Number.MAX_SAFE_INTEGER + 1 }],
  },
  { ...page, budgets: [{ ...first, name: " " }] },
])("rejects malformed result %j", (value) => {
  expect(retainedBudgetsPageSchema.safeParse(value).success).toBe(false);
  expect(matchesRetainedBudgetsPage(request, value)).toBe(false);
});
it.each([
  {
    budgets: [first, second, { ...second, budgetId: id(18) }],
    nextCursor: null,
  },
  { budgets: [first, first], nextCursor: null },
  { budgets: [second, first], nextCursor: null },
  {
    budgets: [first, { ...second, deletedAt: "2026-11-14T12:00:00.000Z" }],
    nextCursor: null,
  },
  { budgets: [], nextCursor: cursor },
  {
    budgets: [first],
    nextCursor: { budgetId: first.budgetId, deletedAt: stamp },
  },
  { ...page, nextCursor: { ...cursor, budgetId: id(17) } },
  { ...page, nextCursor: { ...cursor, deletedAt: "2026-11-12T12:00:00.000Z" } },
])(
  "rejects repeated, reversed, excessive or discontinuous pages %j",
  (value) => {
    expect(matchesRetainedBudgetsPage(request, value)).toBe(false);
  },
);
it("continues an exact cursor and admits earlier timestamps regardless of identifier rank", () => {
  const nextRequest = { limit: 2, cursor };
  expect(
    matchesRetainedBudgetsPage(nextRequest, {
      budgets: [{ ...first, deletedAt: "2026-11-12T12:00:00.000Z" }],
      nextCursor: null,
    }),
  ).toBe(true);
  expect(
    matchesRetainedBudgetsPage(nextRequest, {
      budgets: [second],
      nextCursor: null,
    }),
  ).toBe(false);
  expect(
    matchesRetainedBudgetsPage(nextRequest, {
      budgets: [first],
      nextCursor: null,
    }),
  ).toBe(false);
  expect(
    matchesRetainedBudgetsPage(nextRequest, { budgets: [], nextCursor: null }),
  ).toBe(true);
  expect(
    matchesRetainedBudgetsPage(request, { budgets: [], nextCursor: null }),
  ).toBe(true);
});

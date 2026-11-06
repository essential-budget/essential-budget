import { changeReadResultSchema } from "../src/change-cursor.js";
import { expect, it } from "vitest";
import {
  combineBudgetContents,
  budgetEntryNeedsReload,
} from "../src/budget-entry.js";
const id = "00000000-0000-4000-8000-000000000001",
  other = "00000000-0000-4000-8000-000000000002";
const scope = { budgetId: id, permission: "owner", scopeRevision: 1 };
const common = {
  id,
  budgetId: id,
  name: "Synthetic",
  description: null,
  sortOrder: "1",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  version: 1,
};
const account = {
  ...common,
  balance: 123,
  type: "checking",
  iconName: null,
  bankAccountId: null,
  lastModifiedBy: null,
};
const category = { ...common, type: "expense", parentId: null, iconName: null };
const flow = {
  ...common,
  accountId: id,
  categoryId: id,
  transferToAccountId: null,
  autoPay: false,
  showProgress: false,
  spansPeriod: false,
  bankDescription: null,
  schedules: [],
};
const accounts = { ...scope, items: [account] },
  categories = { ...scope, items: [category] },
  flows = { ...scope, items: [flow] };
it("chooses the first required setup segment, otherwise the planner", () => {
  expect(
    combineBudgetContents(id, { ...accounts, items: [] }, categories, flows)
      ?.destination,
  ).toBe("accounts");
  expect(
    combineBudgetContents(id, accounts, { ...categories, items: [] }, flows)
      ?.destination,
  ).toBe("categories");
  expect(
    combineBudgetContents(id, accounts, categories, { ...flows, items: [] })
      ?.destination,
  ).toBe("flows");
  const result = combineBudgetContents(id, accounts, categories, flows)!;
  expect(result).toEqual({
    ...scope,
    accounts: [account],
    categories: [category],
    flows: [flow],
    destination: "planner",
  });
  expect(Object.isFrozen(result)).toBe(true);
  for (const rows of [result.accounts, result.categories, result.flows])
    expect(Object.isFrozen(rows)).toBe(true);
  expect(result.accounts[0]).not.toBe(account);
});
it("refuses mixed budgets, permissions and revisions without treating them as empty setup", () => {
  expect(combineBudgetContents(other, accounts, categories, flows)).toBeNull();
  expect(
    combineBudgetContents(
      id,
      accounts,
      { ...categories, permission: "view" },
      flows,
    ),
  ).toBeNull();
  expect(
    combineBudgetContents(id, accounts, categories, {
      ...flows,
      scopeRevision: 2,
    }),
  ).toBeNull();
  expect(() =>
    combineBudgetContents("bad", accounts, categories, flows),
  ).toThrow();
  expect(() =>
    combineBudgetContents(
      id,
      { ...accounts, items: [account, account] },
      categories,
      flows,
    ),
  ).toThrow();
});

it("reloads complete entry on every cursor resync and restore, retaining ordinary collection reconciliation", () => {
  const check = (input: unknown) =>
    budgetEntryNeedsReload(changeReadResultSchema.parse(input));
  const position = {
    scope: { kind: "budget" as const, id },
    afterRevision: 1,
    scopeRevision: 2,
    minimumRetainedRevision: 0,
  };
  for (const reason of [
    "history-pruned",
    "revision-ahead",
    "queue-overflow",
    "unknown-protocol",
    "revision-gap",
  ] as const)
    expect(
      check({
        ...position,
        ...(reason === "revision-ahead"
          ? { afterRevision: 3 }
          : reason === "history-pruned"
            ? { minimumRetainedRevision: 2 }
            : {}),
        state: "resync",
        reason,
      }),
    ).toBe(true);
  expect(
    check({ ...position, afterRevision: 2, state: "changes", changes: [] }),
  ).toBe(false);
  const hint = {
    entityKind: "account" as const,
    entityId: id,
    entityVersion: 2,
    scopeRevision: 2,
    operation: "upsert" as const,
    requestId: null,
  };
  expect(check({ ...position, state: "changes", changes: [hint] })).toBe(false);
  expect(
    check({
      ...position,
      state: "changes",
      changes: [hint, { ...hint, entityKind: "restore" }],
    }),
  ).toBe(true);
  expect(
    check({
      ...position,
      state: "changes",
      changes: [{ ...hint, entityKind: "budget", operation: "invalidate" }],
    }),
  ).toBe(true);
  expect(
    check({
      ...position,
      state: "changes",
      changes: [{ ...hint, entityKind: "budget" }],
    }),
  ).toBe(false);
  expect(
    check({
      ...position,
      state: "changes",
      changes: [{ ...hint, operation: "invalidate" }],
    }),
  ).toBe(false);
});

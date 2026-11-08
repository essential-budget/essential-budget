import { expect, it } from "vitest";
import {
  accountListResultSchema,
  categoryListResultSchema,
  flowListResultSchema,
  budgetContentsRequestSchema,
  matchesBudgetContentsRequest,
} from "../src/budget-contents.js";
const id = "00000000-0000-4000-8000-000000000001",
  other = "00000000-0000-4000-8000-000000000002";
const common = {
  id,
  budgetId: id,
  name: "Synthetic",
  description: null,
  sortOrder: "2",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  version: 1,
};
const account = {
  ...common,
  balance: -123,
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
const scope = { budgetId: id, permission: "view", scopeRevision: 0 };
const cases = [
  { name: "accounts", schema: accountListResultSchema, row: account },
  { name: "categories", schema: categoryListResultSchema, row: category },
  { name: "flows", schema: flowListResultSchema, row: flow },
];
it.each(cases)(
  "validates a complete scoped $name collection without imposing resource quotas",
  ({ schema, row }) => {
    const value = {
      ...scope,
      items: [row, { ...row, id: other, sortOrder: "10" }],
    };
    expect(schema.parse(value)).toEqual(value);
    expect(schema.parse({ ...scope, items: [] })).toEqual({
      ...scope,
      items: [],
    });
    for (const invalid of [
      { ...value, items: [row, row] },
      { ...value, items: [{ ...row, budgetId: other }] },
      { ...value, scopeRevision: -1 },
      { ...value, permission: "administrator" },
      { ...value, actorId: other },
      { ...value, items: [{ ...row, unknown: true }] },
      { ...value, items: [{ ...row, version: 0 }] },
    ])
      expect(schema.safeParse(invalid).success).toBe(false);
    expect(value.items[0]).toBe(row);
  },
);
it("rejects invalid financial values and correlates only the requested scope", () => {
  expect(
    accountListResultSchema.safeParse({
      ...scope,
      items: [{ ...account, balance: 0.5 }],
    }).success,
  ).toBe(false);
  expect(
    categoryListResultSchema.safeParse({
      ...scope,
      items: [{ ...category, parentId: id }],
    }).success,
  ).toBe(false);
  expect(
    flowListResultSchema.safeParse({
      ...scope,
      items: [{ ...flow, transferToAccountId: id }],
    }).success,
  ).toBe(false);
  expect(budgetContentsRequestSchema.parse({ budgetId: id })).toEqual({
    budgetId: id,
  });
  expect(
    matchesBudgetContentsRequest(
      { budgetId: id },
      { ...scope, items: [account] },
    ),
  ).toBe(true);
  for (const request of [
    null,
    {},
    { budgetId: "bad" },
    { budgetId: id, userId: other },
  ])
    expect(matchesBudgetContentsRequest(request, scope)).toBe(false);
  expect(matchesBudgetContentsRequest({ budgetId: id }, null)).toBe(false);
  expect(
    matchesBudgetContentsRequest({ budgetId: id }, { budgetId: other }),
  ).toBe(false);
});

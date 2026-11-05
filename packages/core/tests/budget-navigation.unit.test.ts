import { describe, expect, it } from "vitest";
import {
  budgetNavigationSchema,
  budgetNavigationCommandSchema,
  budgetNavigationReceiptSchema,
  matchesBudgetNavigationReceipt,
} from "../src/budget-navigation.js";

const a = "00000000-0000-4000-8000-000000000001";
const b = "00000000-0000-4000-8000-000000000002";
const requestId = "00000000-0000-4000-8000-000000000003";
const state = {
  selectedBudgetId: a,
  orderedBudgetIds: [a, b],
  version: 2,
  scopeRevision: 3,
};
const select = {
  command: "budget.select",
  requestId,
  expectedVersion: 1,
  budgetId: a,
};
const reorder = {
  command: "budget.reorder",
  requestId,
  expectedVersion: 1,
  orderedBudgetIds: [a, b],
};
const receipt = { ...state, requestId };

describe("personal budget navigation", () => {
  it("requires complete unique ordering and a selected budget inside that collection", () => {
    expect(budgetNavigationSchema.parse(state)).toEqual(state);
    expect(
      budgetNavigationSchema.parse({
        ...state,
        selectedBudgetId: null,
        orderedBudgetIds: [],
        scopeRevision: 0,
      }),
    ).toMatchObject({ selectedBudgetId: null });
    for (const input of [
      null,
      {},
      { ...state, orderedBudgetIds: [a, a] },
      { ...state, selectedBudgetId: requestId },
      { ...state, version: 0 },
      { ...state, scopeRevision: -1 },
      { ...state, scopeRevision: Number.MAX_SAFE_INTEGER + 1 },
      { ...state, userId: a },
    ])
      expect(budgetNavigationSchema.safeParse(input).success).toBe(false);
    expect(
      budgetNavigationReceiptSchema.safeParse({ ...receipt, scopeRevision: 0 })
        .success,
    ).toBe(false);
  });
  it("accepts selection, clearing and ordering with strict current-version envelopes", () => {
    for (const input of [
      select,
      { ...select, budgetId: null },
      reorder,
      { ...reorder, orderedBudgetIds: [] },
    ])
      expect(budgetNavigationCommandSchema.parse(input)).toEqual(input);
    for (const input of [
      null,
      {},
      { ...select, userId: a },
      { ...select, expectedVersion: 0 },
      { ...select, budgetId: "invalid" },
      { ...select, orderedBudgetIds: [] },
      { ...reorder, orderedBudgetIds: [b, b] },
      { ...reorder, budgetId: a },
    ])
      expect(budgetNavigationCommandSchema.safeParse(input).success).toBe(
        false,
      );
  });
  it("correlates the action, identity, resulting selection/order and unchanged or next version", () => {
    expect(matchesBudgetNavigationReceipt(select, receipt)).toBe(true);
    expect(matchesBudgetNavigationReceipt(reorder, receipt)).toBe(true);
    expect(
      matchesBudgetNavigationReceipt(select, { ...receipt, version: 1 }),
    ).toBe(true);
    expect(
      matchesBudgetNavigationReceipt(
        { ...select, budgetId: null },
        { ...receipt, selectedBudgetId: null },
      ),
    ).toBe(true);
    expect(
      matchesBudgetNavigationReceipt(
        { ...reorder, orderedBudgetIds: [] },
        { ...receipt, selectedBudgetId: null, orderedBudgetIds: [] },
      ),
    ).toBe(true);
    expect(
      matchesBudgetNavigationReceipt(
        { ...select, expectedVersion: Number.MAX_SAFE_INTEGER },
        { ...receipt, version: Number.MAX_SAFE_INTEGER },
      ),
    ).toBe(true);
    for (const [input, output] of [
      [null, receipt],
      [select, null],
      [select, { ...receipt, requestId: b }],
      [select, { ...receipt, version: 3 }],
      [{ ...select, expectedVersion: 3 }, receipt],
      [select, { ...receipt, selectedBudgetId: b }],
      [reorder, { ...receipt, orderedBudgetIds: [a] }],
      [reorder, { ...receipt, orderedBudgetIds: [b, a] }],
    ])
      expect(matchesBudgetNavigationReceipt(input, output)).toBe(false);
  });
});

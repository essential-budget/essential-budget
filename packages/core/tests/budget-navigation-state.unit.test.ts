import { describe, expect, it } from "vitest";
import { budgetNavigationCommandSchema } from "../src/budget-navigation.js";
import {
  applyBudgetNavigationRead,
  applyBudgetNavigationReceipt,
  optimisticBudgetNavigation,
} from "../src/budget-navigation-state.js";

const a = "00000000-0000-4000-8000-000000000001";
const b = "00000000-0000-4000-8000-000000000002";
const requestId = "00000000-0000-4000-8000-000000000003";
const initial = {
  selectedBudgetId: a,
  orderedBudgetIds: [a, b],
  version: 1,
  scopeRevision: 2,
};
const selection = budgetNavigationCommandSchema.parse({
  command: "budget.select",
  requestId,
  expectedVersion: 1,
  budgetId: b,
});
const ordering = budgetNavigationCommandSchema.parse({
  command: "budget.reorder",
  requestId,
  expectedVersion: 1,
  orderedBudgetIds: [b, a],
});

describe("authoritative and optimistic budget navigation", () => {
  it("copies and freezes reads, rejects malformed authority and preserves newer versions and revisions", () => {
    const source = {
      ...initial,
      orderedBudgetIds: [...initial.orderedBudgetIds],
    };
    const current = applyBudgetNavigationRead(null, source);
    source.orderedBudgetIds.reverse();
    expect(current).toEqual(initial);
    expect(Object.isFrozen(current)).toBe(true);
    expect(Object.isFrozen(current.orderedBudgetIds)).toBe(true);
    expect(() =>
      applyBudgetNavigationRead(current, {
        ...initial,
        selectedBudgetId: requestId,
      }),
    ).toThrow();
    expect(
      applyBudgetNavigationRead(current, { ...initial, scopeRevision: 1 }),
    ).toBe(current);
    const next = applyBudgetNavigationRead(current, {
      ...initial,
      version: 3,
      scopeRevision: 4,
    });
    expect(
      applyBudgetNavigationRead(next, {
        ...initial,
        version: 2,
        scopeRevision: 5,
      }),
    ).toBe(next);
    expect(
      applyBudgetNavigationRead(next, {
        ...initial,
        version: 3,
        scopeRevision: 5,
      }),
    ).toMatchObject({ scopeRevision: 5 });
    expect(
      applyBudgetNavigationRead(next, {
        ...initial,
        version: 3,
        scopeRevision: 4,
      }),
    ).toEqual(next);
  });
  it("requires correlated receipts and never lets an exact older replay rewind a newer read", () => {
    const receipt = {
      ...initial,
      requestId,
      selectedBudgetId: b,
      version: 2,
      scopeRevision: 3,
    };
    const state = applyBudgetNavigationReceipt(null, selection, receipt);
    expect(state).toEqual({
      ...initial,
      selectedBudgetId: b,
      version: 2,
      scopeRevision: 3,
    });
    expect(() =>
      applyBudgetNavigationReceipt(state, selection, {
        ...receipt,
        requestId: b,
      }),
    ).toThrow(expect.objectContaining({ code: "transport_outcome_unknown" }));
    const newer = applyBudgetNavigationRead(state, {
      ...initial,
      version: 3,
      scopeRevision: 4,
    });
    expect(applyBudgetNavigationReceipt(newer, selection, receipt)).toBe(newer);
  });
  it("previews only accessible selections and complete orders without claiming new confirmed versions", () => {
    const current = applyBudgetNavigationRead(null, initial);
    const pending = {
      command: selection,
      status: "saving" as const,
      optimistic: true,
    };
    expect(optimisticBudgetNavigation(null, [pending])).toBeNull();
    expect(optimisticBudgetNavigation(current, [])).toBe(current);
    expect(
      optimisticBudgetNavigation(current, [{ ...pending, optimistic: false }]),
    ).toBe(current);
    expect(optimisticBudgetNavigation(current, [pending])).toEqual({
      ...initial,
      selectedBudgetId: b,
    });
    expect(
      optimisticBudgetNavigation(current, [
        {
          ...pending,
          command: budgetNavigationCommandSchema.parse({
            ...selection,
            budgetId: null,
          }),
        },
      ]),
    ).toEqual({ ...initial, selectedBudgetId: null });
    expect(
      optimisticBudgetNavigation(current, [
        {
          ...pending,
          command: budgetNavigationCommandSchema.parse({
            ...selection,
            budgetId: requestId,
          }),
        },
      ]),
    ).toBe(current);
    expect(
      optimisticBudgetNavigation(current, [{ ...pending, command: ordering }]),
    ).toEqual({ ...initial, orderedBudgetIds: [b, a] });
    for (const orderedBudgetIds of [[a], [a, requestId]])
      expect(
        optimisticBudgetNavigation(current, [
          {
            ...pending,
            command: budgetNavigationCommandSchema.parse({
              ...ordering,
              orderedBudgetIds,
            }),
          },
        ]),
      ).toBe(current);
    expect(
      optimisticBudgetNavigation(current, [
        pending,
        { ...pending, command: ordering, status: "uncertain" },
      ]),
    ).toEqual({ ...initial, selectedBudgetId: b, orderedBudgetIds: [b, a] });
    expect(current).toEqual(initial);
  });
});

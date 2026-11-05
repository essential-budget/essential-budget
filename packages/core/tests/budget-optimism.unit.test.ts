import { expect, it } from "vitest";
import { initialBudgetRecords } from "../src/budget-reconciliation.js";
import {
  optimisticBudgetRows,
  budgetMutationResource,
} from "../src/budget-optimism.js";
import { budgetCommandSchema } from "../src/budgets.js";
const id = "00000000-0000-4000-8000-000000000001";
const requestId = "00000000-0000-4000-8000-000000000002";
const original = initialBudgetRecords([
  { id, name: "Original", currency: "USD", version: 4, permission: "owner" },
]);
it("layers presentation without changing confirmed versions or retaining mutable rows", () => {
  const create = budgetCommandSchema.parse({
    command: "budget.create",
    requestId,
    input: { name: "New", currency: "JPY" },
  });
  const rename = budgetCommandSchema.parse({
    command: "budget.update",
    requestId,
    budgetId: id,
    expectedVersion: 4,
    patch: { name: "Renamed" },
  });
  const currency = budgetCommandSchema.parse({
    ...rename,
    patch: { currency: "EUR" },
  });
  const removed = budgetCommandSchema.parse({
    command: "budget.delete",
    requestId,
    budgetId: id,
    expectedVersion: 4,
  });
  expect(optimisticBudgetRows(original, [])[0]?.pending).toBeNull();
  const rows = optimisticBudgetRows(original, [
    { command: rename, status: "saving" },
    { command: currency, status: "uncertain" },
    { command: create, status: "saving" },
  ]);
  expect(rows).toEqual([
    {
      id,
      name: "Renamed",
      currency: "EUR",
      version: 4,
      permission: "owner",
      pending: "uncertain",
    },
    {
      id: `pending:${requestId}`,
      name: "New",
      currency: "JPY",
      version: 1,
      permission: "owner",
      pending: "saving",
    },
  ]);
  expect(Object.isFrozen(rows)).toBe(true);
  expect(Object.isFrozen(rows[0])).toBe(true);
  expect(original.rows[0]?.name).toBe("Original");
  expect(
    optimisticBudgetRows(original, [
      { command: removed, status: "saving" },
      { command: rename, status: "saving" },
    ]),
  ).toEqual([]);
  expect(budgetMutationResource(create)).toBe(`create:${requestId}`);
  expect(budgetMutationResource(rename)).toBe(id);
});

it("journals a sample as an optimistic create without inventing committed financial data", () => {
  const sample = budgetCommandSchema.parse({
    command: "budget.sample",
    requestId,
    input: {
      name: "Presupuesto de ejemplo",
      currency: "BHD",
      language: "es",
      startDate: "2026-11-05",
    },
  });
  expect(
    optimisticBudgetRows(initialBudgetRecords([]), [
      { command: sample, status: "uncertain" },
    ]),
  ).toEqual([
    {
      id: `pending:${requestId}`,
      name: "Presupuesto de ejemplo",
      currency: "BHD",
      permission: "owner",
      version: 1,
      pending: "uncertain",
    },
  ]);
  expect(budgetMutationResource(sample)).toBe(`create:${requestId}`);
});

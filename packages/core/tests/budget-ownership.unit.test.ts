import { expect, it } from "vitest";
import {
  budgetOwnershipRequestSchema,
  budgetOwnershipSchema,
  matchesBudgetOwnership,
} from "../src/budget-ownership.js";

const budgetId = "00000000-0000-4000-8000-000000000001";
const request = { budgetId };
const result = { budgetId, version: 3, ownerCount: 2 };

it("requires a strict target and positive safe snapshot counts, without treating the read as delete authority", () => {
  expect(budgetOwnershipRequestSchema.parse(request)).toEqual(request);
  expect(budgetOwnershipSchema.parse(result)).toEqual(result);
  for (const invalid of [
    null,
    {},
    { budgetId: "foreign" },
    { ...request, userId: budgetId },
  ])
    expect(budgetOwnershipRequestSchema.safeParse(invalid).success).toBe(false);
  for (const invalid of [
    null,
    { ...result, ownerCount: 0 },
    { ...result, ownerCount: 1.5 },
    { ...result, ownerCount: Number.MAX_SAFE_INTEGER + 1 },
    { ...result, version: 0 },
    { ...result, owners: [budgetId] },
  ])
    expect(budgetOwnershipSchema.safeParse(invalid).success).toBe(false);
  expect(matchesBudgetOwnership(request, result)).toBe(true);
  expect(matchesBudgetOwnership(null, result)).toBe(false);
  expect(matchesBudgetOwnership(request, null)).toBe(false);
  expect(
    matchesBudgetOwnership(request, {
      ...result,
      budgetId: "00000000-0000-4000-8000-000000000002",
    }),
  ).toBe(false);
});

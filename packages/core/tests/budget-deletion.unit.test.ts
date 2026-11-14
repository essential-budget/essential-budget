import { expect, it } from "vitest";
import { budgetCommandSchema } from "../src/budgets.js";
import {
  budgetDeletionRequestSchema,
  budgetDeletionImpactSchema,
  matchesBudgetDeletionImpact,
} from "../src/budget-deletion.js";

const budgetId = "00000000-0000-4000-8000-000000000020";
const request = { budgetId };
const impact = {
  budgetId,
  permission: "owner",
  name: "Synthetic budget",
  version: 1,
  scopeRevision: 0,
  ownerCount: 2,
  resourceToken: "b".repeat(64),
  blockers: {
    unclassifiedData: false,
    unsupportedFiles: false,
    unsettledDeliveries: false,
    unsupportedWork: true,
  },
  affected: {
    accounts: 0,
    categories: 0,
    flows: 0,
    schedules: 0,
    occurrenceChanges: 0,
    history: 0,
    transactions: 0,
    receipts: 0,
    shoppingLists: 0,
    recipes: 0,
    bankConnections: 0,
    bankTransactions: 0,
  },
  resources: {
    files: 4,
    pinnedImages: 2,
    backupGenerations: 3,
    publishedBackups: 1,
    activeJobs: 2,
    uncertainJobs: 1,
    enabledJobSchedules: 0,
  },
};

it("accepts explicit empty content and detached current owner/resource snapshots", () => {
  const parsed = budgetDeletionImpactSchema.parse(impact);
  expect(parsed).toEqual(impact);
  parsed.affected.accounts = 1;
  parsed.resources.files = 8;
  expect(impact.affected.accounts).toBe(0);
  expect(impact.resources.files).toBe(4);
  expect(budgetDeletionRequestSchema.parse(request)).toEqual(request);
  expect(matchesBudgetDeletionImpact(request, impact)).toBe(true);
});
it.each([null, {}, { budgetId: "bad" }, { ...request, userId: budgetId }])(
  "rejects malformed or caller-supplied authority %j",
  (value) => {
    expect(budgetDeletionRequestSchema.safeParse(value).success).toBe(false);
    expect(matchesBudgetDeletionImpact(value, impact)).toBe(false);
  },
);
it.each([
  null,
  { ...impact, permission: "edit" },
  { ...impact, ownerCount: 0 },
  { ...impact, resourceToken: "invalid" },
  { ...impact, version: 0 },
  { ...impact, scopeRevision: -1 },
  { ...impact, owners: [budgetId] },
  { ...impact, affected: { ...impact.affected, flows: -1 } },
  { ...impact, resources: { ...impact.resources, activeJobs: 1.5 } },
  {
    ...impact,
    resources: { ...impact.resources, files: Number.MAX_SAFE_INTEGER + 1 },
  },
  { ...impact, resources: { ...impact.resources, pinnedImages: 5 } },
  { ...impact, resources: { ...impact.resources, publishedBackups: 4 } },
])("rejects malformed or inconsistent impact %j", (value) => {
  expect(budgetDeletionImpactSchema.safeParse(value).success).toBe(false);
  expect(matchesBudgetDeletionImpact(request, value)).toBe(false);
});
it("requires the requested budget and complete financial/resource groups", () => {
  expect(
    matchesBudgetDeletionImpact(request, {
      ...impact,
      budgetId: "00000000-0000-4000-8000-000000000021",
    }),
  ).toBe(false);
  for (const group of ["affected", "resources", "blockers"] as const) {
    for (const key of Object.keys(impact[group])) {
      const incomplete: Record<string, unknown> = { ...impact[group] };
      delete incomplete[key];
      expect(
        budgetDeletionImpactSchema.safeParse({ ...impact, [group]: incomplete })
          .success,
      ).toBe(false);
    }
  }
});

it("accepts a detached explicit disposal review while preserving legacy deletion", () => {
  const command = {
    command: "budget.delete",
    requestId: budgetId,
    budgetId,
    expectedVersion: 1,
  };
  expect(budgetCommandSchema.parse(command)).toEqual(command);
  const review = { scopeRevision: 0, resourceToken: "b".repeat(64) };
  expect(budgetCommandSchema.parse({ ...command, review })).toEqual({
    ...command,
    review,
  });
  for (const invalid of [
    null,
    {},
    { ...review, scopeRevision: -1 },
    { ...review, resourceToken: "invalid" },
    { ...review, ownerId: budgetId },
  ])
    expect(
      budgetCommandSchema.safeParse({ ...command, review: invalid }).success,
    ).toBe(false);
});

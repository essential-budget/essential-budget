import { expect, it } from "vitest";
import {
  flowDeletionRequestSchema,
  flowDeletionImpactSchema,
  matchesFlowDeletionImpact,
} from "../src/flow-deletion.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const schedule = {
  id: id(4),
  budgetId: id(2),
  flowId: id(1),
  amount: 123,
  kind: "monthly",
  oneTimeDate: null,
  startDate: "2024-01-31",
  intervalEvery: 1,
  endDate: null,
  startingPosition: 1,
  weekdays: [],
  monthDays: [32],
  resolvedPositions: [1],
  deletedPositions: [2],
  createdAt: "2024-02-29T23:59:59.123Z",
  updatedAt: "2024-02-29T23:59:59.123Z",
  version: 1,
};
const flow = {
  id: id(1),
  budgetId: id(2),
  name: "Synthetic flow",
  description: null,
  accountId: id(3),
  categoryId: id(5),
  transferToAccountId: null,
  autoPay: false,
  showProgress: false,
  spansPeriod: false,
  bankDescription: null,
  sortOrder: "1",
  createdAt: schedule.createdAt,
  updatedAt: schedule.updatedAt,
  version: 1,
  schedules: [schedule],
};

const request = { budgetId: id(2), flowId: id(1) };
const replacement = {
  id: id(8),
  budgetId: id(2),
  name: "Synthetic replacement",
  categoryId: id(5),
  version: 1,
};
const result = {
  budgetId: id(2),
  permission: "owner",
  scopeRevision: 7,
  flow,
  affected: {
    schedules: 1,
    occurrenceChanges: 2,
    resolvedOccurrences: 1,
    deletedOccurrences: 1,
    history: 2,
    transactions: 1,
    linkedReceipts: 1,
    receiptPostings: 1,
    mappedProducts: 3,
    receiptSyncRules: 1,
  },
  changedAttributes: {
    name: 1,
    description: 0,
    accountId: 1,
    categoryId: 0,
    transferToAccountId: 0,
    amount: 2,
    sortOrder: 0,
    status: 0,
    payOnDate: 0,
    paidDate: 0,
  },
  replacements: [replacement],
};
it("validates complete current impact, markers and eligible replacement summaries", () => {
  expect(flowDeletionRequestSchema.parse(request)).toEqual(request);
  expect(flowDeletionImpactSchema.parse(result)).toEqual(result);
  expect(
    flowDeletionImpactSchema.parse({
      ...result,
      permission: "edit",
      replacements: [],
    }),
  ).toMatchObject({ replacements: [] });
  expect(
    flowDeletionImpactSchema.parse({
      ...result,
      flow: { ...flow, schedules: [] },
      affected: {
        ...result.affected,
        schedules: 0,
        resolvedOccurrences: 0,
        deletedOccurrences: 0,
      },
    }).affected.schedules,
  ).toBe(0);
  for (const invalid of [
    null,
    {},
    { ...request, flowId: "invalid" },
    { ...request, actorId: id(7) },
  ])
    expect(flowDeletionRequestSchema.safeParse(invalid).success).toBe(false);
});
it("refuses malformed, foreign, duplicated or internally inconsistent impact snapshots", () => {
  for (const invalid of [
    null,
    { ...result, permission: "view" },
    { ...result, scopeRevision: Number.MAX_SAFE_INTEGER + 1 },
    { ...result, flow: { ...flow, budgetId: id(9), schedules: [] } },
    { ...result, affected: { ...result.affected, schedules: 2 } },
    { ...result, affected: { ...result.affected, resolvedOccurrences: 0 } },
    { ...result, affected: { ...result.affected, deletedOccurrences: 0 } },
    { ...result, affected: { ...result.affected, history: -1 } },
    { ...result, affected: { ...result.affected, mappedProducts: 1.5 } },
    {
      ...result,
      affected: {
        ...result.affected,
        transactions: Number.MAX_SAFE_INTEGER + 1,
      },
    },
    { ...result, affected: { schedules: 1 } },
    {
      ...result,
      changedAttributes: { ...result.changedAttributes, amount: 3 },
    },
    { ...result, changedAttributes: { ...result.changedAttributes, name: -1 } },
    {
      ...result,
      changedAttributes: { ...result.changedAttributes, future: 0 },
    },
    { ...result, replacements: [{ ...replacement, budgetId: id(9) }] },
    { ...result, replacements: [{ ...replacement, id: flow.id }] },
    { ...result, replacements: [replacement, replacement] },
    { ...result, replacements: [{ ...replacement, version: 0 }] },
    { ...result, allowedToDelete: true },
  ])
    expect(flowDeletionImpactSchema.safeParse(invalid).success).toBe(false);
});
it("correlates the exact flow and budget without treating a snapshot as write authority", () => {
  expect(matchesFlowDeletionImpact(request, result)).toBe(true);
  expect(matchesFlowDeletionImpact(null, result)).toBe(false);
  expect(matchesFlowDeletionImpact(request, null)).toBe(false);
  expect(
    matchesFlowDeletionImpact({ ...request, budgetId: id(9) }, result),
  ).toBe(false);
  expect(matchesFlowDeletionImpact({ ...request, flowId: id(9) }, result)).toBe(
    false,
  );
});

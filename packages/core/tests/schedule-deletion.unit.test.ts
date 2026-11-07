import { expect, it } from "vitest";
import {
  scheduleDeletionRequestSchema,
  scheduleDeletionImpactSchema,
  matchesScheduleDeletionImpact,
} from "../src/schedule-deletion.js";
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

const request = { budgetId: id(2), flowId: id(1), scheduleId: id(4) };
const result = {
  budgetId: id(2),
  permission: "owner",
  scopeRevision: 7,
  flow,
  scheduleId: id(4),
  affected: {
    occurrenceChanges: 2,
    resolvedOccurrences: 1,
    deletedOccurrences: 1,
    history: 2,
    transactions: 1,
    linkedReceipts: 1,
    receiptPostings: 1,
  },
};
it("validates the selected schedule and its complete current flow review", () => {
  expect(scheduleDeletionRequestSchema.parse(request)).toEqual(request);
  expect(scheduleDeletionImpactSchema.parse(result)).toEqual(result);
  expect(
    scheduleDeletionImpactSchema.parse({
      ...result,
      permission: "edit",
      flow: {
        ...flow,
        schedules: [
          {
            ...schedule,
            id: id(7),
            resolvedPositions: [],
            deletedPositions: [],
          },
          schedule,
        ],
      },
    }),
  ).toMatchObject({ scheduleId: id(4) });
  const empty = {
    ...result,
    flow: {
      ...flow,
      schedules: [{ ...schedule, resolvedPositions: [], deletedPositions: [] }],
    },
    affected: {
      occurrenceChanges: 0,
      resolvedOccurrences: 0,
      deletedOccurrences: 0,
      history: 0,
      transactions: 0,
      linkedReceipts: 0,
      receiptPostings: 0,
    },
  };
  expect(scheduleDeletionImpactSchema.parse(empty)).toEqual(empty);
  for (const invalid of [
    null,
    {},
    { ...request, scheduleId: "invalid" },
    { ...request, userId: id(7) },
    { ...request, flowId: null },
    { ...request, budgetId: 7 },
  ])
    expect(scheduleDeletionRequestSchema.safeParse(invalid).success).toBe(
      false,
    );
});
it("rejects foreign, missing and internally inconsistent schedule impact", () => {
  for (const invalid of [
    null,
    { ...result, permission: "view" },
    { ...result, scopeRevision: Number.MAX_SAFE_INTEGER + 1 },
    { ...result, flow: { ...flow, budgetId: id(9), schedules: [] } },
    { ...result, scheduleId: id(9) },
    { ...result, flow: { ...flow, schedules: [] } },
    { ...result, affected: { ...result.affected, resolvedOccurrences: 0 } },
    { ...result, affected: { ...result.affected, deletedOccurrences: 0 } },
    { ...result, affected: { ...result.affected, history: -1 } },
    {
      ...result,
      affected: {
        ...result.affected,
        transactions: Number.MAX_SAFE_INTEGER + 1,
      },
    },
    { ...result, affected: { ...result.affected, linkedReceipts: 1.5 } },
    { ...result, affected: { occurrenceChanges: 0 } },
    { ...result, affected: { ...result.affected, future: 0 } },
    { ...result, allowedToDelete: true },
  ])
    expect(scheduleDeletionImpactSchema.safeParse(invalid).success).toBe(false);
});
it("correlates every target identity before accepting an impact snapshot", () => {
  expect(matchesScheduleDeletionImpact(request, result)).toBe(true);
  expect(matchesScheduleDeletionImpact(null, result)).toBe(false);
  expect(matchesScheduleDeletionImpact(request, null)).toBe(false);
  expect(
    matchesScheduleDeletionImpact({ ...request, budgetId: id(9) }, result),
  ).toBe(false);
  expect(
    matchesScheduleDeletionImpact({ ...request, flowId: id(9) }, result),
  ).toBe(false);
  expect(
    matchesScheduleDeletionImpact({ ...request, scheduleId: id(9) }, result),
  ).toBe(false);
});

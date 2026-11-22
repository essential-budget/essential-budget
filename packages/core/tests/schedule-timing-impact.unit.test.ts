import { expect, it } from "vitest";
import {
  scheduleTimingRequestSchema,
  scheduleTimingImpactSchema,
  matchesScheduleTimingImpact,
} from "../src/schedule-timing-impact.js";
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

const timing = {
  kind: "monthly",
  startDate: "2024-02-01",
  intervalEvery: 1,
  monthDays: [32],
  startingPosition: 1,
  endDate: null,
} as const;
const request = { budgetId: id(2), flowId: id(1), scheduleId: id(4), timing };
const result = {
  timing,
  change: { kind: "reset" },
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
  expect(scheduleTimingRequestSchema.parse(request)).toEqual(request);
  expect(scheduleTimingImpactSchema.parse(result)).toEqual(result);
  expect(
    scheduleTimingImpactSchema.parse({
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
  expect(scheduleTimingImpactSchema.parse(empty)).toEqual(empty);
  for (const invalid of [
    null,
    {},
    { ...request, scheduleId: "invalid" },
    { ...request, userId: id(7) },
    { ...request, flowId: null },
    { ...request, budgetId: 7 },
  ])
    expect(scheduleTimingRequestSchema.safeParse(invalid).success).toBe(false);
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
    expect(scheduleTimingImpactSchema.safeParse(invalid).success).toBe(false);
});
it("correlates every target identity before accepting an impact snapshot", () => {
  expect(matchesScheduleTimingImpact(request, result)).toBe(true);
  expect(matchesScheduleTimingImpact(null, result)).toBe(false);
  expect(matchesScheduleTimingImpact(request, null)).toBe(false);
  expect(
    matchesScheduleTimingImpact({ ...request, budgetId: id(9) }, result),
  ).toBe(false);
  expect(
    matchesScheduleTimingImpact({ ...request, flowId: id(9) }, result),
  ).toBe(false);
  expect(
    matchesScheduleTimingImpact({ ...request, scheduleId: id(9) }, result),
  ).toBe(false);
});

it("correlates exact canonical proposed timing and all classification details", () => {
  expect(
    matchesScheduleTimingImpact(
      { ...request, timing: { ...timing, startingPosition: 2 } },
      result,
    ),
  ).toBe(false);
  const old = { ...timing, startDate: schedule.startDate };
  const zero = {
    occurrenceChanges: 0,
    resolvedOccurrences: 0,
    deletedOccurrences: 0,
    history: 0,
    transactions: 0,
    linkedReceipts: 0,
    receiptPostings: 0,
  };
  const unchanged = {
    ...result,
    timing: old,
    change: { kind: "unchanged" },
    affected: zero,
  };
  expect(scheduleTimingImpactSchema.parse(unchanged)).toEqual(unchanged);
  expect(
    scheduleTimingImpactSchema.safeParse({
      ...unchanged,
      affected: { ...zero, history: 1 },
    }).success,
  ).toBe(false);
  expect(
    scheduleTimingImpactSchema.safeParse({
      ...result,
      change: { kind: "unchanged" },
    }).success,
  ).toBe(false);
  const truncate = {
    ...result,
    timing: { ...old, endDate: "2024-01-31" },
    change: { kind: "truncate", cutoff: "2024-01-31", lastKeptPosition: 1 },
    affected: { ...zero, deletedOccurrences: 1, transactions: 1 },
  };
  expect(scheduleTimingImpactSchema.parse(truncate)).toEqual(truncate);
  for (const change of [
    { ...truncate.change, lastKeptPosition: 2 },
    { ...truncate.change, cutoff: "2024-02-01" },
    { ...truncate.change, lastKeptPosition: Number.MAX_SAFE_INTEGER + 1 },
  ])
    expect(
      scheduleTimingImpactSchema.safeParse({ ...truncate, change }).success,
    ).toBe(false);
  expect(
    scheduleTimingImpactSchema.safeParse({
      ...result,
      flow: {
        ...flow,
        schedules: [{ ...schedule, startingPosition: Number.MAX_SAFE_INTEGER }],
      },
      timing: {
        ...old,
        startingPosition: Number.MAX_SAFE_INTEGER,
        endDate: "2024-02-29",
      },
      change: {
        kind: "truncate",
        cutoff: "2024-02-29",
        lastKeptPosition: Number.MAX_SAFE_INTEGER,
      },
    }).success,
  ).toBe(false);
  const sorted = { ...result, timing: { ...timing, monthDays: [1, 32] } };
  expect(
    matchesScheduleTimingImpact(
      { ...request, timing: { ...timing, monthDays: [32, 1] } },
      sorted,
    ),
  ).toBe(true);
});

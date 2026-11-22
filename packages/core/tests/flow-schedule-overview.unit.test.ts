import { expect, it } from "vitest";
import {
  flowScheduleOverviewRequestSchema,
  flowScheduleOverviewSchema,
  matchesFlowScheduleOverview,
} from "../src/flow-schedule-overview.js";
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
const result = {
  budgetId: id(2),
  permission: "view",
  scopeRevision: 7,
  flow: { ...flow, schedules: [schedule, { ...schedule, id: id(7) }] },
  customizationCounts: [
    { scheduleId: id(7), count: 0 },
    { scheduleId: id(4), count: 3 },
  ],
};
it("returns exact current counts and closed markers to every budget reader without mutating inputs", () => {
  const before = structuredClone(result);
  expect(flowScheduleOverviewRequestSchema.parse(request)).toEqual(request);
  for (const permission of ["owner", "edit", "view"])
    expect(flowScheduleOverviewSchema.parse({ ...result, permission })).toEqual(
      { ...result, permission },
    );
  expect(result).toEqual(before);
  expect(
    flowScheduleOverviewSchema.parse({
      ...result,
      flow: { ...flow, schedules: [] },
      customizationCounts: [],
    }),
  ).toMatchObject({ customizationCounts: [] });
});
it("rejects missing, foreign or additional request fields", () => {
  for (const invalid of [
    null,
    {},
    { budgetId: id(2) },
    { flowId: id(1) },
    { ...request, flowId: "invalid" },
    { ...request, userId: id(9) },
    { ...request, expectedVersion: 2 },
  ])
    expect(flowScheduleOverviewRequestSchema.safeParse(invalid).success).toBe(
      false,
    );
});
it("requires the complete unique schedule set and safe counts within its returned budget", () => {
  for (const invalid of [
    { ...result, budgetId: id(8) },
    { ...result, permission: "administrator" },
    { ...result, scopeRevision: -1 },
    { ...result, flow: { ...result.flow, version: 0 } },
    { ...result, customizationCounts: [] },
    { ...result, customizationCounts: [{ scheduleId: id(7), count: 0 }] },
    {
      ...result,
      customizationCounts: [
        { scheduleId: id(7), count: 0 },
        { scheduleId: id(7), count: 3 },
      ],
    },
    {
      ...result,
      customizationCounts: [
        { scheduleId: id(9), count: 0 },
        { scheduleId: id(4), count: 3 },
      ],
    },
    ...[-1, 0.5, Number.MAX_SAFE_INTEGER + 1, null, "3"].map((count) => ({
      ...result,
      customizationCounts: [
        { scheduleId: id(7), count: 0 },
        { scheduleId: id(4), count },
      ],
    })),
    {
      ...result,
      customizationCounts: [
        { scheduleId: id(7), count: 0, amount: 3 },
        { scheduleId: id(4), count: 3 },
      ],
    },
    { ...result, accepted: true },
  ])
    expect(flowScheduleOverviewSchema.safeParse(invalid).success).toBe(false);
});
it("correlates only the requested budget and flow without treating the overview as write review", () => {
  expect(matchesFlowScheduleOverview(request, result)).toBe(true);
  expect(matchesFlowScheduleOverview(null, result)).toBe(false);
  expect(matchesFlowScheduleOverview(request, null)).toBe(false);
  expect(
    matchesFlowScheduleOverview({ ...request, budgetId: id(8) }, result),
  ).toBe(false);
  expect(
    matchesFlowScheduleOverview({ ...request, flowId: id(8) }, result),
  ).toBe(false);
});

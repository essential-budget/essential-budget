import { expect, it } from "vitest";
import {
  flowEntitySchema,
  flowEditorInputSchema,
  scheduleEntityToProjection,
} from "../src/flows.js";
import {
  flowFormTimingTargets,
  flowFormTimingReview,
  flowFormReviewedSchedules,
} from "../src/flow-timing-review.js";
import { scheduleTimingImpactSchema } from "../src/schedule-timing-impact.js";
import { scheduleDeletionImpactSchema } from "../src/schedule-deletion.js";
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
  kind: "monthly" as const,
  startDate: "2024-02-01",
  intervalEvery: 1,
  monthDays: [32],
  startingPosition: 1,
  endDate: null,
};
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

const baseline = flowEntitySchema.parse(flow);
const fields = flowEditorInputSchema.parse({
  name: flow.name,
  description: null,
  bankDescription: null,
  accountId: id(3),
  categoryId: id(5),
  transferToAccountId: null,
  autoPay: false,
  showProgress: false,
  spansPeriod: false,
  schedules: [
    {
      id: id(4),
      amount: schedule.amount,
      timing: scheduleEntityToProjection(baseline.schedules[0]!).timing,
    },
  ],
});
const proposed = {
  ...fields,
  schedules: [{ ...fields.schedules[0]!, timing }],
};
const review = scheduleTimingImpactSchema.parse(result);
const second = { ...baseline.schedules[0]!, id: id(7) };
const pair = { ...baseline, schedules: [...baseline.schedules, second] };
it("selects canonical persisted timing changes, preserving order and ignoring amount/name edits and new rows", () => {
  const before = structuredClone({ baseline, fields, proposed });
  expect(flowFormTimingTargets(baseline, fields.schedules)).toEqual([]);
  expect(
    flowFormTimingTargets(baseline, [{ ...fields.schedules[0]!, amount: -1 }]),
  ).toEqual([]);
  expect(flowFormTimingTargets(baseline, [{ amount: 7, timing }])).toEqual([]);
  expect(flowFormTimingTargets(baseline, proposed.schedules)).toEqual([
    { scheduleId: id(4), expectedVersion: 1, timing },
  ]);
  expect(
    flowFormTimingTargets(baseline, [{ ...proposed.schedules[0]!, id: id(9) }]),
  ).toBeNull();
  expect(() =>
    flowFormTimingTargets(baseline, [
      proposed.schedules[0],
      proposed.schedules[0],
    ]),
  ).toThrow();
  expect(() =>
    flowFormTimingTargets(baseline, [{ id: id(4), timing: {} }]),
  ).toThrow();
  expect({ baseline, fields, proposed }).toEqual(before);
});
it("reviews end changes classified unchanged and normalizes equivalent ordered selections", () => {
  const bounded = flowEntitySchema.parse({
    ...baseline,
    schedules: [
      { ...baseline.schedules[0]!, monthDays: [1, 32], endDate: "2024-12-31" },
    ],
  });
  const original = scheduleEntityToProjection(bounded.schedules[0]!).timing;
  expect(original.kind).toBe("monthly");
  if (original.kind !== "monthly") throw new Error("Expected monthly fixture");
  expect(
    flowFormTimingTargets(bounded, [
      { id: id(4), timing: { ...original, monthDays: [32, 1] } },
    ]),
  ).toEqual([]);
  for (const endDate of [null, "2025-12-31"]) {
    const current = { ...original, endDate };
    const input = {
      ...fields,
      schedules: [{ id: id(4), amount: 123, timing: current }],
    };
    const impact = scheduleTimingImpactSchema.parse({
      ...result,
      flow: bounded,
      timing: current,
      change: { kind: "unchanged" },
      affected: Object.fromEntries(
        Object.keys(result.affected).map((key) => [key, 0]),
      ),
    });
    expect(flowFormTimingReview(bounded, input, [impact])).toEqual({
      state: "ready",
      review: {
        expectedScopeRevision: 7,
        schedules: [{ scheduleId: id(4), expectedVersion: 1, timing: current }],
      },
    });
  }
});
it("requires exact current targets, proposals, versions and one shared scope", () => {
  expect(flowFormTimingReview(baseline, fields, [])).toEqual({
    state: "ready",
    review: null,
  });
  expect(flowFormTimingReview(baseline, proposed, [review])).toEqual({
    state: "ready",
    review: {
      expectedScopeRevision: 7,
      schedules: [{ scheduleId: id(4), expectedVersion: 1, timing }],
    },
  });
  const altered = [
    [],
    [review, review],
    [{ ...review, scheduleId: id(8) }],
    [{ ...review, budgetId: id(8) }],
    [{ ...review, timing: { ...timing, intervalEvery: 2 } }],
    [{ ...review, flow: { ...baseline, version: 2 } }],
    [
      {
        ...review,
        flow: {
          ...baseline,
          schedules: [{ ...baseline.schedules[0]!, version: 2 }],
        },
      },
    ],
  ];
  for (const impacts of altered)
    expect(flowFormTimingReview(baseline, proposed, impacts)).toEqual({
      state: "changed",
      review: null,
    });
  expect(
    flowFormTimingReview(
      baseline,
      { ...proposed, schedules: [{ ...proposed.schedules[0]!, id: id(9) }] },
      [review],
    ),
  ).toEqual({ state: "changed", review: null });
  const both = {
    ...proposed,
    schedules: [
      proposed.schedules[0]!,
      { ...proposed.schedules[0]!, id: id(7) },
    ],
  };
  const impacts = [
    { ...review, flow: pair },
    { ...review, flow: pair, scheduleId: id(7) },
  ];
  expect(
    flowFormTimingReview(pair, both, [...impacts].reverse()),
  ).toMatchObject({
    state: "ready",
    review: { schedules: [{ scheduleId: id(4) }, { scheduleId: id(7) }] },
  });
  expect(
    flowFormTimingReview(pair, both, [
      { ...impacts[0]!, scopeRevision: 8 },
      impacts[1]!,
    ]),
  ).toEqual({ state: "changed", review: null });
  expect(flowFormTimingReview(pair, both, [impacts[0]!, impacts[0]!])).toEqual({
    state: "changed",
    review: null,
  });
});
it("combines only coherent removal/timing/amount reviews without upgrading a previously accepted scope", () => {
  expect(flowFormReviewedSchedules(baseline, fields, [], [], 9)).toEqual({
    state: "ready",
    reviews: {},
  });
  const amountOnly = {
    ...fields,
    schedules: [{ ...fields.schedules[0]!, amount: 0 }],
  };
  expect(flowFormReviewedSchedules(baseline, amountOnly, [], [], 9)).toEqual({
    state: "ready",
    reviews: {
      scheduleAmounts: {
        expectedScopeRevision: 9,
        schedules: [{ scheduleId: id(4), expectedVersion: 1, amount: 0 }],
      },
    },
  });
  const removal = scheduleDeletionImpactSchema.parse({
    budgetId: id(2),
    permission: "edit",
    scopeRevision: 7,
    flow: pair,
    scheduleId: id(7),
    affected: result.affected,
  });
  const mixed = {
    ...proposed,
    schedules: [{ ...proposed.schedules[0]!, amount: 0 }],
  };
  const combined = flowFormReviewedSchedules(
    pair,
    mixed,
    [removal],
    [{ ...review, flow: pair }],
    9,
  );
  expect(combined).toEqual({
    state: "ready",
    reviews: {
      scheduleRemovals: {
        expectedScopeRevision: 7,
        schedules: [{ scheduleId: id(7), expectedVersion: 1 }],
      },
      scheduleTimings: {
        expectedScopeRevision: 7,
        schedules: [{ scheduleId: id(4), expectedVersion: 1, timing }],
      },
      scheduleAmounts: {
        expectedScopeRevision: 7,
        schedules: [{ scheduleId: id(4), expectedVersion: 1, amount: 0 }],
      },
    },
  });
  expect(
    flowFormReviewedSchedules(pair, amountOnly, [removal], [], 9),
  ).toMatchObject({
    state: "ready",
    reviews: { scheduleAmounts: { expectedScopeRevision: 7 } },
  });
  expect(
    flowFormReviewedSchedules(baseline, mixed, [], [review], 9),
  ).toMatchObject({
    state: "ready",
    reviews: { scheduleAmounts: { expectedScopeRevision: 7 } },
  });
  for (const [removals, timings] of [
    [[], [{ ...review, flow: pair }]],
    [[removal], []],
    [[removal], [{ ...review, flow: pair, scopeRevision: 8 }]],
  ] as const)
    expect(
      flowFormReviewedSchedules(pair, mixed, removals, timings, 9),
    ).toEqual({ state: "changed", reviews: null });
  expect(
    flowFormReviewedSchedules(baseline, proposed, [], [review], 9),
  ).toMatchObject({
    state: "ready",
    reviews: { scheduleTimings: { expectedScopeRevision: 7 } },
  });
});

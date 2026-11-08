import { describe, expect, it } from "vitest";
import {
  flowCommandSchema,
  flowEntitySchema,
  flowMutationResultSchema,
  scheduleEntitySchema,
  scheduleEntityToProjection,
} from "../src/flows.js";
import { generateScheduleDueDates } from "../src/schedules.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const timing = {
  kind: "one-time",
  oneTimeDate: "2024-02-29",
  endDate: null,
  startingPosition: 1,
};
const schedule = {
  id: id(4),
  budgetId: id(2),
  flowId: id(1),
  amount: 123,
  kind: "one-time",
  oneTimeDate: "2024-02-29",
  startDate: null,
  intervalEvery: null,
  endDate: null,
  startingPosition: 1,
  weekdays: [],
  monthDays: [],
  resolvedPositions: [],
  deletedPositions: [],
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
const create = {
  command: "flow.create",
  requestId: id(6),
  budgetId: id(2),
  input: { name: " Synthetic flow ", accountId: id(3), categoryId: id(5) },
};
const update = {
  command: "flow.update",
  requestId: id(6),
  budgetId: id(2),
  flowId: id(1),
  expectedVersion: 1,
  patch: { name: "Synthetic renamed" },
};

describe("flow aggregate and schedule command contracts", () => {
  it("normalizes defaults and schedule days without accepting server-owned state", () => {
    expect(flowCommandSchema.parse(create)).toMatchObject({
      input: {
        name: "Synthetic flow",
        description: null,
        transferToAccountId: null,
        autoPay: false,
        showProgress: false,
        spansPeriod: false,
        bankDescription: null,
        schedules: [],
      },
    });
    const request = {
      ...create,
      input: {
        ...create.input,
        sortOrder: "0.0000000000000000001",
        schedules: [
          {
            amount: Number.MAX_SAFE_INTEGER,
            timing: {
              kind: "weekly",
              startDate: "2024-03-10",
              endDate: null,
              startingPosition: 1,
              intervalEvery: 2,
              weekdays: [7, 1],
            },
          },
        ],
      },
    };
    expect(flowCommandSchema.parse(request)).toMatchObject({
      input: {
        schedules: [
          { amount: Number.MAX_SAFE_INTEGER, timing: { weekdays: [1, 7] } },
        ],
      },
    });
    for (const patch of [
      { id: id(1) },
      { categoryType: "expense" },
      { lastModifiedBy: id(3) },
      { transactionHashes: [] },
      { transferToAccountId: id(3) },
      { autoPay: null },
      { schedules: [{ amount: 1, timing, resolvedPositions: [1] }] },
      { schedules: [{ id: id(4), amount: 1, timing }] },
      { schedules: [{ amount: 0.5, timing }] },
      { schedules: [{ amount: -1, timing }] },
      { schedules: [{ amount: Number.MAX_SAFE_INTEGER + 1, timing }] },
    ])
      expect(
        flowCommandSchema.safeParse({
          ...create,
          input: { ...create.input, ...patch },
        }).success,
      ).toBe(false);
  });
  it("requires nonempty versioned patches and unique owned schedule identities", () => {
    for (const patch of [
      { name: "Synthetic rename" },
      { description: null },
      { description: "", bankDescription: "" },
      { accountId: id(3) },
      { transferToAccountId: null },
      { schedules: [] },
      {
        schedules: [
          { id: id(4), amount: 0, timing },
          { amount: 1, timing },
        ],
      },
    ])
      expect(flowCommandSchema.safeParse({ ...update, patch }).success).toBe(
        true,
      );
    for (const patch of [
      {},
      { name: undefined },
      { name: null },
      { accountId: id(3), transferToAccountId: id(3) },
      {
        schedules: [
          { id: id(4), amount: 0, timing },
          { id: id(4), amount: 1, timing },
        ],
      },
      { schedules: [{ id: null, amount: 0, timing }] },
      { schedules: [{ id: id(4), amount: 0, timing, version: 1 }] },
    ])
      expect(flowCommandSchema.safeParse({ ...update, patch }).success).toBe(
        false,
      );
    expect(
      flowCommandSchema.safeParse({ ...update, expectedVersion: 0 }).success,
    ).toBe(false);
    expect(
      flowCommandSchema.safeParse({ ...update, command: "flow.delete" })
        .success,
    ).toBe(false);
  });
  it("maps complete flat entities into existing calendar projections", () => {
    const one = scheduleEntitySchema.parse({
      ...schedule,
      resolvedPositions: [1],
      deletedPositions: [2],
    });
    expect(scheduleEntityToProjection(one)).toEqual({
      id: id(4),
      amount: 123,
      timing,
      resolvedPositions: [1],
      deletedPositions: [2],
    });
    const weekly = scheduleEntitySchema.parse({
      ...schedule,
      kind: "weekly",
      oneTimeDate: null,
      startDate: "2024-03-10",
      intervalEvery: 2,
      weekdays: [7, 1],
    });
    expect(scheduleEntityToProjection(weekly).timing).toEqual({
      kind: "weekly",
      startDate: "2024-03-10",
      endDate: null,
      startingPosition: 1,
      intervalEvery: 2,
      weekdays: [1, 7],
    });
    const monthly = scheduleEntitySchema.parse({
      ...schedule,
      kind: "monthly",
      oneTimeDate: null,
      startDate: "2024-01-31",
      intervalEvery: 1,
      monthDays: [32],
    });
    expect(
      generateScheduleDueDates(
        scheduleEntityToProjection(monthly).timing,
        "2024-03-31",
      ),
    ).toEqual(["2024-01-31", "2024-02-29", "2024-03-31"]);
    for (const patch of [
      { endDate: "2024-02-28" },
      { oneTimeDate: "2023-02-29" },
      { weekdays: [1] },
      { intervalEvery: 1 },
      { resolvedPositions: [1, 1] },
      { resolvedPositions: [1], deletedPositions: [1] },
      { deletedPositions: [0] },
      { createdAt: "2024-02-29" },
      { flowId: "foreign" },
    ])
      expect(
        scheduleEntitySchema.safeParse({ ...schedule, ...patch }).success,
      ).toBe(false);
  });
  it("requires complete flow results with coherent child and transfer identities", () => {
    expect(flowEntitySchema.parse(flow)).toEqual(flow);
    const result = {
      requestId: id(6),
      entities: [{ kind: "flow", entity: flow }],
      deleted: [],
      scopeRevision: 1,
    };
    expect(flowMutationResultSchema.parse(result)).toEqual(result);
    for (const patch of [
      { transferToAccountId: id(3) },
      { name: " untrimmed " },
      { schedules: [{ ...schedule, flowId: id(8) }] },
      { schedules: [{ ...schedule, budgetId: id(8) }] },
      { schedules: [schedule, schedule] },
      { bankDescription: undefined },
    ])
      expect(flowEntitySchema.safeParse({ ...flow, ...patch }).success).toBe(
        false,
      );
    for (const patch of [
      { entities: [] },
      { deleted: [{ id: id(1) }] },
      { scopeRevision: 0 },
    ])
      expect(
        flowMutationResultSchema.safeParse({ ...result, ...patch }).success,
      ).toBe(false);
  });
});

it("requires an explicit unique review disjoint from the complete retained schedule patch", () => {
  const review = {
    expectedScopeRevision: 7,
    schedules: [{ scheduleId: id(4), expectedVersion: 1 }],
  };
  const command = {
    ...update,
    patch: { schedules: [] },
    scheduleRemovals: review,
  };
  expect(flowCommandSchema.parse(command)).toEqual(command);
  expect(
    flowCommandSchema.parse({
      ...command,
      patch: {
        schedules: [
          { id: id(8), amount: 123, timing },
          { amount: 5, timing },
        ],
      },
    }),
  ).toMatchObject({ scheduleRemovals: review });
  for (const invalid of [
    { ...command, patch: { name: "Synthetic only metadata" } },
    { ...command, patch: { schedules: [{ id: id(4), amount: 123, timing }] } },
    { ...command, scheduleRemovals: null },
    { ...command, scheduleRemovals: {} },
    { ...command, scheduleRemovals: { ...review, schedules: [] } },
    {
      ...command,
      scheduleRemovals: {
        ...review,
        schedules: [...review.schedules, ...review.schedules],
      },
    },
    { ...command, scheduleRemovals: { ...review, expectedScopeRevision: -1 } },
    {
      ...command,
      scheduleRemovals: {
        ...review,
        expectedScopeRevision: Number.MAX_SAFE_INTEGER + 1,
      },
    },
    {
      ...command,
      scheduleRemovals: {
        ...review,
        schedules: [{ scheduleId: "invalid", expectedVersion: 1 }],
      },
    },
    {
      ...command,
      scheduleRemovals: {
        ...review,
        schedules: [{ scheduleId: id(4), expectedVersion: 0 }],
      },
    },
    {
      ...command,
      scheduleRemovals: {
        ...review,
        schedules: [
          { scheduleId: id(4), expectedVersion: 1, transactionAmount: 0 },
        ],
      },
    },
    { ...command, scheduleRemovals: { ...review, actorId: id(7) } },
    { ...create, scheduleRemovals: review },
  ])
    expect(flowCommandSchema.safeParse(invalid).success).toBe(false);
});

it("binds unique timing reviews to exact retained proposals and one mixed-save revision", () => {
  const review = {
    expectedScopeRevision: 7,
    schedules: [{ scheduleId: id(4), expectedVersion: 1, timing }],
  };
  const command = {
    ...update,
    patch: { schedules: [{ id: id(4), amount: 123, timing }] },
    scheduleTimings: review,
  };
  expect(flowCommandSchema.parse(command)).toEqual(command);
  const removal = {
    expectedScopeRevision: 7,
    schedules: [{ scheduleId: id(8), expectedVersion: 2 }],
  };
  expect(
    flowCommandSchema.parse({ ...command, scheduleRemovals: removal }),
  ).toMatchObject({ scheduleTimings: review, scheduleRemovals: removal });
  const monthly = {
    kind: "monthly",
    startDate: "2026-01-01",
    endDate: null,
    startingPosition: 1,
    intervalEvery: 1,
    monthDays: [32, 1],
  };
  expect(
    flowCommandSchema.parse({
      ...command,
      patch: { schedules: [{ id: id(4), amount: 123, timing: monthly }] },
      scheduleTimings: {
        ...review,
        schedules: [
          {
            ...review.schedules[0],
            timing: { ...monthly, monthDays: [1, 32] },
          },
        ],
      },
    }),
  ).toMatchObject({
    scheduleTimings: { schedules: [{ timing: { monthDays: [1, 32] } }] },
  });
  for (const invalid of [
    { ...command, patch: { name: "Synthetic metadata" } },
    { ...command, patch: { schedules: [] } },
    { ...command, patch: { schedules: [{ id: id(8), amount: 123, timing }] } },
    {
      ...command,
      patch: {
        schedules: [
          {
            id: id(4),
            amount: 123,
            timing: { ...timing, startingPosition: 2 },
          },
        ],
      },
    },
    { ...command, scheduleRemovals: { ...removal, expectedScopeRevision: 8 } },
    {
      ...command,
      scheduleRemovals: {
        ...removal,
        schedules: [{ scheduleId: id(4), expectedVersion: 1 }],
      },
    },
    { ...command, scheduleTimings: null },
    { ...command, scheduleTimings: { ...review, schedules: [] } },
    {
      ...command,
      scheduleTimings: {
        ...review,
        schedules: [...review.schedules, ...review.schedules],
      },
    },
    { ...command, scheduleTimings: { ...review, expectedScopeRevision: -1 } },
    {
      ...command,
      scheduleTimings: {
        ...review,
        schedules: [{ ...review.schedules[0], expectedVersion: 0 }],
      },
    },
    {
      ...command,
      scheduleTimings: {
        ...review,
        schedules: [{ ...review.schedules[0], change: { kind: "reset" } }],
      },
    },
    {
      ...command,
      scheduleTimings: {
        ...review,
        schedules: [
          {
            ...review.schedules[0],
            timing: { ...timing, oneTimeDate: "invalid" },
          },
        ],
      },
    },
    { ...command, scheduleTimings: { ...review, actorId: id(9) } },
    { ...create, scheduleTimings: review },
  ])
    expect(flowCommandSchema.safeParse(invalid).success).toBe(false);
});

it("binds amount reviews to exact retained amounts and coherent mixed review versions", () => {
  const review = {
    expectedScopeRevision: 7,
    schedules: [{ scheduleId: id(4), expectedVersion: 1, amount: 456 }],
  };
  const command = {
    ...update,
    patch: { schedules: [{ id: id(4), amount: 456, timing }] },
    scheduleAmounts: review,
  };
  expect(flowCommandSchema.parse(command)).toEqual(command);
  const mixed = {
    ...command,
    scheduleRemovals: {
      expectedScopeRevision: 7,
      schedules: [{ scheduleId: id(8), expectedVersion: 2 }],
    },
    scheduleTimings: {
      expectedScopeRevision: 7,
      schedules: [{ scheduleId: id(4), expectedVersion: 1, timing }],
    },
  };
  expect(flowCommandSchema.parse(mixed)).toEqual(mixed);
  expect(
    flowCommandSchema.parse({
      ...command,
      patch: {
        schedules: [
          ...command.patch.schedules,
          { id: id(9), amount: 123, timing },
        ],
      },
      scheduleTimings: {
        expectedScopeRevision: 7,
        schedules: [{ scheduleId: id(9), expectedVersion: 2, timing }],
      },
    }).command,
  ).toBe("flow.update");
  for (const amount of [0, Number.MAX_SAFE_INTEGER]) {
    expect(
      flowCommandSchema.parse({
        ...command,
        patch: { schedules: [{ id: id(4), amount, timing }] },
        scheduleAmounts: {
          ...review,
          schedules: [{ ...review.schedules[0], amount }],
        },
      }),
    ).toMatchObject({ scheduleAmounts: { schedules: [{ amount }] } });
  }
  for (const invalid of [
    { ...command, patch: { name: "Synthetic metadata" } },
    { ...command, patch: { schedules: [] } },
    { ...command, patch: { schedules: [{ id: id(8), amount: 456, timing }] } },
    { ...command, patch: { schedules: [{ id: id(4), amount: 457, timing }] } },
    {
      ...mixed,
      scheduleRemovals: { ...mixed.scheduleRemovals, expectedScopeRevision: 8 },
    },
    {
      ...mixed,
      scheduleTimings: { ...mixed.scheduleTimings, expectedScopeRevision: 8 },
    },
    {
      ...mixed,
      scheduleTimings: {
        ...mixed.scheduleTimings,
        schedules: [
          { ...mixed.scheduleTimings.schedules[0], expectedVersion: 2 },
        ],
      },
    },
    {
      ...mixed,
      scheduleRemovals: {
        ...mixed.scheduleRemovals,
        schedules: [{ scheduleId: id(4), expectedVersion: 1 }],
      },
    },
    { ...command, scheduleAmounts: null },
    { ...command, scheduleAmounts: { ...review, schedules: [] } },
    {
      ...command,
      scheduleAmounts: {
        ...review,
        schedules: [...review.schedules, ...review.schedules],
      },
    },
    { ...command, scheduleAmounts: { ...review, expectedScopeRevision: -1 } },
    {
      ...command,
      scheduleAmounts: {
        ...review,
        schedules: [{ ...review.schedules[0], expectedVersion: 0 }],
      },
    },
    ...[-1, 0.5, Number.MAX_SAFE_INTEGER + 1].map((amount) => ({
      ...command,
      scheduleAmounts: {
        ...review,
        schedules: [{ ...review.schedules[0], amount }],
      },
    })),
    { ...command, scheduleAmounts: { ...review, actorId: id(9) } },
    {
      ...command,
      scheduleAmounts: {
        ...review,
        schedules: [{ ...review.schedules[0], preserveHistory: false }],
      },
    },
    { ...create, scheduleAmounts: review },
  ])
    expect(flowCommandSchema.safeParse(invalid).success).toBe(false);
});

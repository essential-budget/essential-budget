import { expect, it } from "vitest";
import { flowCommandSchema } from "../src/flows.js";
import { matchesFlowReceipt } from "../src/flow-receipt.js";
import {
  initialFlowRecords,
  applyFlowRead,
  applyFlowReceipt,
  revokeFlowRecords,
  flowMutationResource,
  flowMutationsOverlap,
  optimisticFlowRows,
} from "../src/flow-state.js";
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

const receipt = (entity: unknown = flow, revision = 1) => ({
  requestId: id(6),
  entities: [{ kind: "flow", entity }],
  deleted: [],
  scopeRevision: revision,
});
const read = (items: unknown[] = [flow], revision = 0) => ({
  budgetId: id(2),
  permission: "owner",
  scopeRevision: revision,
  items,
});
const withSchedules = {
  ...create,
  input: { ...create.input, schedules: [{ amount: 123, timing }] },
};
it("correlates normalized root fields, scope, request identity and exact versions", () => {
  expect(matchesFlowReceipt(withSchedules, receipt())).toBe(true);
  expect(matchesFlowReceipt(create, receipt({ ...flow, schedules: [] }))).toBe(
    true,
  );
  for (const [command, result] of [
    [{}, receipt()],
    [create, {}],
    [withSchedules, { ...receipt(), requestId: id(9) }],
    [create, receipt()],
    [withSchedules, receipt({ ...flow, budgetId: id(9), schedules: [] })],
    [withSchedules, receipt({ ...flow, version: 2 })],
    [withSchedules, receipt({ ...flow, name: "Other" })],
    [
      { ...withSchedules, input: { ...withSchedules.input, sortOrder: "2" } },
      receipt(),
    ],
  ])
    expect(matchesFlowReceipt(command, result)).toBe(false);
  const saved = { ...flow, name: "Synthetic renamed", version: 2 };
  expect(matchesFlowReceipt(update, receipt(saved))).toBe(true);
  expect(
    matchesFlowReceipt(
      {
        ...update,
        patch: { name: "Synthetic renamed", description: undefined },
      },
      receipt(saved),
    ),
  ).toBe(true);
  for (const patch of [
    { id: id(9), schedules: [] },
    { version: 1 },
    { name: "Other" },
  ])
    expect(matchesFlowReceipt(update, receipt({ ...saved, ...patch }))).toBe(
      false,
    );
  expect(
    matchesFlowReceipt(
      { ...update, expectedVersion: Number.MAX_SAFE_INTEGER },
      receipt(saved),
    ),
  ).toBe(false);
  expect(
    matchesFlowReceipt(
      {
        ...withSchedules,
        input: { ...withSchedules.input, sortOrder: undefined },
      },
      receipt(),
    ),
  ).toBe(true);
});
it("consumes retained schedule identities before equal anonymous additions in either returned order", () => {
  const retained = { ...schedule, version: 7, resolvedPositions: [1] };
  const added = { ...schedule, id: id(8) };
  const request = {
    ...update,
    patch: {
      schedules: [
        { amount: 123, timing },
        { id: id(4), amount: 123, timing },
      ],
    },
  };
  const saved = { ...flow, version: 2, schedules: [added, retained] };
  expect(matchesFlowReceipt(request, receipt(saved))).toBe(true);
  expect(
    matchesFlowReceipt(
      request,
      receipt({ ...saved, schedules: [retained, added] }),
    ),
  ).toBe(true);
  for (const child of [
    { ...added, amount: 124 },
    { ...added, oneTimeDate: "2024-03-01" },
    { ...added, version: 2 },
    { ...added, resolvedPositions: [1] },
    { ...added, deletedPositions: [1] },
  ])
    expect(
      matchesFlowReceipt(
        request,
        receipt({ ...saved, schedules: [retained, child] }),
      ),
    ).toBe(false);
  expect(
    matchesFlowReceipt(request, receipt({ ...saved, schedules: [retained] })),
  ).toBe(false);
  expect(
    matchesFlowReceipt(
      request,
      receipt({ ...saved, schedules: [added, { ...retained, id: id(9) }] }),
    ),
  ).toBe(false);
  const duplicate = {
    ...withSchedules,
    input: {
      ...withSchedules.input,
      schedules: [
        { amount: 123, timing },
        { amount: 123, timing },
      ],
    },
  };
  expect(
    matchesFlowReceipt(
      duplicate,
      receipt({ ...flow, schedules: [schedule, added] }),
    ),
  ).toBe(true);
  expect(matchesFlowReceipt(duplicate, receipt())).toBe(false);
  expect(
    matchesFlowReceipt(
      { ...update, patch: { schedules: [] } },
      receipt({ ...flow, version: 2, schedules: [] }),
    ),
  ).toBe(true);
});
it("normalizes recurring selections while checking exact timing and money", () => {
  for (const kind of ["weekly", "monthly"] as const) {
    const selection =
      kind === "weekly" ? { weekdays: [7, 1] } : { monthDays: [32, 1] };
    const timing = {
      kind,
      startDate: "2024-02-29",
      endDate: null,
      startingPosition: 1,
      intervalEvery: 2,
      ...selection,
    };
    const child = {
      ...schedule,
      kind,
      oneTimeDate: null,
      startDate: "2024-02-29",
      intervalEvery: 2,
      ...selection,
    };
    const command = {
      ...withSchedules,
      input: { ...withSchedules.input, schedules: [{ amount: 123, timing }] },
    };
    expect(
      matchesFlowReceipt(command, receipt({ ...flow, schedules: [child] })),
    ).toBe(true);
    expect(
      matchesFlowReceipt(
        command,
        receipt({ ...flow, schedules: [{ ...child, intervalEvery: 3 }] }),
      ),
    ).toBe(false);
  }
});
it("owns deeply immutable aggregate snapshots without freezing caller arrays", () => {
  const input = read();
  const state = initialFlowRecords(input);
  const saved = state.rows[0]!;
  expect(state.readRevision).toBe(0);
  expect(saved).toEqual(flow);
  expect(saved).not.toBe(flow);
  for (const value of [
    state,
    state.rows,
    saved,
    saved.schedules,
    saved.schedules[0]!,
    saved.schedules[0]!.weekdays,
    saved.schedules[0]!.monthDays,
    saved.schedules[0]!.resolvedPositions,
    saved.schedules[0]!.deletedPositions,
  ])
    expect(Object.isFrozen(value)).toBe(true);
  expect(Object.isFrozen(flow.schedules)).toBe(false);
  expect(() => saved.schedules[0]!.resolvedPositions.push(3)).toThrow();
  expect(() =>
    initialFlowRecords(
      read([
        flow,
        { ...flow, id: id(9), schedules: [{ ...schedule, flowId: id(9) }] },
      ]),
    ),
  ).toThrow();
});
it("fences older reads and receipts, rejects foreign data and revokes cached rows", () => {
  const state = initialFlowRecords(read());
  const saved = { ...flow, version: 2, name: "Updated" };
  const changed = applyFlowReceipt(state, receipt(saved, 4));
  expect(changed).toMatchObject({
    readRevision: 0,
    scopeRevision: 4,
    rows: [{ name: "Updated", version: 2 }],
  });
  expect(state.rows[0]!.name).toBe("Synthetic flow");
  expect(applyFlowRead(changed, read([], 3))).toBe(changed);
  expect(applyFlowReceipt(changed, receipt(flow, 5))).toBe(changed);
  const empty = applyFlowRead(changed, read([], 5));
  expect(applyFlowReceipt(empty, receipt(saved, 4))).toBe(empty);
  expect(applyFlowReceipt(empty, receipt(saved, 5))).toBe(empty);
  const revoked = revokeFlowRecords(changed);
  expect(revoked).toMatchObject({ permission: null, rows: [] });
  expect(applyFlowReceipt(revoked, receipt(saved, 6))).toBe(revoked);
  expect(() =>
    applyFlowRead(state, { ...read([]), budgetId: id(9) }),
  ).toThrow();
  expect(() =>
    applyFlowReceipt(
      state,
      receipt({ ...flow, budgetId: id(9), schedules: [] }),
    ),
  ).toThrow();
  const other = {
    ...flow,
    id: id(9),
    schedules: [{ ...schedule, id: id(10), flowId: id(9) }],
  };
  const multi = initialFlowRecords(read([flow, other]));
  expect(() =>
    applyFlowReceipt(
      multi,
      receipt({ ...saved, schedules: [{ ...schedule, id: id(10) }] }, 1),
    ),
  ).toThrow();
  expect(
    applyFlowReceipt(changed, receipt({ ...other, version: 1 }, 3))
      .scopeRevision,
  ).toBe(4);
});
it("sorts confirmed and pending drafts precisely and uses no invented committed schedule identity", () => {
  const other = { ...flow, id: id(9), sortOrder: "1", schedules: [] };
  const state = initialFlowRecords(read([other, flow]));
  expect(state.rows.map((row) => row.id)).toEqual([id(1), id(9)]);
  expect(
    initialFlowRecords(read([{ ...flow, sortOrder: "2" }, other])).rows.map(
      (row) => row.id,
    ),
  ).toEqual([id(9), id(1)]);
  const command = flowCommandSchema.parse(withSchedules);
  const draft = optimisticFlowRows(state, [{ command, status: "saving" }]);
  expect(draft.map((row) => row.id)).toEqual([
    id(1),
    id(9),
    "pending:" + id(6),
  ]);
  expect(draft[2]).toMatchObject({
    version: null,
    pending: "saving",
    schedules: [{ id: null, amount: 123, timing }],
  });
  expect(draft[0]!.schedules[0]).toEqual({ id: id(4), amount: 123, timing });
  expect(flowMutationResource(command)).toBe("create:" + id(6));
  expect(flowMutationsOverlap(command, command)).toBe(true);
  expect(flowMutationsOverlap(command, flowCommandSchema.parse(update))).toBe(
    false,
  );
  expect(
    flowMutationsOverlap(
      flowCommandSchema.parse(update),
      flowCommandSchema.parse({ ...update, requestId: id(8) }),
    ),
  ).toBe(true);

  expect(flowMutationResource(flowCommandSchema.parse(update))).toBe(id(1));
  const ordered = optimisticFlowRows(state, [
    {
      command: flowCommandSchema.parse({
        ...withSchedules,
        requestId: id(8),
        input: { ...withSchedules.input, sortOrder: "0.5" },
      }),
      status: "uncertain",
    },
    { command, status: "saving" },
    {
      command: flowCommandSchema.parse({ ...create, requestId: id(7) }),
      status: "saving",
    },
  ]);
  expect(ordered.map((row) => row.id)).toEqual([
    "pending:" + id(8),
    id(1),
    id(9),
    "pending:" + id(6),
    "pending:" + id(7),
  ]);
  const lateRank = optimisticFlowRows(state, [
    { command, status: "saving" },
    {
      command: flowCommandSchema.parse({
        ...withSchedules,
        requestId: id(8),
        input: { ...withSchedules.input, sortOrder: "0.5" },
      }),
      status: "saving",
    },
  ]);
  expect(lateRank.map((row) => row.id)).toEqual([
    "pending:" + id(8),
    id(1),
    id(9),
    "pending:" + id(6),
  ]);
});
it("overlays only requested flow fields and schedule drafts without mutating stored or caller values", () => {
  const state = initialFlowRecords(read());
  const command = flowCommandSchema.parse({
    ...update,
    patch: {
      name: "Edited",
      description: undefined,
      schedules: [
        { id: id(4), amount: 200, timing },
        { amount: 5, timing },
      ],
    },
  });
  const rows = optimisticFlowRows(state, [{ command, status: "uncertain" }]);
  expect(rows[0]).toMatchObject({
    name: "Edited",
    description: null,
    version: 1,
    pending: "uncertain",
    schedules: [
      { id: id(4), amount: 200 },
      { id: null, amount: 5 },
    ],
  });
  expect(state.rows[0]!.schedules[0]!.amount).toBe(123);
  for (const value of [
    rows,
    rows[0]!,
    rows[0]!.schedules,
    rows[0]!.schedules[0]!,
    rows[0]!.schedules[0]!.timing,
  ])
    expect(Object.isFrozen(value)).toBe(true);
  expect(
    optimisticFlowRows(state, [
      { command: flowCommandSchema.parse(update), status: "saving" },
    ])[0]!.schedules,
  ).toEqual([{ id: id(4), amount: 123, timing }]);
  expect(
    optimisticFlowRows(state, [
      {
        command: flowCommandSchema.parse({ ...update, flowId: id(9) }),
        status: "saving",
      },
    ])[0]!.pending,
  ).toBeNull();
  expect(
    optimisticFlowRows(state, [
      {
        command: flowCommandSchema.parse({ ...update, budgetId: id(9) }),
        status: "saving",
      },
    ])[0]!.pending,
  ).toBeNull();
  for (const permission of ["view", null] as const)
    expect(
      optimisticFlowRows({ ...state, permission }, [
        { command, status: "saving" },
      ])[0]!.name,
    ).toBe("Synthetic flow");
  expect(
    optimisticFlowRows({ ...state, permission: "edit" }, [
      { command, status: "saving" },
    ])[0]!.name,
  ).toBe("Edited");
});
it("owns immutable weekly and monthly optimistic timing arrays", () => {
  const state = initialFlowRecords(read([]));
  for (const kind of ["weekly", "monthly"] as const) {
    const selection =
      kind === "weekly" ? { weekdays: [7, 1] } : { monthDays: [32, 1] };
    const command = flowCommandSchema.parse({
      ...create,
      input: {
        ...create.input,
        schedules: [
          {
            amount: 10,
            timing: {
              kind,
              startDate: "2024-02-29",
              endDate: null,
              startingPosition: 1,
              intervalEvery: 1,
              ...selection,
            },
          },
        ],
      },
    });
    const row = optimisticFlowRows(state, [{ command, status: "saving" }])[0]!;
    const timing = row.schedules[0]!.timing;
    expect(Object.isFrozen(timing)).toBe(true);
    if (timing.kind === "weekly")
      expect(Object.isFrozen(timing.weekdays)).toBe(true);
    if (timing.kind === "monthly")
      expect(Object.isFrozen(timing.monthDays)).toBe(true);
    expect(Object.isFrozen(selection)).toBe(false);
  }
});

it("binds a reviewed schedule removal to its complete committed aggregate and next scope revision", () => {
  const command = flowCommandSchema.parse({
    ...update,
    patch: { name: "Synthetic saved", schedules: [] },
    scheduleRemovals: {
      expectedScopeRevision: 7,
      schedules: [
        { scheduleId: schedule.id, expectedVersion: schedule.version },
      ],
    },
  });
  const saved = { ...flow, name: "Synthetic saved", version: 2, schedules: [] };
  const committed = receipt(saved, 8);
  expect(matchesFlowReceipt(command, committed)).toBe(true);
  expect(matchesFlowReceipt(command, receipt(saved, 7))).toBe(false);
  expect(matchesFlowReceipt(command, receipt(saved, 9))).toBe(false);
  expect(
    matchesFlowReceipt(
      {
        ...command,
        scheduleRemovals: {
          expectedScopeRevision: Number.MAX_SAFE_INTEGER,
          schedules: [{ scheduleId: schedule.id, expectedVersion: 1 }],
        },
      },
      committed,
    ),
  ).toBe(false);
  expect(
    matchesFlowReceipt(
      command,
      receipt({ ...saved, schedules: [schedule] }, 8),
    ),
  ).toBe(false);
  const before = initialFlowRecords(read([flow], 7));
  const after = applyFlowReceipt(before, committed);
  expect(after.rows[0]?.schedules).toEqual([]);
  expect(applyFlowRead(after, read([flow], 7))).toEqual(after);
});

it("accepts timing receipts only for the reviewed revision and exact child version advance", () => {
  const proposed = { ...timing, oneTimeDate: "2024-03-01" };
  const review = {
    expectedScopeRevision: 7,
    schedules: [{ scheduleId: id(4), expectedVersion: 1, timing: proposed }],
  };
  const command = {
    ...update,
    patch: { schedules: [{ id: id(4), amount: 123, timing: proposed }] },
    scheduleTimings: review,
  };
  const saved = {
    ...flow,
    version: 2,
    schedules: [
      {
        ...schedule,
        oneTimeDate: proposed.oneTimeDate,
        version: 2,
        resolvedPositions: [1],
        deletedPositions: [2],
      },
    ],
  };
  const committed = receipt(saved, 8);
  expect(matchesFlowReceipt(command, committed)).toBe(true);
  const next = applyFlowReceipt(initialFlowRecords(read([flow], 7)), committed);
  expect(next.rows[0]?.schedules[0]).toMatchObject({
    resolvedPositions: [1],
    deletedPositions: [2],
  });
  expect(
    matchesFlowReceipt(
      {
        ...command,
        scheduleRemovals: {
          expectedScopeRevision: 7,
          schedules: [{ scheduleId: id(8), expectedVersion: 1 }],
        },
      },
      committed,
    ),
  ).toBe(true);
  for (const value of [
    receipt(saved, 7),
    receipt(saved, 9),
    receipt({ ...saved, schedules: [] }, 8),
    receipt(
      { ...saved, schedules: [{ ...saved.schedules[0], version: 1 }] },
      8,
    ),
    receipt(
      { ...saved, schedules: [{ ...saved.schedules[0], version: 3 }] },
      8,
    ),
    receipt(
      {
        ...saved,
        schedules: [{ ...saved.schedules[0], oneTimeDate: timing.oneTimeDate }],
      },
      8,
    ),
  ])
    expect(matchesFlowReceipt(command, value)).toBe(false);
  expect(
    matchesFlowReceipt(
      {
        ...command,
        scheduleTimings: {
          ...review,
          expectedScopeRevision: Number.MAX_SAFE_INTEGER,
        },
      },
      committed,
    ),
  ).toBe(false);
  expect(
    matchesFlowReceipt(
      {
        ...command,
        scheduleTimings: {
          ...review,
          schedules: [
            {
              ...review.schedules[0],
              expectedVersion: Number.MAX_SAFE_INTEGER,
            },
          ],
        },
      },
      committed,
    ),
  ).toBe(false);
});

it("correlates amount receipts without treating simultaneous reviews as two child advances", () => {
  const command = {
    ...update,
    patch: { schedules: [{ id: id(4), amount: 456, timing }] },
    scheduleAmounts: {
      expectedScopeRevision: 7,
      schedules: [{ scheduleId: id(4), expectedVersion: 1, amount: 456 }],
    },
  };
  const saved = {
    ...flow,
    version: 2,
    schedules: [
      {
        ...schedule,
        amount: 456,
        version: 2,
        resolvedPositions: [1],
        deletedPositions: [2],
      },
    ],
  };
  expect(matchesFlowReceipt(command, receipt(saved, 8))).toBe(true);
  const proposed = { ...timing, oneTimeDate: "2024-03-01" };
  const mixed = {
    ...command,
    patch: { schedules: [{ id: id(4), amount: 456, timing: proposed }] },
    scheduleTimings: {
      expectedScopeRevision: 7,
      schedules: [{ scheduleId: id(4), expectedVersion: 1, timing: proposed }],
    },
  };
  const changed = {
    ...saved,
    schedules: [{ ...saved.schedules[0], oneTimeDate: proposed.oneTimeDate }],
  };
  expect(matchesFlowReceipt(mixed, receipt(changed, 8))).toBe(true);
  for (const result of [
    receipt(changed, 9),
    receipt(
      { ...changed, schedules: [{ ...changed.schedules[0], version: 3 }] },
      8,
    ),
    receipt(
      { ...saved, schedules: [{ ...saved.schedules[0], amount: 123 }] },
      8,
    ),
  ])
    expect(matchesFlowReceipt(command, result)).toBe(false);
  expect(
    matchesFlowReceipt(
      {
        ...command,
        scheduleAmounts: {
          ...command.scheduleAmounts,
          expectedScopeRevision: Number.MAX_SAFE_INTEGER,
        },
      },
      receipt(saved, 8),
    ),
  ).toBe(false);
  expect(
    matchesFlowReceipt(
      {
        ...command,
        scheduleAmounts: {
          ...command.scheduleAmounts,
          schedules: [
            {
              ...command.scheduleAmounts.schedules[0],
              expectedVersion: Number.MAX_SAFE_INTEGER,
            },
          ],
        },
      },
      receipt(saved, 8),
    ),
  ).toBe(false);
});

import { expect, it } from "vitest";
import { flowEntitySchema, type FlowEditorInput } from "../src/flows.js";
import { accountEntitySchema } from "../src/accounts.js";
import { categoryEntitySchema } from "../src/categories.js";
import {
  flowFormBaseline,
  initialFlowForm,
  flowFormCategory,
  flowFormInput,
  flowFormDirty,
  flowFormCommand,
} from "../src/flow-form.js";
import {
  flowFormRemovedSchedules,
  flowFormRemovalReview,
} from "../src/flow-removal-review.js";
import { flowFormAmountReview } from "../src/flow-amount-review.js";
import type { ScheduleDeletionImpact } from "../src/schedule-deletion.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const metadata = {
  budgetId: id(1),
  createdAt: "2026-11-06T00:00:00.000Z",
  updatedAt: "2026-11-06T00:00:00.000Z",
  version: 2,
};
const account = accountEntitySchema.parse({
  ...metadata,
  id: id(2),
  name: "Checking",
  description: null,
  iconName: null,
  type: "checking",
  balance: 0,
  bankAccountId: null,
  lastModifiedBy: null,
  sortOrder: "1",
});
const destination = { ...account, id: id(3), name: "Savings" };
const expense = categoryEntitySchema.parse({
  ...metadata,
  id: id(4),
  name: "Groceries",
  description: null,
  iconName: null,
  type: "expense",
  parentId: null,
  sortOrder: "1",
});
const transfer = {
  ...expense,
  id: id(5),
  type: "transfer" as const,
  name: "Transfer",
};
const flow = flowEntitySchema.parse({
  ...metadata,
  id: id(6),
  name: "Weekly food",
  description: "Detail",
  bankDescription: "STORE",
  accountId: account.id,
  categoryId: expense.id,
  transferToAccountId: null,
  autoPay: true,
  showProgress: true,
  spansPeriod: true,
  sortOrder: "2",
  schedules: [
    {
      ...metadata,
      id: id(7),
      flowId: id(6),
      kind: "weekly",
      startDate: "2026-11-02",
      oneTimeDate: null,
      endDate: null,
      startingPosition: 1,
      intervalEvery: 1,
      weekdays: [2, 6],
      monthDays: [],
      amount: 500,
      resolvedPositions: [1],
      deletedPositions: [2],
    },
  ],
});
const initial = () =>
  initialFlowForm(flow, "2026-11-06", "USD", "en-US", "new");
const input = (draft = initial()) =>
  flowFormInput(
    draft,
    id(1),
    [account, destination],
    [expense, transfer],
    "USD",
    "en-US",
  );
it("pins the newest matching complete aggregate, detached from later changes and deeply frozen", () => {
  const live = structuredClone({ ...flow, version: 3, name: "Current" });
  const baseline = flowFormBaseline(flow, [
    { ...live, id: id(9) },
    { ...live, budgetId: id(9), schedules: [] },
    live,
  ]);
  expect(baseline).toEqual(live);
  expect(baseline).not.toBe(live);
  expect(Object.isFrozen(baseline)).toBe(true);
  expect(Object.isFrozen(baseline.schedules)).toBe(true);
  for (const row of baseline.schedules) {
    expect(Object.isFrozen(row)).toBe(true);
    for (const values of [
      row.weekdays,
      row.monthDays,
      row.resolvedPositions,
      row.deletedPositions,
    ])
      expect(Object.isFrozen(values)).toBe(true);
  }
  live.name = "Later";
  const liveSchedule = live.schedules[0]!;
  if (liveSchedule.kind !== "weekly")
    throw new Error("Expected weekly fixture");
  liveSchedule.weekdays.push(7);
  expect(baseline.name).toBe("Current");
  expect(baseline.schedules[0]!.weekdays).toEqual([2, 6]);
  expect(flowFormBaseline(flow, [])).toEqual(flow);
  expect(flowFormBaseline(flow, [{ ...flow, version: 1 }])).toEqual(flow);
  expect(flowFormBaseline(flow, [flow])).toEqual(flow);
});
it("keeps new-flow defaults explicit and does not add a schedule to an existing empty flow", () => {
  const draft = initialFlowForm(null, "2026-11-06", "USD", "en-US", "first");
  expect(draft).toMatchObject({
    name: "",
    description: null,
    bankDescription: null,
    accountId: null,
    categoryId: null,
    transferToAccountId: null,
    autoPay: false,
    showProgress: false,
    spansPeriod: false,
    schedules: [
      {
        key: "first",
        id: null,
        amountText: "$0.00",
        kind: "one-time",
        oneTimeDate: "2026-11-06",
      },
    ],
  });
  expect(input(draft)).toBeNull();
  expect(
    initialFlowForm(
      {
        ...flow,
        schedules: [],
        description: null,
        bankDescription: null,
        autoPay: false,
        showProgress: false,
        spansPeriod: false,
      },
      "2026-11-06",
      "USD",
      "en-US",
      "unused",
    ),
  ).toMatchObject({
    schedules: [],
    description: null,
    bankDescription: null,
    autoPay: false,
    showProgress: false,
    spansPeriod: false,
  });
  const draftCopy = initial();
  draftCopy.schedules[0]!.weekdays.push(3);
  expect(flow.schedules[0]!.weekdays).toEqual([2, 6]);
});
it("selects transfer categories without rewriting timing and clears incompatible display settings", () => {
  const draft = { ...initial(), transferToAccountId: destination.id };
  const moved = flowFormCategory(draft, id(1), transfer.id, [
    expense,
    transfer,
  ]);
  expect(moved).toMatchObject({
    categoryId: transfer.id,
    transferToAccountId: destination.id,
    showProgress: false,
    spansPeriod: false,
  });
  expect(moved.schedules).toEqual(draft.schedules);
  expect(input(moved)).toMatchObject({
    categoryId: transfer.id,
    transferToAccountId: destination.id,
  });
  expect(flowFormCategory(draft, id(1), expense.id, [expense])).toMatchObject({
    transferToAccountId: null,
    showProgress: true,
    spansPeriod: true,
  });
  expect(() => flowFormCategory(draft, id(9), expense.id, [expense])).toThrow(
    "missing_reference",
  );
  expect(() => flowFormCategory(draft, id(1), id(9), [expense])).toThrow(
    "missing_reference",
  );
});
it("requires current same-budget accounts and categories and rejects self or incomplete transfers", () => {
  const draft = initial();
  for (const patch of [
    { accountId: null },
    { categoryId: null },
    { accountId: id(9) },
    { categoryId: id(9) },
    { transferToAccountId: destination.id },
    { categoryId: transfer.id, transferToAccountId: account.id },
    { categoryId: transfer.id, transferToAccountId: null },
    { categoryId: transfer.id, transferToAccountId: id(9) },
  ])
    expect(input({ ...draft, ...patch })).toBeNull();
  expect(
    flowFormInput(
      draft,
      id(1),
      [{ ...account, budgetId: id(9) }],
      [expense],
      "USD",
      "en-US",
    ),
  ).toBeNull();
  expect(
    flowFormInput(
      draft,
      id(1),
      [account],
      [{ ...expense, budgetId: id(9) }],
      "USD",
      "en-US",
    ),
  ).toBeNull();
  const moved = {
    ...draft,
    categoryId: transfer.id,
    transferToAccountId: destination.id,
  };
  expect(
    flowFormInput(
      moved,
      id(1),
      [account, { ...destination, budgetId: id(9) }],
      [transfer],
      "USD",
      "en-US",
    ),
  ).toBeNull();
  expect(input({ ...draft, categoryId: id(8) })).toBeNull();
});
it("validates complete metadata and child definitions without sending local keys or financial summaries", () => {
  const draft = initial();
  expect(input({ ...draft, name: "  Weekly food  " })).toEqual({
    name: "Weekly food",
    description: "Detail",
    bankDescription: "STORE",
    accountId: account.id,
    categoryId: expense.id,
    transferToAccountId: null,
    autoPay: true,
    showProgress: true,
    spansPeriod: true,
    schedules: [
      {
        id: id(7),
        amount: 500,
        timing: {
          kind: "weekly",
          startDate: "2026-11-02",
          intervalEvery: 1,
          weekdays: [2, 6],
          startingPosition: 1,
          endDate: null,
        },
      },
    ],
  });
  for (const patch of [
    { name: "" },
    { name: "N".repeat(201) },
    { description: "🥕".repeat(1001) },
    { bankDescription: "a\0b" },
  ])
    expect(input({ ...draft, ...patch })).toBeNull();
  expect(
    input({
      ...draft,
      schedules: [{ ...draft.schedules[0]!, amountText: "-1" }],
    }),
  ).toBeNull();
  expect(
    input({
      ...draft,
      schedules: [draft.schedules[0]!, { ...draft.schedules[0]! }],
    }),
  ).toBeNull();
  expect(
    input({
      ...draft,
      schedules: [
        draft.schedules[0]!,
        { ...draft.schedules[0]!, key: "different" },
      ],
    }),
  ).toBeNull();
  expect(
    input({ ...draft, schedules: [], description: "", bankDescription: "" }),
  ).toMatchObject({ schedules: [], description: "", bankDescription: "" });
});
it("compares semantic selection order while ignoring only local row keys", () => {
  const draft = initial();
  draft.schedules[0]!.monthDays = [32, 1];
  const next = structuredClone(draft);
  next.schedules[0]!.key = "different";
  next.schedules[0]!.weekdays.reverse();
  next.schedules[0]!.monthDays.reverse();
  expect(flowFormDirty(draft, next)).toBe(false);
  for (const patch of [
    { name: "Renamed" },
    { description: "" },
    { bankDescription: null },
    { autoPay: false },
    { showProgress: false },
    { spansPeriod: false },
    { transferToAccountId: destination.id },
    { schedules: [] },
  ])
    expect(flowFormDirty(draft, { ...draft, ...patch })).toBe(true);
  next.schedules[0]!.id = id(8);
  expect(flowFormDirty(draft, next)).toBe(true);
  expect(draft.schedules[0]!.monthDays).toEqual([32, 1]);
});
it("assembles exact create/update commands from a pinned root version and owned child identities", () => {
  const baseline = flowFormBaseline(flow, [flow]);
  const fields = input()!;
  const command = flowFormCommand(id(10), id(1), baseline, fields);
  expect(command).toEqual({
    command: "flow.update",
    requestId: id(10),
    budgetId: id(1),
    flowId: flow.id,
    expectedVersion: 2,
    patch: fields,
  });
  const create: FlowEditorInput = {
    ...fields,
    schedules: fields.schedules.map(({ amount, timing }) => ({
      amount,
      timing,
    })),
  };
  expect(flowFormCommand(id(10), id(1), null, create)).toEqual({
    command: "flow.create",
    requestId: id(10),
    budgetId: id(1),
    input: create,
  });
  expect(
    flowFormCommand(id(10), id(1), baseline, {
      ...fields,
      schedules: [...fields.schedules, ...create.schedules],
    }),
  ).toMatchObject({
    patch: { schedules: [...fields.schedules, ...create.schedules] },
  });
  expect(
    flowFormCommand(id(10), id(1), { ...baseline, version: 3 }, fields),
  ).toMatchObject({ expectedVersion: 3 });
  expect(() => flowFormCommand(id(10), id(9), baseline, fields)).toThrow(
    "invalid_input",
  );
  expect(() => flowFormCommand(id(10), id(1), null, fields)).toThrow(
    "invalid_input",
  );
  expect(() =>
    flowFormCommand(id(10), id(1), baseline, {
      ...fields,
      schedules: [{ ...fields.schedules[0]!, id: id(9) }],
    }),
  ).toThrow("invalid_input");
  expect(() =>
    flowFormCommand(id(10), id(1), baseline, {
      ...fields,
      schedules: [...fields.schedules, ...fields.schedules],
    }),
  ).toThrow();
  expect(() => flowFormCommand("bad", id(1), baseline, fields)).toThrow();
  expect(
    flowFormCommand(id(10), id(1), baseline, { ...fields, schedules: [] }),
  ).toMatchObject({ patch: { schedules: [] } });
});

const pair = {
  ...flow,
  schedules: [flow.schedules[0]!, { ...flow.schedules[0]!, id: id(8) }],
};
const impact = (scheduleId: string): ScheduleDeletionImpact => ({
  budgetId: flow.budgetId,
  permission: "owner",
  scopeRevision: 7,
  flow: pair,
  scheduleId,
  affected: {
    occurrenceChanges: 1,
    resolvedOccurrences: 1,
    deletedOccurrences: 1,
    history: 2,
    transactions: 1,
    linkedReceipts: 1,
    receiptPostings: 1,
  },
});
it("binds only changed retained amounts to the selected child versions without changing caller data", () => {
  const fields = input()!;
  expect(flowFormAmountReview(flow, fields, 7)).toBeNull();
  expect(
    flowFormAmountReview(flow, { ...fields, schedules: [] }, 7),
  ).toBeNull();
  const proposed = {
    ...fields,
    schedules: [
      { ...fields.schedules[0]!, id: id(8), amount: 0 },
      { ...fields.schedules[0]!, amount: Number.MAX_SAFE_INTEGER },
      { amount: 12, timing: fields.schedules[0]!.timing },
    ],
  };
  const selected = {
    ...pair,
    schedules: [pair.schedules[0]!, { ...pair.schedules[1]!, version: 3 }],
  };
  const before = structuredClone({ selected, proposed });
  expect(flowFormAmountReview(selected, proposed, 7)).toEqual({
    expectedScopeRevision: 7,
    schedules: [
      { scheduleId: id(8), expectedVersion: 3, amount: 0 },
      {
        scheduleId: id(7),
        expectedVersion: 2,
        amount: Number.MAX_SAFE_INTEGER,
      },
    ],
  });
  expect({ selected, proposed }).toEqual(before);
  expect(
    flowFormAmountReview(
      { ...flow, schedules: [] },
      {
        ...fields,
        schedules: [{ amount: 12, timing: fields.schedules[0]!.timing }],
      },
      7,
    ),
  ).toBeNull();
});
it("refuses missing retained children and malformed amount review boundaries", () => {
  const fields = input()!;
  const changed = {
    ...fields,
    schedules: [{ ...fields.schedules[0]!, amount: 0 }],
  };
  expect(() =>
    flowFormAmountReview({ ...flow, schedules: [] }, changed, 7),
  ).toThrow("version_conflict");
  for (const revision of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1])
    expect(() => flowFormAmountReview(flow, changed, revision)).toThrow();
  expect(() =>
    flowFormAmountReview(
      { ...flow, schedules: [{ ...flow.schedules[0]!, version: 0 }] },
      changed,
      7,
    ),
  ).toThrow();
  for (const amount of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1])
    expect(() =>
      flowFormAmountReview(
        flow,
        { ...fields, schedules: [{ ...fields.schedules[0]!, amount }] },
        7,
      ),
    ).toThrow();
  expect(() =>
    flowFormAmountReview(
      flow,
      { ...changed, schedules: [...changed.schedules, ...changed.schedules] },
      7,
    ),
  ).toThrow();
});
it("assembles coherent mixed reviews and refuses persisted reviews on new flows", () => {
  const fields = input()!;
  const timing = { ...fields.schedules[0]!.timing, endDate: "2026-12-31" };
  const proposed = {
    ...fields,
    schedules: [{ ...fields.schedules[0]!, amount: 0, timing }],
  };
  const reviews = {
    scheduleRemovals: {
      expectedScopeRevision: 7,
      schedules: [{ scheduleId: id(8), expectedVersion: 2 }],
    },
    scheduleTimings: {
      expectedScopeRevision: 7,
      schedules: [{ scheduleId: id(7), expectedVersion: 2, timing }],
    },
    scheduleAmounts: {
      expectedScopeRevision: 7,
      schedules: [{ scheduleId: id(7), expectedVersion: 2, amount: 0 }],
    },
  };
  expect(
    flowFormCommand(id(10), flow.budgetId, pair, proposed, reviews),
  ).toMatchObject({
    ...reviews,
    patch: proposed,
  });
  for (const review of [
    { scheduleTimings: reviews.scheduleTimings },
    { scheduleAmounts: reviews.scheduleAmounts },
  ])
    expect(() =>
      flowFormCommand(
        id(10),
        flow.budgetId,
        null,
        { ...fields, schedules: [] },
        review,
      ),
    ).toThrow("invalid_input");
  expect(() =>
    flowFormCommand(id(10), flow.budgetId, pair, proposed, {
      ...reviews,
      scheduleAmounts: { ...reviews.scheduleAmounts, expectedScopeRevision: 8 },
    }),
  ).toThrow();
  expect(() =>
    flowFormCommand(id(10), flow.budgetId, pair, fields, reviews),
  ).toThrow();
});
it("reviews precisely the persisted omissions, ignoring new draft schedules and retaining child order", () => {
  const fields = input()!;
  const proposed = {
    ...fields,
    schedules: [
      ...fields.schedules,
      { amount: 3, timing: fields.schedules[0]!.timing },
    ],
  };
  expect(flowFormRemovedSchedules(pair, proposed).map((row) => row.id)).toEqual(
    [id(8)],
  );
  const reviews = [impact(id(8))];
  const before = structuredClone({ pair, proposed, reviews });
  const reviewed = flowFormRemovalReview(pair, proposed, reviews);
  expect(reviewed).toEqual({
    state: "ready",
    review: {
      expectedScopeRevision: 7,
      schedules: [{ scheduleId: id(8), expectedVersion: 2 }],
    },
  });
  expect(
    flowFormCommand(id(10), flow.budgetId, pair, proposed, {
      scheduleRemovals: reviewed.review!,
    }),
  ).toMatchObject({ scheduleRemovals: reviewed.review });
  expect({ pair, proposed, reviews }).toEqual(before);
  expect(
    flowFormRemovalReview(pair, { ...fields, schedules: [] }, [
      impact(id(8)),
      impact(id(7)),
    ]),
  ).toEqual({
    state: "ready",
    review: {
      expectedScopeRevision: 7,
      schedules: [
        { scheduleId: id(7), expectedVersion: 2 },
        { scheduleId: id(8), expectedVersion: 2 },
      ],
    },
  });
});
it("needs no removal review when all persisted children remain or the current flow has none", () => {
  const fields = input()!;
  expect(flowFormRemovalReview(flow, fields, [])).toEqual({
    state: "ready",
    review: null,
  });
  expect(
    flowFormRemovalReview(
      { ...flow, schedules: [] },
      { ...fields, schedules: [] },
      [impact(id(7))],
    ),
  ).toEqual({ state: "ready", review: null });
  expect(() =>
    flowFormCommand(
      id(10),
      flow.budgetId,
      null,
      { ...fields, schedules: [] },
      {
        scheduleRemovals: {
          expectedScopeRevision: 7,
          schedules: [{ scheduleId: id(7), expectedVersion: 2 }],
        },
      },
    ),
  ).toThrow("invalid_input");
});
it("requires a coherent current review after missing, duplicate, foreign or stale schedule snapshots", () => {
  const fields = { ...input()!, schedules: [] };
  const original = impact(id(7));
  const sibling = impact(id(8));
  for (const reviews of [
    [],
    [original],
    [original, original],
    [{ ...original, scheduleId: id(9) }, sibling],
    [{ ...original, budgetId: id(9) }, sibling],
    [{ ...original, flow: { ...pair, budgetId: id(9) } }, sibling],
    [{ ...original, flow: { ...pair, id: id(9) } }, sibling],
    [{ ...original, flow: { ...pair, version: 3 } }, sibling],
    [original, { ...sibling, scopeRevision: 8 }],
    [{ ...original, flow: { ...pair, schedules: [] } }, sibling],
    [
      {
        ...original,
        flow: { ...pair, schedules: [{ ...pair.schedules[0]!, version: 3 }] },
      },
      sibling,
    ],
  ])
    expect(flowFormRemovalReview(pair, fields, reviews)).toEqual({
      state: "changed",
      review: null,
    });
});

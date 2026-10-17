import { describe, expect, it } from "vitest";
import {
  accountSnapshotSchema,
  categorySnapshotSchema,
  historyEntitySchema,
  scheduleSnapshotSchema,
} from "../src/history.js";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const original = {
  id: id(1),
  budgetId: id(2),
  flowId: id(3),
  scheduleId: id(4),
  position: 1,
  status: "resolved",
  dueDate: "2026-10-01",
  payOnDate: "2026-10-02",
  paidDate: "2026-10-03",
  name: "Synthetic history",
  description: null,
  amount: -100,
  budgetedAmount: -125,
  accountId: id(5),
  categoryId: id(6),
  transferToAccountId: null,
  accountSnapshot: {
    id: id(5),
    name: "Synthetic account",
    type: "checking",
    iconName: null,
  },
  categorySnapshot: {
    id: id(6),
    name: "Synthetic category",
    type: "expense",
    iconName: "basket",
    parent: null,
    paletteIndex: 0,
  },
  transferSnapshot: null,
  scheduleSnapshot: {
    id: id(4),
    flowId: id(3),
    amount: 125,
    timing: {
      kind: "one-time",
      oneTimeDate: "2026-10-01",
      startingPosition: 1,
      endDate: null,
    },
  },
  changeId: null,
  trackActuals: false,
  transactionIds: [],
  createdAt: "2026-10-03T12:00:00.000Z",
  updatedAt: "2026-10-03T12:00:00.000Z",
  version: 1,
};

describe("complete historical entity and snapshot contract", () => {
  it("retains original labels, ancestry and occurrence identity after live references disappear", () => {
    expect(historyEntitySchema.parse(original)).toEqual(original);
    const retained = {
      ...original,
      flowId: null,
      accountId: null,
      categoryId: null,
      status: "deleted",
      paidDate: null,
      description: "Synthetic retained description",
      budgetedAmount: null,
      changeId: id(7),
      trackActuals: true,
      transactionIds: [id(8), id(9)],
      categorySnapshot: {
        ...original.categorySnapshot,
        parent: {
          id: id(10),
          name: "Synthetic original parent",
          iconName: null,
        },
      },
    };
    expect(historyEntitySchema.parse(retained)).toEqual(retained);
    expect(
      historyEntitySchema.parse({
        ...original,
        categorySnapshot: {
          ...original.categorySnapshot,
          type: "income",
          paletteIndex: null,
        },
        amount: 100,
      }).amount,
    ).toBe(100);
    expect(
      historyEntitySchema.parse({
        ...original,
        amount: Number.MAX_SAFE_INTEGER,
        budgetedAmount: -Number.MAX_SAFE_INTEGER,
      }).amount,
    ).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("requires transfer snapshots to agree with direction and distinct original accounts", () => {
    const transfer = {
      ...original,
      categorySnapshot: { ...original.categorySnapshot, type: "transfer" },
      transferToAccountId: id(11),
      transferSnapshot: {
        id: id(11),
        name: "Synthetic destination",
        type: "savings",
        iconName: "vault",
      },
    };
    expect(historyEntitySchema.parse(transfer)).toEqual(transfer);
    expect(
      historyEntitySchema.parse({ ...transfer, transferToAccountId: null })
        .transferSnapshot,
    ).toEqual(transfer.transferSnapshot);
    for (const value of [
      { ...transfer, transferSnapshot: null },
      { ...transfer, categorySnapshot: original.categorySnapshot },
      { ...transfer, transferToAccountId: id(12) },
      {
        ...transfer,
        transferToAccountId: original.accountId,
        transferSnapshot: original.accountSnapshot,
      },
      { ...original, transferToAccountId: id(11) },
    ])
      expect(historyEntitySchema.safeParse(value).success).toBe(false);
  });

  it("rejects mismatched identities, duplicate transaction IDs and malformed or extra data", () => {
    for (const patch of [
      { accountId: id(99) },
      { categoryId: id(99) },
      { flowId: id(99) },
      { scheduleId: id(99) },
      { transactionIds: [id(8), id(8)] },
      { actorId: id(99) },
      { status: "scheduled" },
      { amount: 0.1 },
      { amount: Number.MAX_SAFE_INTEGER + 1 },
      { amount: Infinity },
      { budgetedAmount: "125" },
      { position: 0 },
      { version: 0 },
      { dueDate: "2026-02-29" },
      { payOnDate: "2026-10-01T12:00:00.000Z" },
      { createdAt: "2026-10-03T12:00:00Z" },
      { updatedAt: "2026-10-03" },
      { accountSnapshot: {} },
      { categorySnapshot: null },
      { scheduleSnapshot: {} },
      { accountSnapshot: { ...original.accountSnapshot, balance: 100 } },
      {
        categorySnapshot: {
          ...original.categorySnapshot,
          parent: {
            id: original.categoryId,
            name: "Synthetic self",
            iconName: null,
          },
        },
      },
    ])
      expect(
        historyEntitySchema.safeParse({ ...original, ...patch }).success,
      ).toBe(false);
  });

  it("validates exact snapshot shapes and reuses the complete schedule timing contract", () => {
    expect(accountSnapshotSchema.parse(original.accountSnapshot)).toEqual(
      original.accountSnapshot,
    );
    expect(categorySnapshotSchema.parse(original.categorySnapshot)).toEqual(
      original.categorySnapshot,
    );
    for (const snapshot of [
      { ...original.accountSnapshot, type: "foreign" },
      { ...original.accountSnapshot, name: "" },
      { ...original.accountSnapshot, iconName: undefined },
    ])
      expect(accountSnapshotSchema.safeParse(snapshot).success).toBe(false);
    for (const snapshot of [
      { ...original.categorySnapshot, paletteIndex: -1 },
      {
        ...original.categorySnapshot,
        parent: {
          id: id(10),
          name: "Synthetic parent",
          iconName: null,
          parent: null,
        },
      },
      {
        ...original.categorySnapshot,
        parent: { id: id(10), name: "", iconName: null },
      },
    ])
      expect(categorySnapshotSchema.safeParse(snapshot).success).toBe(false);
    for (const timing of [
      original.scheduleSnapshot.timing,
      {
        kind: "weekly",
        startDate: "2026-10-01",
        endDate: null,
        intervalEvery: 1,
        weekdays: [1, 7],
        startingPosition: 1,
      },
      {
        kind: "monthly",
        startDate: "2026-10-01",
        endDate: "2026-12-31",
        intervalEvery: 2,
        monthDays: [1, 32],
        startingPosition: 3,
      },
    ])
      expect(
        scheduleSnapshotSchema.parse({ ...original.scheduleSnapshot, timing })
          .timing,
      ).toEqual(timing);
    for (const patch of [
      { amount: -1 },
      { amount: 0.5 },
      { id: null },
      { flowId: null },
      { resolvedPositions: [] },
      {
        timing: { ...original.scheduleSnapshot.timing, endDate: "2026-09-30" },
      },
      { timing: { ...original.scheduleSnapshot.timing, zone: "UTC" } },
    ])
      expect(
        scheduleSnapshotSchema.safeParse({
          ...original.scheduleSnapshot,
          ...patch,
        }).success,
      ).toBe(false);
  });
});

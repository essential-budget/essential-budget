import { describe, expect, it } from "vitest";
import {
  presentBudgetOccurrences,
  presentBudgetReportOccurrences,
} from "../src/occurrence-presentation.js";
import {
  projectBudgetReportOccurrences,
  projectReportOccurrences,
} from "../src/report-occurrences.js";
import { budgetOccurrenceProjectionInput } from "../src/budget-occurrences.js";
import { occurrenceMutationIntent } from "../src/occurrence-intent.js";
import { occurrenceMutationResultSchema } from "../src/occurrence-changes.js";
import { occurrenceMoveIntent } from "../src/occurrence-move-intent.js";
import type { OccurrenceView } from "../src/occurrence-state.js";
import {
  snapshot,
  metadata,
  payment,
  history,
} from "./budget-occurrences-fixture.js";
import { occurrenceMoveReceiptFixture } from "./occurrence-move-receipt-fixture.js";
import { freeze, id } from "./fixtures.js";

const range = { start: "2026-02-01", end: "2026-02-28" };
const window = { from: range.start, until: range.end, locale: "en-US" };
const original = {
  ...metadata,
  id: id(103),
  flowId: id(1),
  scheduleId: id(2),
  position: 3,
  amount: 200,
  payOnDate: "2026-02-20",
  name: "Synthetic customization",
};

function data() {
  const value = snapshot();
  value.permission = "owner";
  value.flows[0]!.schedules[0]!.monthDays = [1];
  return value;
}

function update() {
  return occurrenceMutationIntent(
    {
      command: "occurrence.update",
      requestId: id(800),
      budgetId: id(20),
      flowId: id(1),
      scheduleId: id(2),
      position: 3,
      expectedFlowVersion: 1,
      expectedVersion: null,
      patch: {
        payOnDate: { operation: "set", value: original.payOnDate },
        amount: { operation: "set", value: original.amount },
      },
    },
    null,
  );
}

function receipt() {
  return occurrenceMutationResultSchema.parse({
    requestId: id(800),
    scopeRevision: 8,
    entities: [
      { kind: "flow", entity: { ...data().flows[0]!, version: 2 } },
      { kind: "occurrence-change", entity: original },
    ],
    deleted: [],
  });
}

function present(view: OccurrenceView) {
  return presentBudgetReportOccurrences(freeze(view), range, "en-US");
}

describe("shared report presentation", () => {
  it("matches complete-read reports without manufacturing persistence or advancing the read cursor", () => {
    const input = freeze({ data: data(), committed: [], pending: [] });
    const actual = present(input);
    const expected = projectBudgetReportOccurrences(input.data, range, "en-US");
    expect(actual).toMatchObject({
      readRevision: 7,
      latestRevision: 7,
      accounts: input.data.accounts,
      categories: input.data.categories,
      flows: input.data.flows,
      range,
      openOccurrences: expected.openOccurrences,
      history: expected.history,
    });
    expect(actual.openOccurrences).toEqual(
      presentBudgetOccurrences(input, window).openOccurrences,
    );
    expect(Object.isFrozen(actual.accounts)).toBe(true);
    expect(Object.isFrozen(actual.accounts[0])).toBe(true);
    expect(Object.isFrozen(actual.flows)).toBe(true);
    for (const key of ["data", "changes", "calculation", "scopeRevision"])
      expect(actual).not.toHaveProperty(key);
  });

  it.each(["saving", "uncertain"] as const)(
    "includes a %s customization whose original due date is outside the report",
    (status) => {
      const input = {
        data: data(),
        committed: [],
        pending: [{ command: update(), status }],
      };
      const actual = present(input);
      expect(
        actual.openOccurrences.map((row) => [
          row.position,
          row.dueDate,
          row.payOnDate,
          row.plannedAmount,
        ]),
      ).toEqual([
        [2, "2026-02-01", "2026-02-01", -100],
        [3, "2026-03-01", "2026-02-20", -200],
      ]);
      expect(actual.openOccurrences[1]).not.toHaveProperty("id");
      expect(actual.openOccurrences[1]).not.toHaveProperty("version");
      expect(actual).toMatchObject({ readRevision: 7, latestRevision: 7 });
      expect(input.data.changes).toEqual([]);
      expect(input.data.accounts[0]!.balance).toBe(1000);
    },
  );

  it.each(["saving", "uncertain"] as const)(
    "moves a complete %s group into one day without collapsing schedule identities",
    (status) => {
      const f = occurrenceMoveReceiptFixture();
      f.initial.openTransactions.push(payment());
      const pending = [
        { command: occurrenceMoveIntent(f.command, f.initial), status },
      ];
      const input = { data: f.initial, committed: [], pending };
      const actual = presentBudgetReportOccurrences(
        freeze(input),
        { start: "2026-02-10", end: "2026-02-10" },
        "es-ES",
      );
      expect(
        actual.openOccurrences.map((row) => [
          row.flowId,
          row.scheduleId,
          row.position,
          row.sortOrder,
        ]),
      ).toEqual([
        [id(1), id(2), 1, "1"],
        [id(1), id(7), 1, "2"],
        [id(5), id(6), 1, "3"],
      ]);
      expect(actual.openOccurrences[0]).toMatchObject({
        transactionTotal: 25,
        remainingAmount: -75,
        projectedAmount: -75,
      });
      expect(
        actual.openOccurrences[0]!.transactions.map((row) => row.id),
      ).toEqual([id(80)]);
      const january = presentBudgetReportOccurrences(
        input,
        { start: "2026-01-01", end: "2026-01-01" },
        "es-ES",
      );
      expect(january.openOccurrences).toEqual([]);
      expect(actual.accounts).toEqual(f.initial.accounts);
      expect(f.initial.changes).toHaveLength(1);
    },
  );

  it("resets date and amount overrides while retaining applied/deferred payments and discarding inert contributions", () => {
    const initial = data();
    const customization = { ...original, position: 2, payOnDate: "2026-03-10" };
    initial.changes = [customization];
    initial.openTransactions = [
      payment(80, { position: 2 }),
      payment(81, { position: 2, amount: 40, balanceState: "deferred" }),
      payment(82, { position: 2, amount: 90, balanceState: "inert" }),
    ];
    const command = occurrenceMutationIntent(
      {
        command: "occurrence.reset",
        requestId: id(801),
        budgetId: id(20),
        flowId: id(1),
        scheduleId: id(2),
        position: 2,
        expectedFlowVersion: 1,
        expectedVersion: 1,
      },
      customization,
    );
    const input = {
      data: initial,
      committed: [],
      pending: [{ command, status: "saving" as const }],
    };
    const actual = present(input);
    expect(actual.openOccurrences).toHaveLength(1);
    expect(actual.openOccurrences[0]).toMatchObject({
      position: 2,
      payOnDate: range.start,
      name: "Synthetic current",
      plannedAmount: -100,
      transactionTotal: 65,
      remainingAmount: -35,
      projectedAmount: -75,
    });
    expect(
      actual.openOccurrences[0]!.transactions.map((row) => row.id),
    ).toEqual([id(80), id(81)]);
    expect(actual.openOccurrences).toEqual(
      presentBudgetOccurrences(input, window).openOccurrences,
    );
    expect(initial.changes).toEqual([customization]);
    expect(actual.accounts[0]!.balance).toBe(1000);
  });

  it("adopts real committed values, drops the acknowledged draft, and preserves the original read revision", () => {
    const initial = data();
    const saved = receipt();
    saved.entities.push({
      kind: "account",
      entity: { ...initial.accounts[0]!, balance: 925, version: 2 },
    });
    const actual = present({
      data: initial,
      committed: [saved],
      pending: [{ command: update(), status: "uncertain" }],
    });
    expect(actual).toMatchObject({ readRevision: 7, latestRevision: 8 });
    expect(actual.accounts[0]).toMatchObject({ balance: 925, version: 2 });
    expect(actual.flows[0]!.version).toBe(2);
    expect(
      actual.openOccurrences.map((row) => [
        row.position,
        row.name,
        row.plannedAmount,
      ]),
    ).toEqual([
      [2, "Synthetic current", -100],
      [3, original.name, -200],
    ]);
    expect(initial.changes).toEqual([]);
    expect(initial.accounts[0]!.balance).toBe(1000);
  });

  it("uses committed grouped move receipts for identical report membership", () => {
    const f = occurrenceMoveReceiptFixture();
    const command = occurrenceMoveIntent(f.command, f.initial);
    const draft = present({
      data: f.initial,
      committed: [],
      pending: [{ command, status: "saving" }],
    });
    const actual = present({
      data: f.initial,
      committed: [f.receipt],
      pending: [{ command, status: "uncertain" }],
    });
    expect(actual.openOccurrences).toEqual(draft.openOccurrences);
    expect(actual).toMatchObject({ readRevision: 7, latestRevision: 8 });
    expect(actual.flows.map((row) => row.version)).toEqual([2, 2]);
  });

  it("does not reintroduce moved-out rows from an older receipt or stale draft after a newer read", () => {
    const initial = data();
    initial.scopeRevision = 9;
    initial.flows[0]!.version = 3;
    initial.changes = [{ ...original, version: 2, payOnDate: "2026-03-12" }];
    const actual = present({
      data: initial,
      committed: [receipt()],
      pending: [{ command: update(), status: "uncertain" }],
    });
    expect(actual).toMatchObject({ readRevision: 9, latestRevision: 9 });
    expect(actual.openOccurrences.map((row) => row.position)).toEqual([2]);
  });

  it("keeps reset tombstones newer than a replayed customization so a moved-in row cannot resurrect", () => {
    const saved = receipt();
    const reset = occurrenceMutationResultSchema.parse({
      requestId: id(801),
      scopeRevision: 9,
      entities: [{ kind: "flow", entity: { ...data().flows[0]!, version: 3 } }],
      deleted: [{ kind: "occurrence-change", id: original.id, version: 2 }],
    });
    const replay = { ...saved, requestId: id(802), scopeRevision: 10 };
    const actual = present({
      data: data(),
      committed: [replay, reset, saved],
      pending: [],
    });
    expect(actual).toMatchObject({ readRevision: 7, latestRevision: 10 });
    expect(actual.flows[0]!.version).toBe(3);
    expect(actual.openOccurrences.map((row) => row.position)).toEqual([2]);
  });

  it("preserves frozen resolved and deleted history without regenerating their identities", () => {
    const initial = data();
    initial.history = [
      { ...history(), payOnDate: range.start },
      {
        ...history(),
        id: id(91),
        position: 2,
        dueDate: range.start,
        payOnDate: range.end,
        status: "deleted",
        amount: 0,
        transactionIds: [],
      },
    ];
    initial.flows[0]!.schedules[0]!.resolvedPositions = [1];
    initial.flows[0]!.schedules[0]!.deletedPositions = [2];
    initial.changes = [{ ...original, position: 1 }];
    const actual = present({ data: initial, committed: [], pending: [] });
    expect(actual.history).toEqual(initial.history);
    expect(
      actual.history.map((row) => [
        row.accountSnapshot.id,
        row.accountSnapshot.name,
        row.amount,
      ]),
    ).toEqual([
      [id(3), "Synthetic original account", -75],
      [id(3), "Synthetic original account", 0],
    ]);
    expect(actual.openOccurrences).toEqual([]);
  });

  it("retains orphaned archives without joining replacement entities by name", () => {
    const initial = data();
    initial.flows = [];
    initial.accounts = [
      {
        ...initial.accounts[0]!,
        id: id(99),
        name: "Synthetic original account",
      },
    ];
    initial.categories = [];
    initial.history = [
      {
        ...history(),
        flowId: null,
        accountId: null,
        categoryId: null,
        payOnDate: range.start,
      },
    ];
    const actual = present({ data: initial, committed: [], pending: [] });
    expect(actual.history).toEqual(initial.history);
    expect(actual.history[0]!.accountId).toBeNull();
    expect(actual.history[0]!.accountSnapshot.id).toBe(id(3));
    expect(actual.openOccurrences).toEqual([]);
  });

  it("suppresses all pending drafts when current authority is read-only", () => {
    const initial = data();
    initial.permission = "view";
    const actual = present({
      data: initial,
      committed: [],
      pending: [{ command: update(), status: "saving" }],
    });
    expect(actual.openOccurrences.map((row) => row.position)).toEqual([2]);
    expect(actual.latestRevision).toBe(7);
  });

  it("validates the calculation before dropping known legacy window fields", () => {
    const input = budgetOccurrenceProjectionInput(data(), {
      from: "2027-01-01",
      until: "2027-01-01",
      locale: "en-US",
    });
    const actual = projectReportOccurrences(freeze(input), range);
    expect(
      actual.openOccurrences.map((row) => [row.position, row.payOnDate]),
    ).toEqual([[2, range.start]]);
    for (const current of [
      { ...input.current, from: "not-a-date" },
      { ...input.current, extra: true },
    ])
      expect(() =>
        projectReportOccurrences({ ...input, current }, range),
      ).toThrow();
    expect(() =>
      projectReportOccurrences(
        { ...input, history: [{ ...history(), budgetId: id(999) }] },
        range,
      ),
    ).toThrow();
    expect(() => projectReportOccurrences(null, range)).toThrow();
    for (const invalid of [
      null,
      { start: range.end, end: range.start },
      { ...range, extra: true },
    ]) {
      expect(() => projectReportOccurrences(input, invalid)).toThrow();
      expect(() =>
        presentBudgetReportOccurrences(
          { data: data(), committed: [], pending: [] },
          invalid,
          "en-US",
        ),
      ).toThrow();
    }
  });
});

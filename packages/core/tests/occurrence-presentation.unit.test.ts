import { describe, expect, it } from "vitest";
import { presentBudgetOccurrences } from "../src/occurrence-presentation.js";
import { projectBudgetOccurrences } from "../src/budget-occurrences.js";
import { occurrenceMutationIntent } from "../src/occurrence-intent.js";
import { occurrenceMutationResultSchema } from "../src/occurrence-changes.js";
import {
  snapshot,
  metadata,
  window,
  payment,
  history,
} from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";

const baseline = {
  ...metadata,
  id: id(70),
  flowId: id(1),
  scheduleId: id(2),
  position: 1,
  amount: 0,
  name: "Customized",
  description: "Custom description",
  sortOrder: "0.5",
  paidDate: "2026-01-02",
};
function view() {
  return {
    data: { ...snapshot(), permission: "owner" as const, changes: [baseline] },
    committed: [],
    pending: [],
  };
}
function command(patch: unknown, previous: unknown = baseline) {
  return occurrenceMutationIntent(
    {
      command: "occurrence.update",
      requestId: id(90),
      budgetId: id(20),
      flowId: id(1),
      scheduleId: id(2),
      position: 1,
      expectedFlowVersion: 1,
      expectedVersion: previous === null ? null : 1,
      patch,
    },
    previous,
  );
}
function reset() {
  return occurrenceMutationIntent(
    {
      command: "occurrence.reset",
      requestId: id(90),
      budgetId: id(20),
      flowId: id(1),
      scheduleId: id(2),
      position: 1,
      expectedFlowVersion: 1,
      expectedVersion: 1,
    },
    baseline,
  );
}
function receipt(
  options: {
    revision?: number;
    request?: number;
    version?: number;
    removed?: number;
    amount?: number;
  } = {},
) {
  const version = options.version ?? 2;
  return occurrenceMutationResultSchema.parse({
    requestId: id(options.request ?? 90),
    scopeRevision: options.revision ?? 8,
    entities: [
      { kind: "flow", entity: { ...snapshot().flows[0]!, version } },
      ...(options.removed === undefined
        ? [
            {
              kind: "occurrence-change",
              entity: { ...baseline, version, amount: options.amount ?? 200 },
            },
          ]
        : []),
    ],
    deleted:
      options.removed === undefined
        ? []
        : [
            {
              kind: "occurrence-change",
              id: baseline.id,
              version: options.removed,
            },
          ],
  });
}

describe("explicit occurrence presentation", () => {
  it("shares the original complete-read projection and preserves input identity and revisions", () => {
    const input = freeze(view());
    const actual = presentBudgetOccurrences(input, window);
    expect(actual.openOccurrences).toEqual(
      projectBudgetOccurrences(input.data, window).openOccurrences,
    );
    expect(actual).toMatchObject({
      readRevision: 7,
      latestRevision: 7,
      accounts: input.data.accounts,
      categories: input.data.categories,
      flows: input.data.flows,
    });
    expect(actual.accounts).not.toBe(input.data.accounts);
    expect(actual.accounts[0]).not.toBe(input.data.accounts[0]);
    expect(Object.isFrozen(actual.accounts[0])).toBe(true);
    expect(actual).not.toHaveProperty("changes");
    expect(actual).not.toHaveProperty("data");
  });
  it("projects a new draft with zero/null/empty values without inventing a stored change", () => {
    const original = { ...snapshot(), permission: "edit" as const };
    const pending = command(
      {
        name: { operation: "set", value: "New name" },
        description: { operation: "set", value: "" },
        amount: { operation: "set", value: 0 },
        transferToAccountId: { operation: "set", value: null },
        paidDate: { operation: "set", value: null },
        status: { operation: "set", value: "pending" },
        payOnDate: { operation: "set", value: "2026-01-03" },
        sortOrder: undefined,
      },
      null,
    );
    const actual = presentBudgetOccurrences(
      freeze({
        data: original,
        committed: [],
        pending: [{ command: pending, status: "saving" }],
      }),
      window,
    );
    expect(actual.openOccurrences[0]).toMatchObject({
      name: "New name",
      description: "",
      plannedAmount: 0,
      transferToAccountId: null,
      paidDate: null,
      status: "pending",
      payOnDate: "2026-01-03",
      transactions: [],
    });
    expect(actual.openOccurrences[0]).not.toHaveProperty("id");
    expect(actual.openOccurrences[0]).not.toHaveProperty("version");
    expect(original.changes).toEqual([]);
    expect(actual.accounts).toEqual(original.accounts);
    expect(actual.readRevision).toBe(7);
  });
  it("applies inheritance and keeps unrelated overrides for uncertain drafts", () => {
    const input = view();
    const pending = command({
      name: { operation: "inherit" },
      description: { operation: "set", value: null },
      amount: { operation: "set", value: 200 },
      paidDate: { operation: "inherit" },
    });
    const actual = presentBudgetOccurrences(
      freeze({
        ...input,
        pending: [{ command: pending, status: "uncertain" }],
      }),
      window,
    );
    expect(actual.openOccurrences[0]).toMatchObject({
      name: "Synthetic current",
      description: null,
      plannedAmount: -200,
      sortOrder: "0.5",
      paidDate: null,
    });
    expect(input.data.changes[0]).toEqual(baseline);
  });
  it("resets overrides while retaining applied/deferred payments and ignoring inert history contributions", () => {
    const input = view();
    input.data.openTransactions = [
      payment(),
      payment(81, { amount: 40, balanceState: "deferred" }),
      payment(82, { amount: 90, balanceState: "inert" }),
    ];
    const actual = presentBudgetOccurrences(
      freeze({ ...input, pending: [{ command: reset(), status: "saving" }] }),
      window,
    );
    expect(actual.openOccurrences[0]).toMatchObject({
      name: "Synthetic current",
      plannedAmount: -100,
      transactionTotal: 65,
      remainingAmount: -35,
      projectedAmount: -75,
      sortOrder: "1",
      paidDate: null,
    });
    expect(
      actual.openOccurrences[0]!.transactions.map((row) => row.id),
    ).toEqual([id(80), id(81)]);
    expect(actual.accounts[0]!.balance).toBe(1000);
    expect(input.data.changes).toEqual([baseline]);
    expect(input.data.openTransactions.map((row) => row.id)).toEqual([
      id(80),
      id(81),
      id(82),
    ]);
  });
  it("retains payment-only occurrence identities when creating a pending customization", () => {
    const data = {
      ...snapshot(),
      permission: "owner" as const,
      openTransactions: [payment()],
    };
    const actual = presentBudgetOccurrences(
      freeze({
        data,
        committed: [],
        pending: [
          {
            command: command(
              { amount: { operation: "set", value: 200 } },
              null,
            ),
            status: "saving",
          },
        ],
      }),
      window,
    );
    expect(actual.openOccurrences[0]).toMatchObject({
      plannedAmount: -200,
      transactionTotal: 25,
      projectedAmount: -175,
    });
    expect(actual.openOccurrences[0]!.transactions[0]!.id).toBe(id(80));
    expect(data.changes).toEqual([]);
  });
  it("shows actual committed account/flow/change values while retaining the original read cursor", () => {
    const input = view();
    const saved = receipt();
    saved.entities.push({
      kind: "account",
      entity: { ...input.data.accounts[0]!, balance: 925, version: 2 },
    });
    const actual = presentBudgetOccurrences(
      freeze({ ...input, committed: [saved] }),
      window,
    );
    expect(actual).toMatchObject({ readRevision: 7, latestRevision: 8 });
    expect(actual.accounts[0]!.balance).toBe(925);
    expect(actual.accounts[0]!.version).toBe(2);
    expect(actual.flows[0]!.version).toBe(2);
    expect(actual.openOccurrences[0]!.plannedAmount).toBe(-200);
    expect(input.data.accounts[0]!.balance).toBe(1000);
    expect(input.data.flows[0]!.version).toBe(1);
    expect(input.data.changes[0]!.amount).toBe(0);
  });
  it("shows a committed reset using the existing payments rather than erasing or applying them twice", () => {
    const input = view();
    input.data.openTransactions = [payment()];
    const actual = presentBudgetOccurrences(
      freeze({ ...input, committed: [receipt({ removed: 2 })] }),
      window,
    );
    expect(actual.openOccurrences[0]).toMatchObject({
      name: "Synthetic current",
      plannedAmount: -100,
      transactionTotal: 25,
      projectedAmount: -75,
    });
    expect(actual.openOccurrences[0]!.transactions[0]!.id).toBe(id(80));
    expect(actual.accounts[0]!.balance).toBe(1000);
    expect(input.data.changes).toEqual([baseline]);
  });
  it("uses an actual newly observed account and fresh customization identity after a committed reset", () => {
    const input = view();
    const saved = receipt({ revision: 9, request: 91, version: 3 });
    for (const row of saved.entities)
      if (row.kind === "occurrence-change") {
        row.entity.id = id(71);
        row.entity.version = 1;
        row.entity.accountId = id(5);
      }
    saved.entities.push({
      kind: "account",
      entity: {
        ...input.data.accounts[0]!,
        id: id(5),
        name: "New account",
        balance: 750,
        version: 1,
      },
    });
    const actual = presentBudgetOccurrences(
      freeze({ ...input, committed: [saved, receipt({ removed: 2 })] }),
      window,
    );
    expect(actual.openOccurrences[0]).toMatchObject({
      accountId: id(5),
      plannedAmount: -200,
    });
    expect(actual.accounts.map((row) => [row.id, row.balance])).toEqual([
      [id(3), 1000],
      [id(5), 750],
    ]);
    expect(input.data.accounts).toHaveLength(1);
    expect(input.data.changes[0]!.id).toBe(id(70));
  });
  it("orders out-of-order replies and refuses older versions or tombstone resurrection", () => {
    const input = view();
    const saved = receipt({ revision: 8, amount: 200 });
    const removed = receipt({
      revision: 9,
      request: 91,
      version: 3,
      removed: 3,
    });
    const old = receipt({ revision: 10, request: 92, version: 2, amount: 500 });
    const repeatedDelete = receipt({
      revision: 11,
      request: 93,
      version: 2,
      removed: 2,
    });
    const actual = presentBudgetOccurrences(
      freeze({ ...input, committed: [repeatedDelete, old, removed, saved] }),
      window,
    );
    expect(actual.openOccurrences[0]).toMatchObject({
      name: "Synthetic current",
      plannedAmount: -100,
    });
    expect(actual.flows[0]!.version).toBe(3);
    expect(actual.latestRevision).toBe(11);
    const staleDelete = presentBudgetOccurrences(
      { ...view(), committed: [receipt({ removed: 1 })] },
      window,
    );
    expect(staleDelete.openOccurrences[0]!.name).toBe("Customized");
  });
  it("does not display receipts already covered by a later read or stale pending parents", () => {
    const input = view();
    const actual = presentBudgetOccurrences(
      freeze({
        ...input,
        data: { ...input.data, scopeRevision: 9 },
        committed: [receipt()],
        pending: [],
      }),
      window,
    );
    expect(actual).toMatchObject({ readRevision: 9, latestRevision: 9 });
    expect(actual.openOccurrences[0]!.plannedAmount).toBe(0);
    const saved = receipt();
    const conflicted = presentBudgetOccurrences(
      {
        ...view(),
        committed: [saved],
        pending: [
          {
            command: command({ amount: { operation: "set", value: 999 } }),
            status: "uncertain",
          },
        ],
      },
      window,
    );
    expect(conflicted.openOccurrences[0]!.plannedAmount).toBe(-200);
  });
  it("keeps transfers calculation-only until the receipt supplies authoritative account balances", () => {
    const input = view();
    input.data.accounts.push({
      ...input.data.accounts[0]!,
      id: id(5),
      balance: 500,
    });
    input.data.categories[0]!.type = "transfer";
    input.data.flows[0]!.transferToAccountId = id(5);
    const actual = presentBudgetOccurrences(
      freeze({
        ...input,
        pending: [
          {
            command: command({
              accountId: { operation: "set", value: id(5) },
              transferToAccountId: { operation: "set", value: id(3) },
              amount: { operation: "set", value: 200 },
            }),
            status: "saving",
          },
        ],
      }),
      window,
    );
    expect(actual.openOccurrences[0]).toMatchObject({
      direction: "transfer",
      accountId: id(5),
      transferToAccountId: id(3),
      plannedAmount: -200,
    });
    expect(actual.accounts.map((row) => row.balance)).toEqual([1000, 500]);
    expect(() =>
      presentBudgetOccurrences(
        {
          ...input,
          pending: [
            {
              command: command({
                transferToAccountId: { operation: "set", value: id(3) },
              }),
              status: "saving",
            },
          ],
        },
        window,
      ),
    ).toThrow("missing_reference");
  });
  it("preserves frozen history and excludes closed occurrences even with a pending draft", () => {
    const input = view();
    input.data.history = [history()];
    input.data.flows[0]!.schedules[0]!.resolvedPositions = [1];
    const actual = presentBudgetOccurrences(
      freeze({ ...input, pending: [{ command: reset(), status: "saving" }] }),
      window,
    );
    expect(actual.openOccurrences).toHaveLength(1);
    expect(actual.openOccurrences[0]).toMatchObject({
      position: 2,
      dueDate: "2026-01-15",
      name: "Synthetic current",
      plannedAmount: -100,
      transactions: [],
    });
    expect(actual.history).toEqual([history()]);
    expect(actual.history[0]!.transactionIds).toEqual([id(70)]);
  });
  it("fails malformed/foreign presentation data and foreign receipts instead of fabricating a display", () => {
    expect(() =>
      presentBudgetOccurrences(
        { ...view(), data: { ...view().data, scopeRevision: -1 } },
        window,
      ),
    ).toThrow();
    const foreign = receipt({ removed: 2 });
    for (const row of foreign.entities) {
      row.entity.budgetId = id(99);
      if (row.kind === "flow")
        for (const schedule of row.entity.schedules) schedule.budgetId = id(99);
    }
    expect(() =>
      presentBudgetOccurrences({ ...view(), committed: [foreign] }, window),
    ).toThrow("invalid_input");
    expect(() =>
      presentBudgetOccurrences(view(), { ...window, from: "2026-02-01" }),
    ).toThrow();
  });
});

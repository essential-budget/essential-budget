import { describe, expect, it } from "vitest";
import {
  budgetOccurrencesRequestSchema,
  budgetOccurrencesSchema,
  matchesBudgetOccurrences,
  projectBudgetOccurrences,
} from "../src/budget-occurrences.js";
import { id, freeze } from "./fixtures.js";
import {
  metadata,
  window,
  snapshot,
  payment,
  history,
} from "./budget-occurrences-fixture.js";

describe("coherent budget occurrence inputs", () => {
  it("accepts an explicit empty snapshot for each reader role", () => {
    for (const permission of ["view", "edit", "owner"] as const) {
      const value = {
        ...snapshot(),
        permission,
        accounts: [],
        categories: [],
        flows: [],
      };
      expect(budgetOccurrencesSchema.parse(freeze(value))).toEqual(value);
      expect(projectBudgetOccurrences(value, window)).toEqual({
        openOccurrences: [],
        history: [],
      });
    }
  });

  it("projects applied and deferred payments without requiring a customization", () => {
    const value = snapshot();
    value.openTransactions = [
      payment(),
      payment(81, { amount: 100, balanceState: "deferred" }),
    ];
    const result = projectBudgetOccurrences(freeze(value), window);
    expect(result.openOccurrences).toMatchObject([
      {
        position: 1,
        plannedAmount: -100,
        transactionTotal: 125,
        effectiveAmount: -125,
        remainingAmount: 0,
        projectedAmount: -100,
      },
      {
        position: 2,
        plannedAmount: -100,
        transactionTotal: 0,
        projectedAmount: -100,
      },
    ]);
    expect(value.changes).toEqual([]);
    expect(
      result.openOccurrences[0]?.transactions.map((row) => row.id),
    ).toEqual([id(80), id(81)]);
  });

  it("combines an explicit override with live payments and ignores inert contributions", () => {
    const value = snapshot();
    value.changes = [
      {
        ...metadata,
        id: id(60),
        flowId: id(1),
        scheduleId: id(2),
        position: 1,
        name: "Synthetic override",
        description: null,
        amount: 0,
        status: "pending",
        payOnDate: "2026-01-02",
      },
    ];
    value.openTransactions = [
      payment(),
      payment(81, { amount: 9000, balanceState: "inert" }),
      payment(82, { position: 2, balanceState: "inert" }),
    ];
    const result = projectBudgetOccurrences(freeze(value), window);
    expect(result.openOccurrences).toMatchObject([
      {
        position: 1,
        name: "Synthetic override",
        status: "pending",
        payOnDate: "2026-01-02",
        plannedAmount: 0,
        transactionTotal: 25,
        effectiveAmount: -25,
        projectedAmount: 0,
      },
      { position: 2, transactionTotal: 0, projectedAmount: -100 },
    ]);
    expect(result.openOccurrences[0]?.transactions).toEqual([
      { id: id(80), amount: 25, balanceState: "applied" },
    ]);
  });

  it("preserves both closed states and frozen history while excluding their changes", () => {
    const value = snapshot();
    value.flows[0]!.schedules[0]!.resolvedPositions = [1];
    value.flows[0]!.schedules[0]!.deletedPositions = [2];
    value.history = [
      history(),
      {
        ...history(),
        id: id(91),
        position: 2,
        status: "deleted",
        transactionIds: [],
      },
    ];
    value.changes = [
      {
        ...metadata,
        id: id(60),
        flowId: id(1),
        scheduleId: id(2),
        position: 1,
        name: "Synthetic edited",
      },
    ];
    expect(budgetOccurrencesSchema.parse(value)).toEqual(value);
    const result = projectBudgetOccurrences(freeze(value), window);
    expect(result.openOccurrences).toEqual([]);
    expect(result.history).toEqual(value.history);
  });

  it("retains fully detached history with no current definitions", () => {
    const value = {
      ...snapshot(),
      accounts: [],
      categories: [],
      flows: [],
      history: [
        { ...history(), flowId: null, accountId: null, categoryId: null },
      ],
    };
    expect(projectBudgetOccurrences(freeze(value), window)).toEqual({
      openOccurrences: [],
      history: value.history,
    });
  });

  it("correlates only a strict request and complete snapshot for the same budget", () => {
    const value = snapshot(),
      request = { budgetId: id(20) };
    expect(budgetOccurrencesRequestSchema.parse(request)).toEqual(request);
    expect(matchesBudgetOccurrences(request, value)).toBe(true);
    for (const invalid of [
      null,
      {},
      { ...request, userId: id(1) },
      { budgetId: "bad" },
    ])
      expect(matchesBudgetOccurrences(invalid, value)).toBe(false);
    expect(matchesBudgetOccurrences(request, null)).toBe(false);
    expect(matchesBudgetOccurrences({ budgetId: id(21) }, value)).toBe(false);
    for (const invalid of [
      { ...value, scopeRevision: -1 },
      { ...value, permission: "administrator" },
      { ...value, extra: true },
    ])
      expect(budgetOccurrencesSchema.safeParse(invalid).success).toBe(false);
  });

  it("rejects foreign and duplicate rows in every collection", () => {
    const value = snapshot();
    value.changes = [
      {
        ...metadata,
        id: id(60),
        flowId: id(1),
        scheduleId: id(2),
        position: 2,
      },
    ];
    value.openTransactions = [payment(80, { position: 2 })];
    value.history = [history()];
    for (const field of [
      "accounts",
      "categories",
      "flows",
      "changes",
      "openTransactions",
      "history",
    ] as const) {
      const row = value[field][0]!;
      for (const rows of [
        [row, row],
        [{ ...row, budgetId: id(21) }],
        [{ ...row, unknown: true }],
      ])
        expect(
          budgetOccurrencesSchema.safeParse({ ...value, [field]: rows })
            .success,
        ).toBe(false);
    }
  });

  it("rejects repeated schedule identities, foreign parents and duplicate occurrence customizations", () => {
    const value = snapshot();
    const flow = value.flows[0]!;
    expect(
      budgetOccurrencesSchema.safeParse({
        ...value,
        flows: [
          flow,
          {
            ...flow,
            id: id(11),
            schedules: flow.schedules.map((row) => ({
              ...row,
              flowId: id(11),
            })),
          },
        ],
      }).success,
    ).toBe(false);
    for (const patch of [{ flowId: id(11) }, { scheduleId: id(12) }]) {
      expect(
        budgetOccurrencesSchema.safeParse({
          ...value,
          openTransactions: [payment(80, patch)],
        }).success,
      ).toBe(false);
      expect(
        budgetOccurrencesSchema.safeParse({
          ...value,
          changes: [
            {
              ...metadata,
              id: id(60),
              flowId: id(1),
              scheduleId: id(2),
              position: 1,
              ...patch,
            },
          ],
        }).success,
      ).toBe(false);
    }
    const change = {
      ...metadata,
      id: id(60),
      flowId: id(1),
      scheduleId: id(2),
      position: 1,
    };
    expect(
      budgetOccurrencesSchema.safeParse({
        ...value,
        changes: [change, { ...change, id: id(61) }],
      }).success,
    ).toBe(false);
  });

  it("rejects duplicate history keys and payment ownership", () => {
    const value = snapshot(),
      recorded = history();
    for (const second of [
      { ...recorded, id: id(91), transactionIds: [] },
      { ...recorded, id: id(91), position: 2 },
    ])
      expect(
        budgetOccurrencesSchema.safeParse({
          ...value,
          history: [recorded, second],
        }).success,
      ).toBe(false);
  });

  it("requires complete matching history for closed guards and the original parent", () => {
    for (const state of ["resolvedPositions", "deletedPositions"] as const) {
      const value = snapshot();
      value.flows[0]!.schedules[0]![state] = [1];
      expect(budgetOccurrencesSchema.safeParse(value).success).toBe(false);
      value.history = [
        {
          ...history(),
          status: state === "resolvedPositions" ? "deleted" : "resolved",
        },
      ];
      expect(budgetOccurrencesSchema.safeParse(value).success).toBe(false);
    }
    const value = {
      ...snapshot(),
      history: [
        {
          ...history(),
          flowId: null,
          scheduleSnapshot: { ...history().scheduleSnapshot, flowId: id(11) },
        },
      ],
    };
    expect(budgetOccurrencesSchema.safeParse(value).success).toBe(false);
  });

  it("rejects historical or closed payments from the open collection", () => {
    const value = { ...snapshot(), history: [history()] };
    for (const row of [
      payment(),
      payment(70, { position: 2 }),
      { ...payment(), historyId: id(90) },
      { ...payment(), flowId: null },
    ])
      expect(
        budgetOccurrencesSchema.safeParse({ ...value, openTransactions: [row] })
          .success,
      ).toBe(false);
  });

  it("keeps safe sums and invalid windows at the shared calculator boundary", () => {
    const value = snapshot();
    value.openTransactions = [
      payment(80, { amount: Number.MAX_SAFE_INTEGER }),
      payment(81, { amount: 1 }),
    ];
    expect(() => projectBudgetOccurrences(value, window)).toThrow(
      "amount_overflow",
    );
    expect(() =>
      projectBudgetOccurrences(snapshot(), { ...window, from: "2027-01-01" }),
    ).toThrow();
  });
});

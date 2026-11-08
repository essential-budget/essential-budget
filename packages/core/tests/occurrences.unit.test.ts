import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  calculateOccurrenceAmounts,
  getEffectiveAmount,
  projectedRunningAmount,
  calculateFlowEvents,
  calculateFlowRunningTotals,
  addFlowPlannerHeaders,
  amountInputSchema,
  transactionSchema,
  occurrenceSchema,
  occurrenceChangeSchema,
  type AmountInput,
  type Occurrence,
} from "../src/index.js";
import {
  calculation,
  schedule,
  monthly,
  weekly,
  flow,
  account,
  category,
  change,
  id,
  freeze,
} from "./fixtures.js";

function amounts(patch: Partial<AmountInput> = {}): AmountInput {
  return {
    amount: 10000,
    direction: "expense",
    status: "scheduled",
    transactions: [],
    actualAmount: null,
    ...patch,
  };
}
function event(patch: Partial<Occurrence> = {}): Occurrence {
  return { ...calculateFlowEvents(calculation())[0]!, ...patch };
}
describe("distinct occurrence amount meanings", () => {
  it.each([
    [0, 0, -10000, -10000, -10000],
    [4000, 0, -10000, -6000, -6000],
    [12000, 0, -12000, 0, 0],
    [4000, 7000, -11000, 0, -7000],
    [0, 4000, -10000, -6000, -10000],
  ])(
    "projects applied %i and deferred %i",
    (applied, deferred, effective, remaining, projected) => {
      const input = amounts({
        transactions: [
          { id: id(20), amount: -applied, balanceState: "applied" },
          { id: id(21), amount: deferred, balanceState: "deferred" },
        ],
      });
      expect(calculateOccurrenceAmounts(freeze(input))).toEqual({
        plannedAmount: -10000,
        transactionTotal: applied + deferred,
        effectiveAmount: effective,
        remainingAmount: remaining,
        balanceAmount: remaining,
        projectedAmount: projected,
      });
      expect(getEffectiveAmount(input)).toBe(effective);
      expect(projectedRunningAmount(input)).toBe(projected);
    },
  );
  it("preserves income, zero-budget expenses, pending, actuals and deletions", () => {
    expect(
      calculateOccurrenceAmounts(
        amounts({ direction: "income", status: "pending" }),
      ).plannedAmount,
    ).toBe(10000);
    expect(
      calculateOccurrenceAmounts(
        amounts({
          amount: 0,
          transactions: [{ id: id(20), amount: 500, balanceState: "applied" }],
        }),
      ),
    ).toMatchObject({
      plannedAmount: 0,
      effectiveAmount: -500,
      remainingAmount: 0,
    });
    expect(
      calculateOccurrenceAmounts(
        amounts({ status: "resolved", actualAmount: -8000 }),
      ),
    ).toMatchObject({
      effectiveAmount: -8000,
      balanceAmount: -8000,
      remainingAmount: 0,
      projectedAmount: 0,
    });
    expect(
      calculateOccurrenceAmounts(
        amounts({ status: "resolved", actualAmount: 0 }),
      ),
    ).toMatchObject({ effectiveAmount: 0, projectedAmount: 0 });
    expect(
      calculateOccurrenceAmounts(amounts({ status: "deleted" })),
    ).toMatchObject({
      effectiveAmount: 0,
      balanceAmount: 0,
      remainingAmount: 0,
      projectedAmount: 0,
    });
    expect(
      amountInputSchema.safeParse(amounts({ status: "resolved" })).success,
    ).toBe(false);
    expect(
      transactionSchema.safeParse({
        id: id(1),
        amount: 0.25,
        balanceState: "applied",
      }).success,
    ).toBe(false);
    expect(() =>
      calculateOccurrenceAmounts(
        amounts({
          transactions: [
            {
              id: id(20),
              amount: Number.MAX_SAFE_INTEGER,
              balanceState: "deferred",
            },
            { id: id(21), amount: 1, balanceState: "applied" },
          ],
        }),
      ),
    ).toThrow("amount_overflow");
  });
  it("satisfies bounded monetary invariants for seeded transactions", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1000000 }),
        fc.array(fc.integer({ min: -10000, max: 10000 }), { maxLength: 20 }),
        (amount, transactions) => {
          const result = calculateOccurrenceAmounts(
            amounts({
              amount,
              direction: "income",
              transactions: transactions.map((value, index) => ({
                id: id(index + 100),
                amount: value,
                balanceState: "applied",
              })),
            }),
          );
          expect(result.effectiveAmount - result.transactionTotal).toBe(
            result.remainingAmount,
          );
          expect(result.effectiveAmount).toBeGreaterThanOrEqual(amount);
          expect(result.remainingAmount).toBeGreaterThanOrEqual(0);
          expect(result.projectedAmount).toBe(result.remainingAmount);
        },
      ),
      { seed: 20261017, numRuns: 200 },
    );
  });
});

describe("flow projection", () => {
  it("generates immutable monthly, weekly and one-time flows with stable window positions", () => {
    const input = freeze(
      calculation({
        flows: [
          flow({
            spansPeriod: true,
            schedules: [
              schedule({
                timing: monthly({ startingPosition: 5 }),
                resolvedPositions: [5],
                deletedPositions: [6],
              }),
              schedule({
                id: id(10),
                timing: weekly({
                  startDate: "2026-01-05",
                  endDate: "2026-01-09",
                }),
              }),
              schedule({
                id: id(11),
                timing: {
                  kind: "one-time",
                  oneTimeDate: "2026-01-02",
                  endDate: null,
                  startingPosition: 1,
                },
              }),
            ],
          }),
        ],
        changes: [
          change({ position: 5, actualAmount: -8000, status: "pending" }),
        ],
      }),
    );
    const result = calculateFlowEvents(input);
    expect(
      result.map((value) => [
        value.scheduleId,
        value.position,
        value.dueDate,
        value.status,
      ]),
    ).toEqual([
      [id(2), 5, "2026-01-01", "resolved"],
      [id(11), 1, "2026-01-02", "scheduled"],
      [id(10), 1, "2026-01-05", "scheduled"],
      [id(10), 2, "2026-01-09", "scheduled"],
      [id(2), 7, "2026-02-01", "scheduled"],
    ]);
    expect(result[0]).toMatchObject({
      effectiveAmount: -8000,
      balanceAmount: -8000,
      projectedAmount: 0,
      remainingAmount: 0,
    });
    expect(
      calculateFlowEvents({ ...input, from: "2026-01-10" }).map(
        (value) => value.position,
      ),
    ).toEqual([7]);
    expect(calculateFlowEvents(calculation({ flows: [] }))).toEqual([]);
    expect(
      result.every((value) => occurrenceSchema.safeParse(value).success),
    ).toBe(true);
  });
  it("applies explicit empty/null/zero overrides and valid changed references", () => {
    const result = calculateFlowEvents(
      calculation({
        until: "2026-01-01",
        accounts: [account(), account({ id: id(9) })],
        categories: [category(), category({ id: id(8), type: "income" })],
        changes: [
          change({
            name: "Refund",
            description: "",
            amount: 0,
            sortOrder: "0",
            accountId: id(9),
            categoryId: id(8),
            payOnDate: "2026-01-03",
            paidDate: "2026-01-02",
            status: "pending",
          }),
        ],
      }),
    );
    expect(result[0]).toMatchObject({
      name: "Refund",
      description: "",
      plannedAmount: 0,
      sortOrder: "0",
      accountId: id(9),
      categoryId: id(8),
      direction: "income",
      dueDate: "2026-01-01",
      payOnDate: "2026-01-03",
      paidDate: "2026-01-02",
      status: "pending",
    });
    expect(
      calculateFlowEvents(
        calculation({
          changes: [
            change({
              description: null,
              paidDate: null,
              transferToAccountId: null,
              status: "deleted",
            }),
          ],
        }),
      )[0],
    ).toMatchObject({
      description: null,
      paidDate: null,
      projectedAmount: 0,
      status: "deleted",
    });
    expect(
      occurrenceChangeSchema.safeParse({ ...change(), forgedBalance: 10 })
        .success,
    ).toBe(false);
  });
  it("refuses foreign, missing, duplicated and incoherent references", () => {
    const cases = [
      calculation({ accounts: [] }),
      calculation({ categories: [] }),
      calculation({ changes: [change({ flowId: id(90) })] }),
      calculation({ changes: [change({ scheduleId: id(90) })] }),
      calculation({ changes: [change({ accountId: id(90) })] }),
      calculation({ changes: [change({ categoryId: id(90) })] }),
      calculation({
        flows: [flow({ transferToAccountId: id(3) })],
        categories: [category({ type: "transfer" })],
      }),
      calculation({ categories: [category({ type: "transfer" })] }),
      calculation({ flows: [flow({ transferToAccountId: id(99) })] }),
    ];
    for (const input of cases)
      expect(() => calculateFlowEvents(input)).toThrow();
    for (const input of [
      calculation({ flows: [flow(), flow()] }),
      calculation({ accounts: [account(), account()] }),
      calculation({ categories: [category(), category()] }),
      calculation({ flows: [flow({ schedules: [schedule(), schedule()] })] }),
      calculation({ changes: [change(), change()] }),
      calculation({
        changes: [
          change({
            transactions: [
              { id: id(20), amount: 1, balanceState: "applied" },
              { id: id(20), amount: 1, balanceState: "applied" },
            ],
          }),
        ],
      }),
    ])
      expect(() => calculateFlowEvents(input)).toThrow("duplicate_identity");
    expect(() =>
      calculateFlowEvents(calculation({ from: "2027-01-01" })),
    ).toThrow();
    expect(() =>
      calculateFlowEvents(
        calculation({
          flows: [
            flow({
              schedules: [
                schedule({
                  timing: monthly({
                    startingPosition: Number.MAX_SAFE_INTEGER,
                  }),
                }),
              ],
            }),
          ],
        }),
      ),
    ).toThrow("amount_overflow");
    expect(() =>
      calculateFlowEvents(
        calculation({
          flows: [flow({ schedules: [schedule({ resolvedPositions: [1] })] })],
        }),
      ),
    ).toThrow();
  });
  it("sorts date, direction, exact ranks, labels and stable identities deterministically", () => {
    const makeFlow = (
      n: number,
      patch: Partial<ReturnType<typeof flow>> = {},
    ) =>
      flow({
        id: id(n),
        schedules: [schedule({ id: id(n + 1000) })],
        ...patch,
      });
    const flows = [
      makeFlow(15, { name: "Zeta" }),
      makeFlow(14, { name: "Alpha" }),
      makeFlow(13, { name: "Alpha" }),
      makeFlow(12, { categoryId: id(7) }),
      makeFlow(11, { sortOrder: "0.5" }),
      makeFlow(10, { categoryId: id(6), transferToAccountId: id(9) }),
      makeFlow(8, { categoryId: id(5) }),
    ];
    const input = calculation({
      flows,
      until: "2026-01-01",
      accounts: [account(), account({ id: id(9) })],
      categories: [
        category(),
        category({ id: id(5), type: "income" }),
        category({ id: id(6), type: "transfer" }),
        category({ id: id(7), sortOrder: "0.5" }),
      ],
    });
    expect(calculateFlowEvents(input).map((value) => value.flowId)).toEqual(
      [8, 10, 11, 12, 13, 14, 15].map(id),
    );
    expect(
      calculateFlowEvents({ ...input, flows: flows.toReversed() }),
    ).toEqual(calculateFlowEvents(input));
    const sameDate = calculateFlowEvents(
      calculation({
        until: "2026-01-31",
        flows: [
          flow({
            schedules: [
              schedule({ timing: monthly({ monthDays: [31, 32] }) }),
              schedule({ id: id(7), timing: monthly({ monthDays: [31] }) }),
            ],
          }),
        ],
      }),
    );
    expect(sameDate.map((value) => [value.scheduleId, value.position])).toEqual(
      [
        [id(2), 1],
        [id(2), 2],
        [id(7), 1],
      ],
    );
  });
});

describe("running balances and planner totals", () => {
  it("applies income, expense, transfers and deferred rows without double counting or mutation", () => {
    const events = freeze([
      event({
        direction: "income",
        projectedAmount: 20000,
        effectiveAmount: 20000,
      }),
      event({ projectedAmount: -6000 }),
      event({
        direction: "transfer",
        transferToAccountId: id(9),
        projectedAmount: -5000,
      }),
      event({ status: "resolved", projectedAmount: 0, effectiveAmount: -8000 }),
    ]);
    const accounts = freeze([account(), account({ id: id(9), balance: 1000 })]);
    const result = calculateFlowRunningTotals(events, accounts);
    expect(
      result.map((value) => value.balances.map((entry) => entry.balance)),
    ).toEqual([
      [70000, 1000],
      [64000, 1000],
      [59000, 6000],
      [59000, 6000],
    ]);
    expect(accounts[0]!.balance).toBe(50000);
    expect(calculateFlowRunningTotals([], [])).toEqual([]);
  });
  it("rejects missing accounts, same-account transfers and balance overflow", () => {
    expect(() => calculateFlowRunningTotals([event()], [])).toThrow(
      "missing_reference",
    );
    expect(() =>
      calculateFlowRunningTotals([], [account(), account()]),
    ).toThrow("duplicate_identity");
    expect(() =>
      calculateFlowRunningTotals(
        [event({ direction: "transfer", transferToAccountId: id(99) })],
        [account()],
      ),
    ).toThrow("missing_reference");
    expect(() =>
      calculateFlowRunningTotals(
        [event({ direction: "transfer", transferToAccountId: id(3) })],
        [account()],
      ),
    ).toThrow("missing_reference");
    expect(() =>
      calculateFlowRunningTotals(
        [event({ projectedAmount: 1 })],
        [account({ balance: Number.MAX_SAFE_INTEGER })],
      ),
    ).toThrow("amount_overflow");
  });
  it("groups by real period boundaries, excludes transfers and retains pre-payday events", () => {
    const events = freeze([
      event({ payOnDate: "2026-01-01", effectiveAmount: -1000 }),
      event({
        payOnDate: "2026-01-02",
        direction: "income",
        effectiveAmount: 10000,
      }),
      event({ payOnDate: "2026-01-02", effectiveAmount: -2000 }),
      event({
        payOnDate: "2026-01-03",
        direction: "transfer",
        effectiveAmount: -3000,
      }),
      event({
        payOnDate: "2026-02-01",
        direction: "income",
        effectiveAmount: 5000,
      }),
    ]);
    const monthlyHeaders = addFlowPlannerHeaders(events, "month").filter(
      (value) => value.kind === "header",
    );
    expect(monthlyHeaders).toEqual([
      {
        kind: "header",
        start: "2026-01-01",
        grouping: "month",
        income: 10000,
        expense: -3000,
        difference: 7000,
      },
      {
        kind: "header",
        start: "2026-02-01",
        grouping: "month",
        income: 5000,
        expense: 0,
        difference: 5000,
      },
    ]);
    const pay = addFlowPlannerHeaders(events, "pay-period");
    expect(pay[0]!.kind).toBe("occurrence");
    expect(
      pay
        .filter((value) => value.kind === "header")
        .map((value) => value.difference),
    ).toEqual([8000, 5000]);
    expect(addFlowPlannerHeaders(events, "none")).toHaveLength(events.length);
    expect(addFlowPlannerHeaders([], "month")).toEqual([]);
    for (const grouping of ["week", "quarter", "year"] as const)
      expect(addFlowPlannerHeaders(events, grouping)[0]!.kind).toBe("header");
    expect(() =>
      addFlowPlannerHeaders(
        [
          event({
            direction: "income",
            effectiveAmount: Number.MAX_SAFE_INTEGER,
          }),
          event({ direction: "income", effectiveAmount: 1 }),
        ],
        "month",
      ),
    ).toThrow("amount_overflow");
  });
});

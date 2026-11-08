import { describe, expect, it } from "vitest";
import {
  occurrenceProjectionInputSchema,
  projectFlowOccurrences,
  type OccurrenceProjectionInput,
} from "../src/occurrence-projection.js";
import { type HistoryEntity } from "../src/history.js";
import { calculateFlowEvents } from "../src/occurrences.js";
import { calculateFlowRunningTotals } from "../src/planner.js";
import {
  account,
  calculation,
  category,
  change,
  flow,
  freeze,
  id,
  monthly,
  schedule,
} from "./fixtures.js";

function history(patch: Partial<HistoryEntity> = {}): HistoryEntity {
  return {
    id: id(90),
    budgetId: id(20),
    flowId: id(1),
    scheduleId: id(2),
    position: 1,
    status: "resolved",
    dueDate: "2026-01-01",
    payOnDate: "2025-12-31",
    paidDate: "2026-01-02",
    name: "Synthetic original bill",
    description: "Synthetic original description",
    amount: -8000,
    budgetedAmount: 10000,
    accountId: id(3),
    categoryId: id(4),
    transferToAccountId: null,
    accountSnapshot: {
      id: id(3),
      name: "Synthetic original account",
      type: "checking",
      iconName: null,
    },
    categorySnapshot: {
      id: id(4),
      name: "Synthetic original category",
      type: "expense",
      iconName: "basket",
      parent: null,
      paletteIndex: 1,
    },
    transferSnapshot: null,
    scheduleSnapshot: {
      id: id(2),
      flowId: id(1),
      amount: 10000,
      timing: monthly(),
    },
    changeId: null,
    trackActuals: false,
    transactionIds: [],
    createdAt: "2026-01-02T12:00:00.000Z",
    updatedAt: "2026-01-02T12:00:00.000Z",
    version: 1,
    ...patch,
  };
}
const input = (
  patch: Partial<OccurrenceProjectionInput> = {},
): OccurrenceProjectionInput => ({
  budgetId: id(20),
  current: calculation(),
  history: [],
  ...patch,
});

describe("current occurrences with frozen history", () => {
  it("delegates unmodified open financial math, overrides and ordering", () => {
    const current = calculation({
      changes: [
        change({
          name: "Synthetic pending",
          status: "pending",
          payOnDate: "2026-03-01",
          transactions: [
            { id: id(80), amount: 4000, balanceState: "applied" },
            { id: id(81), amount: 7000, balanceState: "deferred" },
          ],
        }),
      ],
    });
    const result = projectFlowOccurrences(freeze(input({ current })));
    expect(result).toEqual({
      openOccurrences: calculateFlowEvents(current),
      history: [],
    });
    expect(result.openOccurrences.at(-1)).toMatchObject({
      status: "pending",
      transactionTotal: 11000,
      effectiveAmount: -11000,
      remainingAmount: 0,
      projectedAmount: -7000,
    });
  });

  it("keeps original context across a reset and amount edit without requiring a surviving change", () => {
    const recorded = history();
    const current = calculation({
      flows: [
        flow({
          name: "Synthetic edited name",
          description: null,
          schedules: [
            schedule({
              amount: 500,
              timing: monthly({ startDate: "2026-01-05", monthDays: [5] }),
              resolvedPositions: [1],
            }),
          ],
        }),
      ],
    });
    const result = projectFlowOccurrences(
      freeze(input({ current, history: [recorded] })),
    );
    expect(result.history).toEqual([recorded]);
    expect(
      result.openOccurrences.map((entry) => [
        entry.position,
        entry.dueDate,
        entry.name,
        entry.plannedAmount,
      ]),
    ).toEqual([]);
    expect(
      projectFlowOccurrences(
        input({
          current: { ...current, until: "2026-02-05" },
          history: [recorded],
        }),
      ).openOccurrences,
    ).toMatchObject([
      {
        position: 2,
        dueDate: "2026-02-05",
        name: "Synthetic edited name",
        plannedAmount: -500,
      },
    ]);
  });

  it("suppresses markers, historical keys and closed overrides without fabricating missing history", () => {
    const result = projectFlowOccurrences(
      freeze(
        input({
          current: calculation({
            until: "2026-03-15",
            flows: [
              flow({
                schedules: [
                  schedule({ resolvedPositions: [1], deletedPositions: [2] }),
                ],
              }),
            ],
            changes: [
              change({ position: 3, status: "resolved" }),
              change({ position: 4, status: "deleted" }),
              change({ position: 5, status: "pending" }),
            ],
          }),
          history: [history({ position: 5, status: "deleted" })],
        }),
      ),
    );
    expect(result.openOccurrences.map((entry) => entry.position)).toEqual([6]);
    expect(result.history).toHaveLength(1);
  });

  it("keeps detached payment history without live accounts, categories or definitions", () => {
    const recorded = history({
      status: "deleted",
      flowId: null,
      accountId: null,
      categoryId: null,
      amount: -25,
      budgetedAmount: null,
      transactionIds: [id(80), id(81)],
    });
    const result = projectFlowOccurrences(
      freeze(
        input({
          current: calculation({ flows: [], accounts: [], categories: [] }),
          history: [recorded],
        }),
      ),
    );
    expect(result).toEqual({ openOccurrences: [], history: [recorded] });
    expect(calculateFlowRunningTotals(result.openOccurrences, [])).toEqual([]);
  });

  it("excludes a closed key before consulting current account or category references", () => {
    const recorded = history({ accountId: null, categoryId: null });
    const current = calculation({
      accounts: [],
      categories: [],
      until: "2026-01-01",
    });
    expect(
      projectFlowOccurrences(input({ current, history: [recorded] })),
    ).toEqual({ openOccurrences: [], history: [recorded] });
    expect(() =>
      projectFlowOccurrences(
        input({
          current: { ...current, until: "2026-01-15" },
          history: [recorded],
        }),
      ),
    ).toThrow("missing_reference");
  });

  it("preserves history through starting-position changes and end-date truncation", () => {
    const recorded = history({ position: 20 });
    const current = calculation({
      flows: [
        flow({
          schedules: [
            schedule({
              timing: monthly({ startingPosition: 20, endDate: "2026-01-15" }),
            }),
          ],
        }),
      ],
    });
    expect(
      projectFlowOccurrences(
        input({ current, history: [recorded] }),
      ).openOccurrences.map((entry) => entry.position),
    ).toEqual([21]);
    expect(
      projectFlowOccurrences(
        input({
          current: { ...current, from: "2026-02-01" },
          history: [recorded],
        }),
      ),
    ).toEqual({ openOccurrences: [], history: [recorded] });
  });

  it("applies current due-date bounds inclusively without filtering or redating history", () => {
    const past = history();
    const future = history({
      id: id(91),
      position: 3,
      payOnDate: "2027-01-01",
      dueDate: "2026-02-01",
    });
    const current = calculation({
      from: "2026-01-15",
      until: "2026-01-15",
      changes: [change({ position: 2, payOnDate: "2025-12-01" })],
    });
    const result = projectFlowOccurrences(
      input({ current, history: [future, past] }),
    );
    expect(result.history).toEqual([past, future]);
    expect(result.openOccurrences).toMatchObject([
      { position: 2, dueDate: "2026-01-15", payOnDate: "2025-12-01" },
    ]);
  });

  it("does not suppress another schedule or flow at the same position", () => {
    const current = calculation({
      flows: [
        flow({ schedules: [schedule(), schedule({ id: id(10) })] }),
        flow({ id: id(11), schedules: [schedule({ id: id(12) })] }),
      ],
    });
    const events = projectFlowOccurrences(
      input({ current, history: [history()] }),
    ).openOccurrences;
    expect(
      events
        .filter((entry) => entry.position === 1)
        .map((entry) => entry.scheduleId),
    ).toEqual([id(10), id(12)]);
    expect(events.filter((entry) => entry.position === 2)).toHaveLength(3);
  });

  it("sorts historical ties by original flow, schedule and position, independently of live ranks", () => {
    const first = history();
    const second = history({ id: id(91), position: 2 });
    const third = history({
      id: id(92),
      scheduleId: id(10),
      scheduleSnapshot: { ...first.scheduleSnapshot, id: id(10) },
    });
    const fourth = history({
      id: id(93),
      flowId: null,
      scheduleId: id(12),
      scheduleSnapshot: {
        ...first.scheduleSnapshot,
        id: id(12),
        flowId: id(11),
      },
    });
    expect(
      projectFlowOccurrences(input({ history: [fourth, third, second, first] }))
        .history,
    ).toEqual([first, second, third, fourth]);
  });

  it("preserves transfer snapshots and safe extreme amounts without applying them again", () => {
    const original = history();
    const recorded = history({
      flowId: null,
      accountId: null,
      categoryId: null,
      categorySnapshot: { ...original.categorySnapshot, type: "transfer" },
      transferSnapshot: {
        id: id(5),
        name: "Synthetic former destination",
        type: "savings",
        iconName: null,
      },
      amount: -Number.MAX_SAFE_INTEGER,
      budgetedAmount: Number.MAX_SAFE_INTEGER,
    });
    const current = calculation({
      accounts: [account(), account({ id: id(5), balance: 10 })],
      categories: [category({ type: "transfer" })],
      flows: [
        flow({
          transferToAccountId: id(5),
          schedules: [schedule({ amount: 0 })],
        }),
      ],
    });
    const result = projectFlowOccurrences(
      input({ current, history: [recorded] }),
    );
    expect(result.history).toEqual([recorded]);
    expect(
      result.openOccurrences.every((entry) => entry.projectedAmount === 0),
    ).toBe(true);
    expect(
      calculateFlowRunningTotals(result.openOccurrences, current.accounts).at(
        -1,
      )?.balances,
    ).toEqual(current.accounts);
  });

  it("accepts the same archived payment on its closed change but rejects reassignment", () => {
    const recorded = history({ transactionIds: [id(80)] });
    const current = calculation({
      changes: [
        change({
          transactions: [{ id: id(80), amount: 8000, balanceState: "applied" }],
        }),
      ],
    });
    expect(
      projectFlowOccurrences(input({ current, history: [recorded] }))
        .openOccurrences,
    ).toHaveLength(2);
    expect(() =>
      projectFlowOccurrences(
        input({
          current: {
            ...current,
            changes: [{ ...current.changes[0]!, position: 2 }],
          },
          history: [recorded],
        }),
      ),
    ).toThrow("invalid_input");
  });

  it("rejects duplicate archived identities and payment ownership", () => {
    const recorded = history();
    for (const entries of [
      [recorded, recorded],
      [recorded, history({ id: id(91) })],
      [
        history({ transactionIds: [id(80)] }),
        history({ id: id(91), position: 2, transactionIds: [id(80)] }),
      ],
    ])
      expect(() => projectFlowOccurrences(input({ history: entries }))).toThrow(
        "duplicate_identity",
      );
  });

  it("rejects foreign budgets, wrong live parents and contradictory closed states", () => {
    expect(() =>
      projectFlowOccurrences(
        input({ history: [history({ budgetId: id(21) })] }),
      ),
    ).toThrow("invalid_input");
    expect(() =>
      projectFlowOccurrences(
        input({
          history: [
            history({
              flowId: null,
              scheduleSnapshot: {
                ...history().scheduleSnapshot,
                flowId: id(11),
              },
            }),
          ],
        }),
      ),
    ).toThrow("missing_reference");
    for (const status of ["resolved", "deleted"] as const) {
      const current = calculation({
        flows: [
          flow({
            schedules: [
              schedule({
                resolvedPositions: status === "deleted" ? [1] : [],
                deletedPositions: status === "resolved" ? [1] : [],
              }),
            ],
          }),
        ],
      });
      expect(() =>
        projectFlowOccurrences(
          input({ current, history: [history({ status })] }),
        ),
      ).toThrow("invalid_input");
    }
  });

  it("does not hide malformed or duplicate current input behind a closed key", () => {
    const recorded = history();
    for (const current of [
      calculation({ flows: [flow(), flow()] }),
      calculation({ changes: [change(), change()] }),
      calculation({ changes: [change({ flowId: id(11) })] }),
    ])
      expect(() =>
        projectFlowOccurrences(input({ current, history: [recorded] })),
      ).toThrow();
    expect(
      occurrenceProjectionInputSchema.safeParse({ ...input(), extra: true })
        .success,
    ).toBe(false);
    expect(() =>
      projectFlowOccurrences(
        input({ current: calculation({ from: "2027-01-01" }) }),
      ),
    ).toThrow();
    expect(() =>
      projectFlowOccurrences(
        input({
          current: calculation({
            changes: [
              change({
                transactions: [
                  {
                    id: id(80),
                    amount: Number.MAX_SAFE_INTEGER,
                    balanceState: "applied",
                  },
                  { id: id(81), amount: 1, balanceState: "deferred" },
                ],
              }),
            ],
          }),
        }),
      ),
    ).toThrow("amount_overflow");
  });
});

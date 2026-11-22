import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { Decimal } from "decimal.js";
import { planPlannerMove, plannerGridMoveTarget } from "../src/planner-move.js";
import { calculateFlowEvents, type Occurrence } from "../src/occurrences.js";
import {
  plannerOccurrenceId,
  createPlannerView,
  type PlannerViewRow,
} from "../src/planner-view.js";
import { calculation, freeze, id } from "./fixtures.js";
import { snapshot, window } from "./budget-occurrences-fixture.js";

const day = "2026-01-15";
function event(number: number, patch: Partial<Occurrence> = {}): Occurrence {
  return {
    ...calculateFlowEvents(calculation())[0]!,
    flowId: id(number + 100),
    scheduleId: id(number + 200),
    payOnDate: day,
    sortOrder: String(number),
    ...patch,
  };
}
function move(
  rows: Occurrence[],
  moving: Occurrence,
  after: Occurrence | null,
  date = day,
) {
  return planPlannerMove(freeze(rows), {
    eventId: plannerOccurrenceId(moving),
    payOnDate: date,
    afterId: after === null ? null : plannerOccurrenceId(after),
  });
}
function expected(row: Occurrence, sortOrder: string, payOnDate = day) {
  return {
    flowId: row.flowId,
    scheduleId: row.scheduleId,
    position: row.position,
    payOnDate,
    sortOrder,
  };
}

function gridRow(row: Occurrence): PlannerViewRow {
  return {
    ...createPlannerView(snapshot(), window, "month").occurrences[0]!,
    occurrence: row,
    id: plannerOccurrenceId(row),
  };
}
function heading(name: string): PlannerViewRow {
  return {
    kind: "header",
    id: `header:${name}`,
    start: day,
    grouping: "month",
    income: 0,
    expense: 0,
    difference: 0,
  };
}

describe("visible grid move targets", () => {
  it("rejects header drags, missing rows, duplicate identities, invalid indices and unchanged positions", () => {
    const row = gridRow(event(1));
    const header = heading("first");
    expect(plannerGridMoveTarget([], row.id, 0)).toBeNull();
    expect(plannerGridMoveTarget([header, row], header.id, 1)).toBeNull();
    expect(plannerGridMoveTarget([header, row], row.id, 1)).toBeNull();
    expect(plannerGridMoveTarget([header, row], row.id, -1)).toBeNull();
    expect(plannerGridMoveTarget([row, row], row.id, 1)).toBeNull();
  });
  it("uses the following date when moving up within a group", () => {
    const first = gridRow(event(1, { payOnDate: "2026-01-01" }));
    const middle = gridRow(event(2));
    const last = gridRow(event(3, { payOnDate: "2026-01-20" }));
    expect(
      plannerGridMoveTarget(freeze([first, middle, last]), last.id, 1),
    ).toEqual({ eventId: last.id, payOnDate: day, afterId: null });
  });
  it("uses the preceding date when moving down within a group", () => {
    const first = gridRow(event(1, { payOnDate: "2026-01-01" }));
    const middle = gridRow(event(2));
    const last = gridRow(event(3, { payOnDate: "2026-01-20" }));
    expect(
      plannerGridMoveTarget(freeze([first, middle, last]), first.id, 1),
    ).toEqual({ eventId: first.id, payOnDate: day, afterId: middle.id });
  });
  it("looks above when an upward drop sits immediately before a header", () => {
    const first = gridRow(event(1));
    const last = gridRow(event(2, { payOnDate: "2026-02-01" }));
    const header = heading("next");
    expect(
      plannerGridMoveTarget(freeze([first, header, last]), last.id, 1),
    ).toEqual({ eventId: last.id, payOnDate: day, afterId: first.id });
  });
  it("looks below when a downward drop sits immediately after a header", () => {
    const first = gridRow(event(1, { payOnDate: "2026-01-01" }));
    const last = gridRow(event(2));
    expect(
      plannerGridMoveTarget(
        freeze([first, heading("next"), last]),
        first.id,
        1,
      ),
    ).toEqual({ eventId: first.id, payOnDate: day, afterId: null });
  });
  it("walks past adjacent headings without treating them as events", () => {
    const first = gridRow(event(1));
    const last = gridRow(event(2, { payOnDate: "2026-02-01" }));
    const rows = freeze([first, heading("one"), heading("two"), last]);
    expect(plannerGridMoveTarget(rows, last.id, 2)).toEqual({
      eventId: last.id,
      payOnDate: day,
      afterId: first.id,
    });
    expect(plannerGridMoveTarget(rows, first.id, 1)).toEqual({
      eventId: first.id,
      payOnDate: "2026-02-01",
      afterId: null,
    });
  });
  it("retains the original payment day when the chosen side has no event", () => {
    const row = gridRow(event(1));
    const header = heading("only");
    expect(plannerGridMoveTarget([header, row], row.id, 0)).toEqual({
      eventId: row.id,
      payOnDate: day,
      afterId: null,
    });
    expect(plannerGridMoveTarget([row, header], row.id, 1)).toEqual({
      eventId: row.id,
      payOnDate: day,
      afterId: null,
    });
  });
});

describe("complete Planner move preparation", () => {
  it("moves only the selected payment day into an empty day without changing its original identity", () => {
    const row = event(1, {
      status: "pending",
      paidDate: "2026-01-02",
      description: "Keep this note",
    });
    const before = structuredClone(row);
    expect(move([row], row, null, "2026-03-08")).toEqual([
      expected(row, "1", "2026-03-08"),
    ]);
    expect(row).toEqual(before);
    expect(row.dueDate).toBe("2026-01-01");
  });
  it("keeps an unchanged position as a no-op even when another financial type is its visual neighbor", () => {
    const income = event(1, { direction: "income" });
    const expense = event(2);
    expect(move([income, expense], expense, income)).toEqual([]);
    expect(move([expense], expense, null)).toEqual([]);
  });
  it("inserts before the first peer using an exact negative rank", () => {
    const first = event(1, { sortOrder: "-2" });
    const last = event(2);
    expect(move([first, last], last, null)).toEqual([expected(last, "-3")]);
  });
  it("appends after the last peer", () => {
    const first = event(1);
    const last = event(2);
    expect(move([first, last], first, last)).toEqual([expected(first, "3")]);
  });
  it("changes only the dragged rank between spaced peers", () => {
    const first = event(1);
    const next = event(5);
    const dragged = event(8);
    expect(move([first, next, dragged], dragged, first)).toEqual([
      expected(dragged, "2"),
    ]);
  });
  it("keeps decimal precision that binary floating arithmetic cannot distinguish", () => {
    const first = event(1, { sortOrder: "9007199254740992" });
    const next = event(2, { sortOrder: "9007199254740992.1" });
    const dragged = event(3, { payOnDate: "2026-01-14" });
    expect(move([dragged, first, next], dragged, first)).toEqual([
      expected(dragged, "9007199254740992.05"),
    ]);
  });
  it("retains complete hidden peers when a visible neighbor is the drop anchor", () => {
    const first = event(1);
    const hidden = event(4);
    const dragged = event(8);
    const after = event(10);
    expect(move([first, hidden, dragged, after], dragged, first)).toEqual([
      expected(dragged, "2"),
    ]);
    expect(hidden.sortOrder).toBe("4");
    expect(after.sortOrder).toBe("10");
  });
  it("retains income-transfer-expense priority when dropping after another type", () => {
    const income = event(1, { direction: "income" });
    const transfer = event(2, {
      direction: "transfer",
      transferToAccountId: id(50),
    });
    const expense = event(3);
    const draggedIncome = event(5, {
      direction: "income",
      payOnDate: "2026-01-14",
    });
    expect(
      move([draggedIncome, income, transfer, expense], draggedIncome, expense),
    ).toEqual([expected(draggedIncome, "2")]);
    const draggedExpense = event(6, { payOnDate: "2026-01-14" });
    expect(
      move([draggedExpense, income, transfer, expense], draggedExpense, income),
    ).toEqual([expected(draggedExpense, "2")]);
  });
  it("distinguishes the same ordinal on two schedules of one flow", () => {
    const first = event(1);
    const second = event(2, { flowId: first.flowId });
    expect(move([first, second], second, null)).toEqual([
      expected(second, "0"),
    ]);
    expect(second.position).toBe(first.position);
    expect(second.scheduleId).not.toBe(first.scheduleId);
  });
  it("repairs only the same-day same-type ranks when insertion peers collide", () => {
    const income = event(9, { direction: "income" });
    const first = event(1);
    const next = event(2, { sortOrder: "1" });
    const dragged = event(3, { payOnDate: "2026-01-14" });
    const otherDay = event(10, { payOnDate: "2026-01-16" });
    expect(
      move([dragged, income, first, next, otherDay], dragged, first),
    ).toEqual([expected(dragged, "2"), expected(next, "3")]);
  });
  it("rebases an exhausted sixty-place insertion interval", () => {
    const first = event(1, { sortOrder: "0" });
    const next = event(2, { sortOrder: `0.${"0".repeat(59)}1` });
    const dragged = event(3, { payOnDate: "2026-01-14" });
    expect(move([dragged, first, next], dragged, first)).toEqual([
      expected(first, "1"),
      expected(dragged, "2"),
      expected(next, "3"),
    ]);
  });
  it.each(["before", "after"] as const)(
    "rebases when moving %s would exceed the bounded rank string",
    (side) => {
      const peer = event(1, {
        sortOrder: side === "before" ? `-${"9".repeat(79)}` : "9".repeat(80),
      });
      const dragged = event(3, { payOnDate: "2026-01-14" });
      expect(
        move([dragged, peer], dragged, side === "before" ? null : peer),
      ).toEqual(
        side === "before"
          ? [expected(dragged, "1"), expected(peer, "2")]
          : [expected(peer, "1"), expected(dragged, "2")],
      );
    },
  );
  it("preserves every unchanged customization, payment and amount in frozen source rows", () => {
    const first = event(1, {
      transactions: [{ id: id(90), amount: 25, balanceState: "applied" }],
      paidDate: day,
    });
    const last = event(2, {
      description: "Original note",
      name: "Original name",
      status: "pending",
    });
    const rows = freeze([first, last]);
    const before = structuredClone(rows);
    expect(move(rows, last, null)).toEqual([expected(last, "0")]);
    expect(rows).toEqual(before);
  });
  it("rejects duplicate schedule-position identities", () => {
    const row = event(1);
    expect(() => move([row, { ...row }], row, null)).toThrow(
      "duplicate_identity",
    );
  });
  it.each(["resolved", "deleted"] as const)("refuses %s rows", (status) => {
    const row = event(1, { status });
    expect(() => move([row], row, null)).toThrow("invalid_input");
  });
  it("refuses missing, self and foreign-day anchors", () => {
    const first = event(1);
    const absent = event(2);
    expect(() => move([first], absent, null)).toThrow("missing_reference");
    expect(() => move([first], first, absent)).toThrow("missing_reference");
    expect(() => move([first], first, first)).toThrow("invalid_input");
    expect(() => move([first, absent], first, absent, "2026-01-16")).toThrow(
      "missing_reference",
    );
  });
  it("rejects malformed dates, unrepresentable source ranks and unknown target fields", () => {
    const row = event(1);
    expect(() => move([row], row, null, "2026-02-30")).toThrow();
    expect(() =>
      move([event(1, { sortOrder: `0.${"0".repeat(60)}1` })], row, null),
    ).toThrow();
    expect(() =>
      planPlannerMove(
        [row],
        Object.assign(
          { eventId: plannerOccurrenceId(row), payOnDate: day, afterId: null },
          { amount: 1 },
        ),
      ),
    ).toThrow();
  });
  it("places a distinct event strictly between its unchanged neighbors over varied exact decimal ranks", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -100000, max: 100000 }),
        fc.integer({ min: 1, max: 100 }),
        (start, gap) => {
          const first = event(1, { sortOrder: String(start) });
          const next = event(2, { sortOrder: String(start + gap) });
          const dragged = event(3, { payOnDate: "2026-01-14" });
          const changes = move([dragged, first, next], dragged, first);
          expect(changes).toHaveLength(1);
          const rank = new Decimal(changes[0]!.sortOrder);
          expect(rank.gt(start)).toBe(true);
          expect(rank.lt(start + gap)).toBe(true);
          expect(changes[0]!.scheduleId).toBe(dragged.scheduleId);
        },
      ),
      { seed: 641001, numRuns: 100 },
    );
  });
});

import { plannerMoveContext } from "../src/planner-move-target.js";
import { describe, expect, it } from "vitest";
import { preparePlannerMove } from "../src/planner-move-preparation.js";
import {
  occurrenceMoveIntent,
  occurrenceMoveIntentSchema,
  occurrenceMoveIntentCommand,
  matchesOccurrenceMoveIntent,
} from "../src/occurrence-move-intent.js";
import {
  calculateFlowEvents,
  calculateSelectedFlowEvents,
  type FlowCalculation,
} from "../src/occurrences.js";
import {
  projectBudgetOccurrencePositions,
  projectBudgetOccurrences,
} from "../src/budget-occurrences.js";
import {
  snapshot,
  metadata,
  payment,
  history,
} from "./budget-occurrences-fixture.js";
import { occurrenceMoveReceiptFixture } from "./occurrence-move-receipt-fixture.js";
import {
  calculation,
  change,
  flow,
  schedule,
  monthly,
  freeze,
  id,
} from "./fixtures.js";

const day = "2026-01-15";
const key = (scheduleId: number, position = 1) =>
  `${id(scheduleId)}:${position}`;
function oneTime(number: number, date: string, rank: string) {
  const row = snapshot().flows[0]!;
  return {
    ...row,
    id: id(number),
    name: `Synthetic ${number}`,
    sortOrder: rank,
    schedules: [
      {
        ...row.schedules[0]!,
        id: id(number + 1),
        flowId: id(number),
        kind: "one-time" as const,
        oneTimeDate: date,
        startDate: null,
        endDate: null,
        intervalEvery: null,
        weekdays: [],
        monthDays: [],
      },
    ],
  };
}
function original() {
  const data = snapshot();
  data.permission = "edit";
  data.flows = [
    oneTime(1, "2026-01-01", "2"),
    oneTime(5, day, "1"),
    oneTime(8, day, "3"),
  ];
  return data;
}
function target(afterId: string | null = key(6), payOnDate = day) {
  return { eventId: key(2), afterId, payOnDate };
}
function selected(
  input: FlowCalculation,
  positions: { flowId: string; scheduleId: string; position: number }[],
) {
  return {
    flows: input.flows,
    accounts: input.accounts,
    categories: input.categories,
    changes: input.changes,
    locale: input.locale,
    positions,
  };
}

describe("complete original Planner move preparation", () => {
  it("pins semantic target, original display context and financial versions without mutating the read", () => {
    const data = original();
    const before = structuredClone(data);
    data.openTransactions.push(payment());
    before.openTransactions.push(payment());
    const result = preparePlannerMove(
      freeze(data),
      freeze(target()),
      id(800),
      "en-US",
    )!;
    expect(result.moves).toEqual([
      {
        flowId: id(1),
        scheduleId: id(2),
        position: 1,
        payOnDate: day,
        sortOrder: "2",
        expectedFlowVersion: 1,
        expectedVersion: null,
      },
    ]);
    expect(result.expectedScopeRevision).toBe(7);
    expect(result.planner).toMatchObject({
      target: target(),
      moving: {
        name: "Synthetic 1",
        dueDate: "2026-01-01",
        payOnDate: "2026-01-01",
      },
      anchor: { name: "Synthetic 5" },
    });
    expect(data).toEqual(before);
    expect(
      occurrenceMoveIntentSchema.parse(JSON.parse(JSON.stringify(result))),
    ).toEqual(result);
    const command = occurrenceMoveIntentCommand(result);
    expect(command).not.toHaveProperty("planner");
    expect(command).not.toHaveProperty("baseline");
  });
  it("includes future and past rows moved onto the target day and excludes rows moved away", () => {
    const data = original();
    data.flows.push(
      oneTime(11, "2027-04-01", "2"),
      oneTime(14, "2025-12-01", "4"),
    );
    data.changes.push(
      {
        ...metadata,
        id: id(70),
        flowId: id(11),
        scheduleId: id(12),
        position: 1,
        payOnDate: day,
      },
      {
        ...metadata,
        id: id(71),
        flowId: id(14),
        scheduleId: id(15),
        position: 1,
        payOnDate: day,
      },
      {
        ...metadata,
        id: id(72),
        flowId: id(8),
        scheduleId: id(9),
        position: 1,
        payOnDate: "2026-01-20",
      },
    );
    expect(
      projectBudgetOccurrences(data, {
        from: day,
        until: day,
        locale: "en-US",
      }).openOccurrences.map((row) => row.scheduleId),
    ).not.toContain(id(12));
    expect(
      preparePlannerMove(data, target(), id(800), "en-US")!.moves[0]!.sortOrder,
    ).toBe("1.5");
    expect(
      preparePlannerMove(data, target(key(15)), id(801), "en-US")!.moves[0]!
        .sortOrder,
    ).toBe("5");
    expect(() =>
      preparePlannerMove(data, target(key(9)), id(802), "en-US"),
    ).toThrow("missing_reference");
  });
  it("preserves the dragged event when collision repair changes only peers", () => {
    const data = original();
    data.permission = "owner";
    data.flows[0]!.schedules[0]!.oneTimeDate = day;
    data.flows[2]!.sortOrder = "1";
    const result = preparePlannerMove(data, target(), id(800), "es")!;
    expect(result.moves).toEqual([
      {
        flowId: id(8),
        scheduleId: id(9),
        position: 1,
        payOnDate: day,
        sortOrder: "3",
        expectedFlowVersion: 1,
        expectedVersion: null,
      },
    ]);
    expect(result.baseline.flows.map((row) => row.id)).toEqual([id(8)]);
    expect(result.planner!.moving.flowId).toBe(id(1));
    expect(result.planner!.target.eventId).toBe(key(2));
  });
  it("pins an existing customization version and preserves an explicit cleared override", () => {
    const data = original();
    data.changes.push({
      ...metadata,
      id: id(70),
      flowId: id(1),
      scheduleId: id(2),
      position: 1,
      description: null,
      version: 4,
    });
    const result = preparePlannerMove(data, target(null), id(800), "en-US")!;
    expect(result.moves[0]!.expectedVersion).toBe(4);
    expect(result.baseline.changes[0]!.description).toBeNull();
    expect(result.planner!.anchor).toBeNull();
  });
  it("returns no request for unchanged visual order", () => {
    const data = original();
    data.flows[0]!.schedules[0]!.oneTimeDate = day;
    expect(preparePlannerMove(data, target(), id(800), "en-US")).toBeNull();
  });
  it("excludes archived peer rows even without current schedule markers", () => {
    const data = original();
    data.flows[0]!.schedules[0]!.oneTimeDate = "2026-01-01";
    data.history.push({
      ...history(),
      flowId: id(5),
      scheduleId: id(6),
      transactionIds: [],
      scheduleSnapshot: {
        ...history().scheduleSnapshot,
        id: id(6),
        flowId: id(5),
      },
    });
    expect(() => preparePlannerMove(data, target(), id(800), "en-US")).toThrow(
      "missing_reference",
    );
    expect(
      preparePlannerMove(data, target(null), id(800), "en-US")!.moves[0]!
        .sortOrder,
    ).toBe("2");
    data.history = [history()];
    expect(() => preparePlannerMove(data, target(), id(800), "en-US")).toThrow(
      "missing_reference",
    );
  });
  it("handles dense ancient schedules using only exact selected positions", () => {
    const data = snapshot();
    data.permission = "edit";
    Object.assign(data.flows[0]!.schedules[0]!, {
      startDate: "0001-01-01",
      monthDays: Array.from({ length: 32 }, (_, i) => i + 1),
    });
    const result = preparePlannerMove(
      data,
      target(null, "9999-12-30"),
      id(800),
      "en-US",
    )!;
    expect(result.moves).toHaveLength(1);
    expect(result.moves[0]).toMatchObject({
      position: 1,
      payOnDate: "9999-12-30",
      sortOrder: "0",
    });
    expect(result.planner!.moving.dueDate).toBe("0001-01-01");
  });
  it("preserves distinct same-day monthly ordinals", () => {
    const data = snapshot();
    data.permission = "edit";
    Object.assign(data.flows[0]!.schedules[0]!, { monthDays: [31, 32] });
    const result = preparePlannerMove(
      data,
      { eventId: key(2, 2), afterId: null, payOnDate: "2026-01-31" },
      id(800),
      "en-US",
    )!;
    expect(result.moves).toEqual([
      {
        flowId: id(1),
        scheduleId: id(2),
        position: 2,
        payOnDate: "2026-01-31",
        sortOrder: "0",
        expectedFlowVersion: 1,
        expectedVersion: null,
      },
    ]);
  });
  it("rejects read-only authority and malformed or absent semantic targets before dispatch", () => {
    expect(() =>
      preparePlannerMove(snapshot(), target(), id(800), "en-US"),
    ).toThrow("denied");
    for (const eventId of [
      key(999),
      key(2, 0),
      `${id(2)}:01`,
      `${id(2)}:1:extra`,
      `${id(2)}:NaN`,
      key(2, 2),
    ])
      expect(() =>
        preparePlannerMove(
          original(),
          { ...target(), eventId },
          id(800),
          "en-US",
        ),
      ).toThrow();
    expect(() =>
      preparePlannerMove(original(), target(), "invalid", "en-US"),
    ).toThrow();
    expect(() =>
      preparePlannerMove(original(), target(), id(800), ""),
    ).toThrow();
    expect(() =>
      preparePlannerMove(
        original(),
        { ...target(), afterId: key(2) },
        id(800),
        "en-US",
      ),
    ).toThrow("invalid_input");
  });
});

describe("exact selected financial projection", () => {
  it("uses the existing complete calculations for payments, periods, overrides and stable order", () => {
    const input = calculation({
      flows: [flow({ spansPeriod: true })],
      changes: [
        change({
          position: 2,
          payOnDate: "2026-01-02",
          transactions: [{ id: id(80), amount: 25, balanceState: "applied" }],
        }),
      ],
    });
    const complete = calculateFlowEvents(input);
    const positions = complete
      .map(({ flowId, scheduleId, position }) => ({
        flowId,
        scheduleId,
        position,
      }))
      .reverse();
    expect(
      calculateSelectedFlowEvents(freeze(selected(input, positions))),
    ).toEqual(complete);
    expect(calculateSelectedFlowEvents(selected(input, []))).toEqual([]);
  });
  it("rejects duplicate, foreign, missing and nonexistent ordinals", () => {
    const input = calculation({
      flows: [
        flow({
          schedules: [schedule({ timing: monthly({ endDate: "2026-01-01" }) })],
        }),
      ],
    });
    const position = { flowId: id(1), scheduleId: id(2), position: 1 };
    expect(() =>
      calculateSelectedFlowEvents(selected(input, [position, position])),
    ).toThrow("duplicate_identity");
    expect(() =>
      calculateSelectedFlowEvents(
        selected(input, [{ ...position, flowId: id(9) }]),
      ),
    ).toThrow("missing_reference");
    expect(() =>
      calculateSelectedFlowEvents(
        selected(input, [{ ...position, scheduleId: id(9) }]),
      ),
    ).toThrow("missing_reference");
    expect(() =>
      calculateSelectedFlowEvents(
        selected(input, [{ ...position, position: 2 }]),
      ),
    ).toThrow("invalid_schedule");
  });
  it("retains archive guards when selecting persisted budget occurrences", () => {
    const data = snapshot();
    data.history = [history()];
    data.flows[0]!.schedules[0]!.resolvedPositions = [1];
    const projected = projectBudgetOccurrencePositions(
      data,
      [
        { flowId: id(1), scheduleId: id(2), position: 1 },
        { flowId: id(1), scheduleId: id(2), position: 2 },
      ],
      "en-US",
    );
    expect(projected.openOccurrences.map((row) => row.position)).toEqual([2]);
    expect(projected.history).toEqual(data.history);
  });
});

describe("original semantic move context", () => {
  it("remains optional for existing commands and survives receipt matching and serialization", () => {
    const { command, initial, receipt } = occurrenceMoveReceiptFixture();
    const intent = occurrenceMoveIntent(command, initial);
    const moving = projectBudgetOccurrencePositions(
      initial,
      [{ flowId: id(1), scheduleId: id(2), position: 1 }],
      "en-US",
    ).openOccurrences[0]!;
    const withContext = occurrenceMoveIntentSchema.parse({
      ...intent,
      planner: plannerMoveContext(
        target(null, command.moves[0]!.payOnDate),
        moving,
        null,
      ),
    });
    expect(
      matchesOccurrenceMoveIntent(
        JSON.parse(JSON.stringify(withContext)),
        receipt,
      ),
    ).toBe(true);
    expect(occurrenceMoveIntentCommand(withContext)).toEqual(command);
  });
  it("keeps recovery display context independent of moving and anchor payment counts", () => {
    const data = original();
    const empty = preparePlannerMove(data, target(), id(800), "en-US")!;
    for (const [flowId, scheduleId, offset] of [
      [1, 2, 1000],
      [5, 6, 3000],
    ])
      data.openTransactions.push(
        ...Array.from({ length: 1000 }, (_, i) =>
          payment(offset! + i, {
            flowId: id(flowId!),
            scheduleId: id(scheduleId!),
            amount: 1,
          }),
        ),
      );
    const populated = preparePlannerMove(data, target(), id(800), "en-US")!;
    expect(populated.planner).toEqual(empty.planner);
    expect(JSON.stringify(populated)).toBe(JSON.stringify(empty));
    expect(populated.planner!.moving).not.toHaveProperty("transactions");
    expect(populated.planner!.anchor).not.toHaveProperty("transactions");
    expect(
      occurrenceMoveIntentSchema.safeParse({
        ...populated,
        planner: {
          ...populated.planner,
          moving: { ...populated.planner!.moving, transactions: [] },
        },
      }).success,
    ).toBe(false);
  });
  it("rejects incoherent semantic context and a target date different from committed patches", () => {
    const intent = preparePlannerMove(original(), target(), id(800), "en-US")!;
    const context = intent.planner!;
    for (const planner of [
      { ...context, target: { ...context.target, eventId: key(999) } },
      { ...context, target: { ...context.target, afterId: key(2) } },
      { ...context, anchor: null },
      { ...context, target: { ...context.target, afterId: key(9) } },
      { ...context, anchor: { ...context.anchor, payOnDate: "2026-01-16" } },
      {
        ...context,
        target: { ...context.target, payOnDate: "2026-01-16" },
        anchor: { ...context.anchor, payOnDate: "2026-01-16" },
      },
      { ...context, moving: { ...context.moving, status: "resolved" } },
    ])
      expect(
        occurrenceMoveIntentSchema.safeParse({ ...intent, planner }).success,
      ).toBe(false);
  });
});

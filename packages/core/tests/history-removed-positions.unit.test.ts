import { describe, expect, it } from "vitest";
import {
  budgetOccurrencesSchema,
  projectBudgetOccurrencePositions,
} from "../src/budget-occurrences.js";
import {
  scheduleEntitySchema,
  scheduleEntityToProjection,
} from "../src/flows.js";
import { freezeFlowEntity } from "../src/flow-state.js";
import { history, payment, snapshot } from "./budget-occurrences-fixture.js";

function fixture() {
  const data = snapshot();
  const flow = data.flows[0]!;
  const schedule = flow.schedules[0]!;
  schedule.resolvedPositions = [1];
  schedule.deletedPositions = [2];
  schedule.removedHistoryPositions = [1, 2];
  return { data, flow, schedule };
}

describe("closed positions after explicit History removal", () => {
  it("keeps both kinds closed without fabricating History or projecting another payment", () => {
    const { data, flow, schedule } = fixture();
    const before = structuredClone(data);
    expect(budgetOccurrencesSchema.parse(data)).toEqual(data);
    const result = projectBudgetOccurrencePositions(
      data,
      [1, 2, 3].map((position) => ({
        flowId: flow.id,
        scheduleId: schedule.id,
        position,
      })),
      "en-US",
    );
    expect(result.history).toEqual([]);
    expect(result.openOccurrences.map((row) => row.position)).toEqual([3]);
    expect(data).toEqual(before);
    expect(scheduleEntityToProjection(schedule)).toMatchObject({
      resolvedPositions: [1],
      deletedPositions: [2],
    });
  });

  it("copies and freezes removed-position arrays with the containing flow", () => {
    const { flow, schedule } = fixture();
    const saved = freezeFlowEntity(flow);
    expect(Object.isFrozen(saved.schedules[0]!.removedHistoryPositions)).toBe(
      true,
    );
    schedule.removedHistoryPositions!.push(3);
    expect(saved.schedules[0]!.removedHistoryPositions).toEqual([1, 2]);
  });

  it.each([[], [1, 1], [3], [0], [1.5], [Number.MAX_SAFE_INTEGER + 1]])(
    "refuses empty, duplicate, open or malformed positions %j",
    (...positions) => {
      const { schedule } = fixture();
      expect(
        scheduleEntitySchema.safeParse({
          ...schedule,
          removedHistoryPositions: positions,
        }).success,
      ).toBe(false);
    },
  );

  it.each(["resolved", "deleted"] as const)(
    "requires removed %s History to be absent and still requires other closed History",
    (status) => {
      const { data, schedule } = fixture();
      const recorded = history();
      recorded.status = status;
      recorded.position = status === "resolved" ? 1 : 2;
      recorded.transactionIds = [];
      data.history = [recorded];
      expect(budgetOccurrencesSchema.safeParse(data).success).toBe(false);
      schedule.removedHistoryPositions = [status === "resolved" ? 2 : 1];
      expect(budgetOccurrencesSchema.safeParse(data).success).toBe(true);
      data.history = [];
      expect(budgetOccurrencesSchema.safeParse(data).success).toBe(false);
    },
  );

  it.each([1, 2])(
    "refuses an open payment at removed History position %s",
    (position) => {
      const { data } = fixture();
      data.openTransactions = [payment(70, { position })];
      expect(budgetOccurrencesSchema.safeParse(data).success).toBe(false);
    },
  );

  it("preserves the pre-deletion wire shape and requires ordinary marker completeness", () => {
    const data = snapshot();
    expect(budgetOccurrencesSchema.parse(data)).toEqual(data);
    data.flows[0]!.schedules[0]!.resolvedPositions = [1];
    expect(budgetOccurrencesSchema.safeParse(data).success).toBe(false);
  });
});

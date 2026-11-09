import {
  occurrenceMoveCommandSchema,
  occurrenceMoveResultSchema,
} from "../src/occurrence-move.js";
import { budgetOccurrencesSchema } from "../src/budget-occurrences.js";
import { snapshot, metadata } from "./budget-occurrences-fixture.js";
import { id } from "./fixtures.js";

export function occurrenceMoveReceiptFixture() {
  const first = snapshot().flows[0]!;
  first.schedules.push({ ...first.schedules[0]!, id: id(7) });
  const second = {
    ...first,
    id: id(5),
    name: "Synthetic second",
    schedules: [{ ...first.schedules[0]!, id: id(6), flowId: id(5) }],
  };
  const move = {
    flowId: id(1),
    scheduleId: id(2),
    position: 1,
    expectedFlowVersion: 1,
    expectedVersion: 1,
    payOnDate: "2026-02-10",
    sortOrder: "1",
  };
  const command = occurrenceMoveCommandSchema.parse({
    command: "occurrence.move",
    requestId: id(800),
    budgetId: id(20),
    expectedScopeRevision: 7,
    moves: [
      move,
      { ...move, scheduleId: id(7), expectedVersion: null, sortOrder: "2" },
      {
        ...move,
        flowId: id(5),
        scheduleId: id(6),
        expectedVersion: null,
        sortOrder: "3",
      },
    ],
  });
  const receipt = occurrenceMoveResultSchema.parse({
    requestId: command.requestId,
    scopeRevision: 8,
    entities: [
      { kind: "flow", entity: { ...first, version: 2 } },
      { kind: "flow", entity: { ...second, version: 2 } },
      ...command.moves.map((row, n) => ({
        kind: "occurrence-change",
        entity: {
          ...metadata,
          id: id(70 + n),
          flowId: row.flowId,
          scheduleId: row.scheduleId,
          position: row.position,
          payOnDate: row.payOnDate,
          sortOrder: row.sortOrder,
          version: n === 0 ? 2 : 1,
        },
      })),
    ],
    deleted: [],
  });
  const initial = budgetOccurrencesSchema.parse({
    ...snapshot(),
    permission: "edit",
    flows: [first, second],
    changes: [
      {
        ...metadata,
        id: id(70),
        flowId: id(1),
        scheduleId: id(2),
        position: 1,
      },
    ],
  });
  return { command, receipt, initial };
}

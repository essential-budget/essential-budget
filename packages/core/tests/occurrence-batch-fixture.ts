import {
  occurrenceBatchCommandSchema,
  occurrenceBatchResultSchema,
} from "../src/occurrence-batch.js";
import { occurrenceMoveReceiptFixture } from "./occurrence-move-receipt-fixture.js";

export function occurrenceBatchFixture() {
  const original = occurrenceMoveReceiptFixture();
  const patches = [
    {
      amount: { operation: "set", value: 11000 },
      sortOrder: { operation: "set", value: "10" },
      payOnDate: { operation: "set", value: "2026-02-10" },
      paidDate: { operation: "set", value: "2026-02-11" },
    },
    {
      amount: { operation: "inherit" },
      sortOrder: { operation: "set", value: "20" },
      payOnDate: { operation: "set", value: "2026-02-12" },
      paidDate: { operation: "set", value: null },
    },
    {
      amount: { operation: "set", value: 0 },
      sortOrder: { operation: "inherit" },
      payOnDate: { operation: "inherit" },
      paidDate: { operation: "inherit" },
    },
  ];
  const command = occurrenceBatchCommandSchema.parse({
    command: "occurrence.batchUpdate",
    requestId: original.command.requestId,
    budgetId: original.command.budgetId,
    expectedScopeRevision: original.command.expectedScopeRevision,
    changes: original.command.moves.map((row, index) => ({
      flowId: row.flowId,
      scheduleId: row.scheduleId,
      position: row.position,
      expectedFlowVersion: row.expectedFlowVersion,
      expectedVersion: row.expectedVersion,
      patch: patches[index],
    })),
  });
  const entities = original.receipt.entities;
  const first = entities[2]!.entity,
    second = entities[3]!.entity;
  const third = Object.fromEntries(
    Object.entries(entities[4]!.entity).filter(
      ([key]) => key !== "payOnDate" && key !== "sortOrder",
    ),
  );
  const receipt = occurrenceBatchResultSchema.parse({
    ...original.receipt,
    entities: [
      ...entities.slice(0, 2),
      {
        kind: "occurrence-change",
        entity: {
          ...first,
          amount: 11000,
          sortOrder: "10",
          payOnDate: "2026-02-10",
          paidDate: "2026-02-11",
        },
      },
      {
        kind: "occurrence-change",
        entity: {
          ...second,
          sortOrder: "20",
          payOnDate: "2026-02-12",
          paidDate: null,
        },
      },
      { kind: "occurrence-change", entity: { ...third, amount: 0 } },
    ],
  });
  return { command, receipt, initial: original.initial };
}

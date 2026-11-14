import {
  budgetOccurrencesSchema,
  occurrenceBatchCommandSchema,
  occurrenceBatchResultSchema,
  occurrenceBatchIntent,
} from "@essential-budget/core";
import { occurrenceMoveOwnerFixture } from "./occurrence-move-owner-fixture.js";

export function occurrenceBatchOwnerFixture() {
  const original = occurrenceMoveOwnerFixture();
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
      patch: {
        amount: { operation: "set", value: index === 0 ? 200 : 300 },
        sortOrder: { operation: "set", value: row.sortOrder },
        payOnDate: {
          operation: "set",
          value: index === 0 ? "2026-02-10" : "2026-02-11",
        },
        paidDate: {
          operation: "set",
          value: index === 0 ? null : "2026-02-12",
        },
      },
    })),
  });
  const receipt = occurrenceBatchResultSchema.parse({
    ...original.receipt,
    entities: original.receipt.entities.map((row) =>
      row.kind === "flow"
        ? row
        : {
            ...row,
            entity: {
              ...row.entity,
              amount:
                row.entity.flowId === command.changes[0]!.flowId ? 200 : 300,
              payOnDate:
                row.entity.flowId === command.changes[0]!.flowId
                  ? "2026-02-10"
                  : "2026-02-11",
              paidDate:
                row.entity.flowId === command.changes[0]!.flowId
                  ? null
                  : "2026-02-12",
            },
          },
    ),
  });
  const committed = budgetOccurrencesSchema.parse({
    ...original.committed,
    changes: receipt.entities
      .filter((row) => row.kind === "occurrence-change")
      .map((row) => row.entity),
  });
  return {
    ...original,
    command,
    receipt,
    committed,
    intent: occurrenceBatchIntent(command, original.initial),
  };
}

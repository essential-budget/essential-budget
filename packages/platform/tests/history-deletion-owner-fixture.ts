import {
  budgetOccurrencesSchema,
  historyDeletionIntentSchema,
  historyDeletionIntentCommand,
  historyDeletionResultSchema,
} from "@essential-budget/core";
import {
  resolutionOwnerFixture,
  resolutionId as id,
} from "./resolution-owner-fixture.js";

export function historyDeletionOwnerFixture() {
  const previous = resolutionOwnerFixture();
  const initial = previous.closed;
  const intent = historyDeletionIntentSchema.parse({
    command: "history.delete",
    requestId: id(901),
    budgetId: initial.budgetId,
    historyId: previous.undo.historyId,
    expectedVersion: 1,
    expectedScopeRevision: 5,
    baseline: previous.undo.baseline,
  });
  const command = historyDeletionIntentCommand(intent);
  const receipt = historyDeletionResultSchema.parse({
    requestId: intent.requestId,
    scopeRevision: 6,
    entities: [],
    deleted: [
      {
        kind: "history",
        id: intent.historyId,
        budgetId: intent.budgetId,
        version: 2,
      },
    ],
  });
  const committed = budgetOccurrencesSchema.parse({
    ...initial,
    scopeRevision: 6,
    history: [],
    flows: initial.flows.map((row) => ({
      ...row,
      version: 3,
      updatedAt: "2026-01-03T12:00:00.000Z",
      schedules: row.schedules.map((schedule) => ({
        ...schedule,
        version: 3,
        updatedAt: "2026-01-03T12:00:00.000Z",
        removedHistoryPositions: [1],
      })),
    })),
  });
  return {
    initial,
    intent,
    command,
    receipt,
    committed,
    edit: previous.edit,
    undo: previous.undo,
  };
}

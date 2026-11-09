import {
  budgetOccurrencesSchema,
  occurrenceMoveCommandSchema,
  occurrenceMoveResultSchema,
} from "@essential-budget/core";
import { transactionOwnerFixture } from "./transaction-owner-fixture.js";
import { resolutionId as id } from "./resolution-owner-fixture.js";

export function occurrenceMoveFixture() {
  const initial = transactionOwnerFixture().initial;
  const flow = initial.flows[0]!;
  const original = initial.changes[0]!;
  const command = occurrenceMoveCommandSchema.parse({
    command: "occurrence.move",
    requestId: id(886),
    budgetId: initial.budgetId,
    expectedScopeRevision: initial.scopeRevision,
    moves: [
      {
        flowId: flow.id,
        scheduleId: original.scheduleId,
        position: original.position,
        expectedFlowVersion: flow.version,
        expectedVersion: original.version,
        payOnDate: "2026-02-10",
        sortOrder: "2",
      },
    ],
  });
  const timestamp = "2026-01-02T12:00:00.000Z";
  const parent = { ...flow, version: flow.version + 1, updatedAt: timestamp };
  const customized = {
    ...original,
    payOnDate: "2026-02-10",
    sortOrder: "2",
    version: original.version + 1,
    updatedAt: timestamp,
  };
  const receipt = occurrenceMoveResultSchema.parse({
    requestId: command.requestId,
    scopeRevision: initial.scopeRevision + 1,
    entities: [
      { kind: "flow", entity: parent },
      { kind: "occurrence-change", entity: customized },
    ],
    deleted: [],
  });
  const committed = budgetOccurrencesSchema.parse({
    ...initial,
    scopeRevision: receipt.scopeRevision,
    flows: initial.flows.map((row) => (row.id === flow.id ? parent : row)),
    changes: initial.changes.map((row) =>
      row.id === original.id ? customized : row,
    ),
  });
  return { initial, command, receipt, committed };
}

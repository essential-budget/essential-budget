import {
  budgetOccurrencesSchema,
  occurrenceMoveIntent,
  occurrenceMoveIntentSchema,
  occurrenceMoveCommandSchema,
  occurrenceMoveResultSchema,
  occurrenceMutationIntent,
  occurrenceIntentCommand,
} from "@essential-budget/core";
import { transactionOwnerFixture } from "./transaction-owner-fixture.js";
import { resolutionId as id } from "./resolution-owner-fixture.js";

export function occurrenceMoveOwnerFixture() {
  const previous = transactionOwnerFixture();
  const initial = previous.initial;
  const first = initial.flows[0]!;
  for (const number of [51, 52])
    initial.flows.push({
      ...first,
      id: id(number),
      name: `Synthetic flow ${number}`,
      schedules: [
        { ...first.schedules[0]!, id: id(number + 10), flowId: id(number) },
      ],
    });
  const original = initial.changes[0]!;
  const command = occurrenceMoveCommandSchema.parse({
    command: "occurrence.move",
    requestId: id(886),
    budgetId: initial.budgetId,
    expectedScopeRevision: initial.scopeRevision,
    moves: [
      {
        flowId: first.id,
        scheduleId: original.scheduleId,
        position: 1,
        expectedFlowVersion: 1,
        expectedVersion: 1,
        payOnDate: "2026-02-10",
        sortOrder: "2",
      },
      {
        flowId: id(51),
        scheduleId: id(61),
        position: 1,
        expectedFlowVersion: 1,
        expectedVersion: null,
        payOnDate: "2026-02-10",
        sortOrder: "3",
      },
    ],
  });
  const intent = occurrenceMoveIntentSchema.parse({
    ...occurrenceMoveIntent(command, initial),
    planner: {
      target: {
        eventId: `${original.scheduleId}:1`,
        payOnDate: "2026-02-10",
        afterId: null,
      },
      moving: {
        flowId: first.id,
        scheduleId: original.scheduleId,
        position: 1,
        name: original.name,
        dueDate: "2026-01-01",
        payOnDate: "2026-01-01",
        status: "scheduled",
      },
      anchor: null,
    },
  });
  const timestamp = "2026-01-02T12:00:00.000Z";
  const parents = initial.flows
    .slice(0, 2)
    .map((row) => ({ ...row, version: 2, updatedAt: timestamp }));
  const changes = [
    {
      ...original,
      payOnDate: "2026-02-10",
      sortOrder: "2",
      version: 2,
      updatedAt: timestamp,
    },
    {
      id: id(72),
      budgetId: initial.budgetId,
      flowId: id(51),
      scheduleId: id(61),
      position: 1,
      payOnDate: "2026-02-10",
      sortOrder: "3",
      version: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
    },
  ];
  const receipt = occurrenceMoveResultSchema.parse({
    requestId: command.requestId,
    scopeRevision: 5,
    entities: [
      ...parents.map((entity) => ({ kind: "flow", entity })),
      ...changes.map((entity) => ({ kind: "occurrence-change", entity })),
    ],
    deleted: [],
  });
  const committed = budgetOccurrencesSchema.parse({
    ...initial,
    scopeRevision: 5,
    flows: [...parents, initial.flows[2]],
    changes,
  });
  const unrelatedEdit = occurrenceMutationIntent(
    {
      ...occurrenceIntentCommand(previous.edit),
      requestId: id(887),
      flowId: id(52),
      scheduleId: id(62),
      expectedVersion: null,
    },
    null,
  );
  return {
    initial,
    command,
    intent,
    receipt,
    committed,
    edit: previous.edit,
    resolve: previous.resolve,
    transaction: previous.intent,
    unrelatedEdit,
  };
}

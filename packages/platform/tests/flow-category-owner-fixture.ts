import {
  budgetOccurrencesSchema,
  flowCategoryReplacementIntent,
  flowCategoryReplacementIntentCommand,
  flowCategoryReplacementResultSchema,
} from "@essential-budget/core";
import {
  resolutionOwnerFixture,
  resolutionId as id,
} from "./resolution-owner-fixture.js";

/** A frozen archive and an independent open payment share the replaced base category. */
export function flowCategoryOwnerFixture(empty = false) {
  const previous = resolutionOwnerFixture();
  const initial = structuredClone(previous.closed);
  const first = initial.flows[0]!;
  const secondSchedule = previous.initial.flows[0]!.schedules[0]!;
  if (secondSchedule.kind !== "one-time")
    throw new Error("Synthetic one-time schedule required");
  const second = {
    ...previous.initial.flows[0]!,
    id: id(51),
    name: "Synthetic second flow",
    schedules: [
      {
        ...secondSchedule,
        id: id(61),
        flowId: id(51),
        oneTimeDate: "2026-01-02",
      },
    ],
  };
  initial.flows.push(second);
  initial.openTransactions.push({
    ...previous.initial.openTransactions[0]!,
    id: id(81),
    flowId: id(51),
    scheduleId: id(61),
    date: "2026-01-02",
  });
  initial.categories.push({
    ...initial.categories[0]!,
    id: id(42),
    name: "Synthetic replacement",
  });
  const intent = flowCategoryReplacementIntent(
    {
      command: "flow.replaceCategory",
      requestId: id(902),
      budgetId: initial.budgetId,
      expectedScopeRevision: initial.scopeRevision,
      oldCategoryId: empty ? id(990) : first.categoryId,
      newCategoryId: id(42),
    },
    initial,
  );
  const command = flowCategoryReplacementIntentCommand(intent);
  const receipt = flowCategoryReplacementResultSchema.parse({
    requestId: intent.requestId,
    scopeRevision: initial.scopeRevision + 1,
    updatedCount: empty ? 0 : 2,
    entities: empty
      ? []
      : initial.flows.map((entity) => ({
          kind: "flow",
          entity: {
            ...entity,
            categoryId: id(42),
            version: entity.version + 1,
            updatedAt: "2026-01-03T12:00:00.000Z",
          },
        })),
    deleted: [],
  });
  const committed = budgetOccurrencesSchema.parse({
    ...initial,
    scopeRevision: receipt.scopeRevision,
    flows: empty ? initial.flows : receipt.entities.map((row) => row.entity),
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

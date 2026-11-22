import {
  budgetOccurrencesSchema,
  flowAccountReplacementIntent,
  flowAccountReplacementIntentCommand,
  flowAccountReplacementResultSchema,
} from "@essential-budget/core";
import { flowCategoryOwnerFixture } from "./flow-category-owner-fixture.js";
import { resolutionId as id } from "./resolution-owner-fixture.js";

/** Two expense contributions share one source: one frozen and one still open. */
export function flowAccountOwnerFixture(empty = false) {
  const previous = flowCategoryOwnerFixture();
  const initial = structuredClone(previous.initial);
  initial.accounts[0]!.balance = 950;
  initial.accounts.push({
    ...initial.accounts[0]!,
    id: id(31),
    name: "Synthetic destination",
    balance: 1000,
  });
  const intent = flowAccountReplacementIntent(
    {
      command: "flow.replaceAccount",
      requestId: id(903),
      budgetId: initial.budgetId,
      expectedScopeRevision: initial.scopeRevision,
      oldAccountId: empty ? id(990) : id(30),
      newAccountId: id(31),
    },
    initial,
  );
  const receipt = flowAccountReplacementResultSchema.parse({
    requestId: intent.requestId,
    scopeRevision: initial.scopeRevision + 1,
    updatedCount: empty ? 0 : 2,
    deleted: [],
    entities: empty
      ? []
      : [
          ...initial.flows.map((entity) => ({
            kind: "flow",
            entity: {
              ...entity,
              accountId: id(31),
              version: entity.version + 1,
              updatedAt: "2026-01-03T12:00:00.000Z",
            },
          })),
          ...initial.accounts.map((entity) => ({
            kind: "account",
            entity: {
              ...entity,
              balance: 975,
              version: entity.version + 1,
              updatedAt: "2026-01-03T12:00:00.000Z",
              lastModifiedBy: id(3),
            },
          })),
        ],
  });
  const committed = budgetOccurrencesSchema.parse({
    ...initial,
    scopeRevision: receipt.scopeRevision,
    flows: empty
      ? initial.flows
      : receipt.entities
          .filter((row) => row.kind === "flow")
          .map((row) => row.entity),
    accounts: empty
      ? initial.accounts
      : receipt.entities
          .filter((row) => row.kind === "account")
          .map((row) => row.entity),
  });
  return {
    initial,
    intent,
    command: flowAccountReplacementIntentCommand(intent),
    receipt,
    committed,
    edit: previous.edit,
    undo: previous.undo,
  };
}

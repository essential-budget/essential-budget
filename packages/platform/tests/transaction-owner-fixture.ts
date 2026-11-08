import {
  budgetOccurrencesSchema,
  transactionMutationIntent,
  transactionMutationResultSchema,
} from "@essential-budget/core";
import {
  resolutionId,
  resolutionOwnerFixture,
} from "./resolution-owner-fixture.js";

export function transactionOwnerFixture(
  kind: "create" | "update" | "delete" = "update",
) {
  const resolution = resolutionOwnerFixture();
  const initial = resolution.initial;
  const original = initial.openTransactions[0]!;
  const flow = initial.flows[0]!;
  const account = initial.accounts[0]!;
  const target = {
    requestId: resolutionId(880),
    budgetId: initial.budgetId,
    flowId: flow.id,
    scheduleId: original.scheduleId,
    position: original.position,
    expectedFlowVersion: flow.version,
  };
  const command =
    kind === "create"
      ? {
          ...target,
          command: "transaction.create",
          input: { date: original.date, amount: 25, description: null },
        }
      : {
          ...target,
          command: `transaction.${kind}`,
          transactionId: original.id,
          expectedVersion: original.version,
          ...(kind === "update" ? { patch: { amount: 40 } } : {}),
        };
  const intent = transactionMutationIntent(command, {
    transaction: kind === "create" ? null : original,
    posting: { accountId: account.id, transferToAccountId: null },
  });
  const payment = {
    ...original,
    id: kind === "create" ? resolutionId(81) : original.id,
    amount: kind === "update" ? 40 : 25,
    version: kind === "create" ? 1 : 2,
  };
  const committedFlow = { ...flow, version: 2 };
  const committedAccount = {
    ...account,
    balance: kind === "create" ? 975 : kind === "update" ? 985 : 1025,
    version: 2,
  };
  const receipt = transactionMutationResultSchema.parse({
    requestId: intent.requestId,
    scopeRevision: 5,
    entities: [
      { kind: "flow", entity: committedFlow },
      { kind: "account", entity: committedAccount },
      ...(kind === "delete" ? [] : [{ kind: "transaction", entity: payment }]),
    ],
    deleted:
      kind === "delete"
        ? [{ kind: "transaction", id: original.id, version: 2 }]
        : [],
  });
  const committed = budgetOccurrencesSchema.parse({
    ...initial,
    scopeRevision: 5,
    flows: [committedFlow],
    accounts: [committedAccount],
    openTransactions:
      kind === "create"
        ? [original, payment]
        : kind === "update"
          ? [payment]
          : [],
  });
  return {
    initial,
    intent,
    receipt,
    committed,
    edit: resolution.edit,
    resolve: resolution.intent,
  };
}

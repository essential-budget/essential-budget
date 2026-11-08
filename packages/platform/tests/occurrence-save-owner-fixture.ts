import {
  budgetOccurrencesSchema,
  occurrenceSaveIntent,
  occurrenceSaveResultSchema,
} from "@essential-budget/core";
import { transactionOwnerFixture } from "./transaction-owner-fixture.js";
import { resolutionId as id } from "./resolution-owner-fixture.js";

export function occurrenceSaveOwnerFixture(reset = false) {
  const previous = transactionOwnerFixture();
  const initial = previous.initial;
  const original = initial.openTransactions[0]!;
  const removed = { ...original, id: id(81), amount: 10 };
  initial.openTransactions.push(removed);
  const flow = initial.flows[0]!;
  const change = initial.changes[0]!;
  const account = initial.accounts[0]!;
  const intent = occurrenceSaveIntent(
    {
      command: "occurrence.save",
      requestId: id(881),
      budgetId: initial.budgetId,
      flowId: flow.id,
      scheduleId: original.scheduleId,
      position: original.position,
      expectedFlowVersion: flow.version,
      change: reset
        ? { operation: "reset", expectedVersion: 1 }
        : {
            operation: "update",
            expectedVersion: 1,
            patch: { name: { operation: "set", value: "Combined saved" } },
          },
      transactions: [
        {
          operation: "create",
          operationId: id(900),
          input: { date: original.date, amount: 25, description: null },
        },
        {
          operation: "update",
          operationId: id(901),
          transactionId: original.id,
          expectedVersion: 1,
          patch: { amount: 40 },
        },
        {
          operation: "delete",
          operationId: id(902),
          transactionId: removed.id,
          expectedVersion: 1,
        },
      ],
    },
    {
      flow,
      change,
      transactions: initial.openTransactions,
      accounts: initial.accounts,
      categories: initial.categories,
    },
  );
  const committedFlow = { ...flow, version: 2 };
  const committedAccount = { ...account, balance: 970, version: 2 };
  const committedChange = { ...change, name: "Combined saved", version: 2 };
  const payments = [
    { ...original, amount: 40, version: 2 },
    { ...original, id: id(82) },
  ];
  const receipt = occurrenceSaveResultSchema.parse({
    requestId: intent.requestId,
    scopeRevision: 5,
    entities: [
      { kind: "flow", entity: committedFlow },
      { kind: "account", entity: committedAccount },
      ...payments.map((entity) => ({ kind: "transaction", entity })),
      ...(reset
        ? []
        : [{ kind: "occurrence-change", entity: committedChange }]),
    ],
    deleted: [
      { kind: "transaction", id: removed.id, version: 2 },
      ...(reset
        ? [{ kind: "occurrence-change", id: change.id, version: 2 }]
        : []),
    ],
    created: [{ operationId: id(900), transactionId: id(82) }],
  });
  const committed = budgetOccurrencesSchema.parse({
    ...initial,
    scopeRevision: 5,
    flows: [committedFlow],
    accounts: [committedAccount],
    changes: reset ? [] : [committedChange],
    openTransactions: payments,
  });
  return {
    initial,
    intent,
    receipt,
    committed,
    edit: previous.edit,
    resolve: previous.resolve,
    transaction: previous.intent,
  };
}

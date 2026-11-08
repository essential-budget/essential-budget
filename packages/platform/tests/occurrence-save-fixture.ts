import {
  budgetOccurrencesSchema,
  occurrenceSaveCommandSchema,
  occurrenceSaveResultSchema,
} from "@essential-budget/core";
import { transactionOwnerFixture } from "./transaction-owner-fixture.js";
import { resolutionId as id } from "./resolution-owner-fixture.js";

/** Actual synthetic rows let adapter and owner controls share one atomic transition. */
export function occurrenceSaveFixture() {
  const initial = transactionOwnerFixture().initial;
  const original = initial.openTransactions[0]!;
  const removed = { ...original, id: id(82), amount: 10 };
  initial.openTransactions.push(removed);
  const flow = initial.flows[0]!;
  const account = initial.accounts[0]!;
  const change = initial.changes[0]!;
  const command = occurrenceSaveCommandSchema.parse({
    command: "occurrence.save",
    requestId: id(885),
    budgetId: initial.budgetId,
    flowId: flow.id,
    scheduleId: original.scheduleId,
    position: original.position,
    expectedFlowVersion: flow.version,
    change: {
      operation: "update",
      expectedVersion: change.version,
      patch: { name: { operation: "set", value: "Synthetic combined" } },
    },
    transactions: [
      {
        operation: "create",
        operationId: id(901),
        input: { date: "2026-01-03", amount: 25, description: "Synthetic new" },
      },
      {
        operation: "update",
        operationId: id(902),
        transactionId: original.id,
        expectedVersion: original.version,
        patch: { amount: 40, description: "" },
      },
      {
        operation: "delete",
        operationId: id(903),
        transactionId: removed.id,
        expectedVersion: removed.version,
      },
    ],
  });
  const timestamp = "2026-01-02T12:00:00.000Z";
  const payment = {
    ...original,
    id: id(83),
    amount: 25,
    date: "2026-01-03",
    description: "Synthetic new",
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  const updated = {
    ...original,
    amount: 40,
    description: "",
    version: 2,
    updatedAt: timestamp,
  };
  const parent = { ...flow, version: 2, updatedAt: timestamp };
  const posting = {
    ...account,
    balance: 970,
    version: 2,
    updatedAt: timestamp,
  };
  const customized = {
    ...change,
    name: "Synthetic combined",
    version: 2,
    updatedAt: timestamp,
  };
  const receipt = occurrenceSaveResultSchema.parse({
    requestId: command.requestId,
    scopeRevision: 5,
    entities: [
      { kind: "flow", entity: parent },
      { kind: "account", entity: posting },
      { kind: "occurrence-change", entity: customized },
      { kind: "transaction", entity: updated },
      { kind: "transaction", entity: payment },
    ],
    deleted: [{ kind: "transaction", id: removed.id, version: 2 }],
    created: [{ operationId: id(901), transactionId: payment.id }],
  });
  const committed = budgetOccurrencesSchema.parse({
    ...initial,
    scopeRevision: 5,
    flows: [parent],
    accounts: [posting],
    changes: [customized],
    openTransactions: [updated, payment],
  });
  return { initial, command, receipt, committed };
}

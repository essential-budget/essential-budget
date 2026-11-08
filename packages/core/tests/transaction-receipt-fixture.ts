import {
  transactionMutationResultSchema,
  type TransactionMutationResult,
} from "../src/transactions.js";
import { snapshot, payment } from "./budget-occurrences-fixture.js";
import { id } from "./fixtures.js";

export const target = {
  requestId: id(800),
  budgetId: id(20),
  flowId: id(1),
  scheduleId: id(2),
  position: 1,
  expectedFlowVersion: 1,
};
export const create = {
  ...target,
  command: "transaction.create",
  input: { date: "2026-01-01", amount: 25 },
};
export const update = {
  ...target,
  command: "transaction.update",
  transactionId: id(80),
  expectedVersion: 1,
  patch: { amount: 25 },
};
export const remove = {
  ...target,
  command: "transaction.delete",
  transactionId: id(80),
  expectedVersion: 1,
};
export function result(): TransactionMutationResult {
  const initial = snapshot();
  return transactionMutationResultSchema.parse({
    requestId: target.requestId,
    scopeRevision: 8,
    entities: [
      { kind: "flow", entity: { ...initial.flows[0]!, version: 2 } },
      {
        kind: "account",
        entity: { ...initial.accounts[0]!, balance: 975, version: 2 },
      },
      { kind: "transaction", entity: payment() },
    ],
    deleted: [],
  });
}
export function changePayment(
  patch: Record<string, unknown>,
  source = result(),
) {
  return {
    ...source,
    entities: source.entities.map((entry) =>
      entry.kind === "transaction"
        ? { ...entry, entity: { ...entry.entity, ...patch } }
        : entry,
    ),
  };
}
export function deleted(patch: Record<string, unknown> = {}) {
  const saved = result();
  return {
    ...saved,
    entities: saved.entities.filter((entry) => entry.kind !== "transaction"),
    deleted: [{ kind: "transaction", id: id(80), version: 2, ...patch }],
  };
}
export function withoutAccounts(saved: TransactionMutationResult) {
  return {
    ...saved,
    entities: saved.entities.filter((entry) => entry.kind !== "account"),
  };
}

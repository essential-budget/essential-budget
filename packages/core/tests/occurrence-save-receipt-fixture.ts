import {
  occurrenceSaveCommandSchema,
  occurrenceSaveResultSchema,
  type OccurrenceSaveResult,
} from "../src/occurrence-save.js";
import { occurrenceChangeEntitySchema } from "../src/occurrence-changes.js";
import {
  target,
  result as transactionResult,
} from "./transaction-receipt-fixture.js";
import { metadata } from "./budget-occurrences-fixture.js";
import { id } from "./fixtures.js";

export const create = {
  operation: "create" as const,
  operationId: id(901),
  input: { date: "2026-01-01", amount: 25, description: null },
};
export const update = {
  operation: "update" as const,
  operationId: id(902),
  transactionId: id(81),
  expectedVersion: 1,
  patch: { amount: 40 },
};
export const remove = {
  operation: "delete" as const,
  operationId: id(903),
  transactionId: id(82),
  expectedVersion: 1,
};
export const command = occurrenceSaveCommandSchema.parse({
  ...target,
  command: "occurrence.save",
  change: {
    operation: "update",
    expectedVersion: null,
    patch: { name: { operation: "set", value: "Synthetic event" } },
  },
  transactions: [create, update, remove],
});
export function result(): OccurrenceSaveResult {
  const base = transactionResult();
  const payment = base.entities.find(
    (row) => row.kind === "transaction",
  )!.entity;
  return occurrenceSaveResultSchema.parse({
    ...base,
    entities: [
      ...base.entities.map((row) =>
        row.kind === "account"
          ? { ...row, entity: { ...row.entity, balance: 995 } }
          : row,
      ),
      {
        kind: "transaction",
        entity: {
          ...payment,
          id: id(81),
          version: 2,
          amount: 40,
          date: "2026-01-02",
          description: "Original unchanged",
        },
      },
      {
        kind: "occurrence-change",
        entity: occurrenceChangeEntitySchema.parse({
          ...metadata,
          id: id(70),
          flowId: target.flowId,
          scheduleId: target.scheduleId,
          position: target.position,
          name: "Synthetic event",
        }),
      },
    ],
    deleted: [{ kind: "transaction", id: id(82), version: 2 }],
    created: [{ operationId: id(901), transactionId: id(80) }],
  });
}
export function changeEntity(
  kind: "transaction" | "occurrence-change" | "flow",
  entityId: string,
  patch: Record<string, unknown>,
  source = result(),
) {
  return {
    ...source,
    entities: source.entities.map((row) =>
      row.kind === kind && row.entity.id === entityId
        ? { ...row, entity: { ...row.entity, ...patch } }
        : row,
    ),
  };
}

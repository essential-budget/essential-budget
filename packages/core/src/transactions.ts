import { z } from "zod";
import { accountEntitySchema } from "./accounts.js";
import { entityDescriptionSchema } from "./entity-fields.js";
import { flowEntitySchema } from "./flows.js";
import {
  dateOnlySchema,
  instantSchema,
  nonnegativeMinorUnitsSchema,
  positionSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";

const editable = {
  date: dateOnlySchema,
  amount: nonnegativeMinorUnitsSchema,
  description: entityDescriptionSchema,
};
export const transactionEntitySchema = z.strictObject({
  id: uuidSchema,
  budgetId: uuidSchema,
  flowId: uuidSchema.nullable(),
  scheduleId: uuidSchema,
  position: positionSchema,
  ...editable,
  source: z.enum(["manual", "bank-reconciled", "receipt"]),
  sourceIdentity: uuidSchema.nullable(),
  receiptId: uuidSchema.nullable(),
  historyId: uuidSchema.nullable(),
  balanceState: z.enum(["inert", "deferred", "applied"]),
  createdAt: instantSchema,
  updatedAt: instantSchema,
  version: versionSchema,
});
const target = {
  requestId: uuidSchema,
  budgetId: uuidSchema,
  flowId: uuidSchema,
  scheduleId: uuidSchema,
  position: positionSchema,
  expectedFlowVersion: versionSchema,
};
export const transactionCommandSchema = z.discriminatedUnion("command", [
  z.strictObject({
    command: z.literal("transaction.create"),
    ...target,
    input: z.strictObject({
      ...editable,
      description: entityDescriptionSchema.default(null),
    }),
  }),
  z.strictObject({
    command: z.literal("transaction.update"),
    ...target,
    transactionId: uuidSchema,
    expectedVersion: versionSchema,
    patch: z
      .strictObject(editable)
      .partial()
      .refine((value) =>
        Object.values(value).some((field) => field !== undefined),
      ),
  }),
  z.strictObject({
    command: z.literal("transaction.delete"),
    ...target,
    transactionId: uuidSchema,
    expectedVersion: versionSchema,
  }),
]);
export const transactionMutationResultSchema = z
  .strictObject({
    requestId: uuidSchema,
    scopeRevision: positionSchema,
    entities: z
      .array(
        z.discriminatedUnion("kind", [
          z.strictObject({
            kind: z.literal("transaction"),
            entity: transactionEntitySchema,
          }),
          z.strictObject({ kind: z.literal("flow"), entity: flowEntitySchema }),
          z.strictObject({
            kind: z.literal("account"),
            entity: accountEntitySchema,
          }),
        ]),
      )
      .min(1)
      .max(4),
    deleted: z
      .array(
        z.strictObject({
          kind: z.literal("transaction"),
          id: uuidSchema,
          version: versionSchema,
        }),
      )
      .max(1),
  })
  .refine((value) => {
    const flows = value.entities.filter((entry) => entry.kind === "flow");
    const transactions = value.entities.filter(
      (entry) => entry.kind === "transaction",
    );
    const flow = flows[0]?.entity;
    if (
      flow === undefined ||
      flows.length !== 1 ||
      transactions.length + value.deleted.length !== 1
    )
      return false;
    const keys = value.entities.map(
      (entry) => `${entry.kind}:${entry.entity.id}`,
    );
    if (
      value.entities.filter((entry) => entry.kind === "account").length > 2 ||
      new Set(keys).size !== keys.length ||
      value.entities.some((entry) => entry.entity.budgetId !== flow.budgetId)
    )
      return false;
    return transactions.every(
      ({ entity }) =>
        entity.flowId === flow.id &&
        flow.schedules.some((schedule) => schedule.id === entity.scheduleId),
    );
  });
export type TransactionEntity = z.infer<typeof transactionEntitySchema>;
export type TransactionCommand = z.infer<typeof transactionCommandSchema>;
export type TransactionMutationResult = z.infer<
  typeof transactionMutationResultSchema
>;

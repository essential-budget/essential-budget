import { z } from "zod";
import { accountEntitySchema } from "./accounts.js";
import { flowEntitySchema } from "./flows.js";
import {
  occurrenceChangeEntitySchema,
  occurrenceCommandSchema,
} from "./occurrence-changes.js";
import { positionSchema, uuidSchema, versionSchema } from "./primitives.js";
import {
  transactionCommandSchema,
  transactionEntitySchema,
} from "./transactions.js";

const unique = (values: readonly string[]) =>
  new Set(values).size === values.length;
const target = transactionCommandSchema.options[0].pick({
  requestId: true,
  budgetId: true,
  flowId: true,
  scheduleId: true,
  position: true,
  expectedFlowVersion: true,
});
const changeSchema = z.discriminatedUnion("operation", [
  occurrenceCommandSchema.options[0]
    .pick({ expectedVersion: true, patch: true })
    .extend({ operation: z.literal("update") }),
  occurrenceCommandSchema.options[1]
    .pick({ expectedVersion: true })
    .extend({ operation: z.literal("reset") }),
]);
export const occurrenceSaveTransactionSchema = z.discriminatedUnion(
  "operation",
  [
    transactionCommandSchema.options[0]
      .pick({ input: true })
      .extend({ operation: z.literal("create"), operationId: uuidSchema }),
    transactionCommandSchema.options[1]
      .pick({ transactionId: true, expectedVersion: true, patch: true })
      .extend({ operation: z.literal("update"), operationId: uuidSchema }),
    transactionCommandSchema.options[2]
      .pick({ transactionId: true, expectedVersion: true })
      .extend({ operation: z.literal("delete"), operationId: uuidSchema }),
  ],
);

/** One header Save declares explicit edits; omitted original payments are never replaced. */
export const occurrenceSaveCommandSchema = target
  .extend({
    command: z.literal("occurrence.save"),
    change: changeSchema.nullable(),
    transactions: z.array(occurrenceSaveTransactionSchema),
  })
  .refine((value) => {
    if (value.change === null && value.transactions.length === 0) return false;
    return (
      unique(value.transactions.map((row) => row.operationId)) &&
      unique(
        value.transactions
          .filter((row) => row.operation !== "create")
          .map((row) => row.transactionId),
      )
    );
  });

const entitySchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("flow"), entity: flowEntitySchema }),
  z.strictObject({ kind: z.literal("account"), entity: accountEntitySchema }),
  z.strictObject({
    kind: z.literal("occurrence-change"),
    entity: occurrenceChangeEntitySchema,
  }),
  z.strictObject({
    kind: z.literal("transaction"),
    entity: transactionEntitySchema,
  }),
]);
const deletionSchema = z.strictObject({
  kind: z.enum(["occurrence-change", "transaction"]),
  id: uuidSchema,
  version: versionSchema,
});

/** Generated payment identities correlate with local operation identities in the committed reply. */
export const occurrenceSaveResultSchema = z
  .strictObject({
    requestId: uuidSchema,
    scopeRevision: positionSchema,
    entities: z.array(entitySchema).min(1),
    deleted: z.array(deletionSchema),
    created: z.array(
      z.strictObject({ operationId: uuidSchema, transactionId: uuidSchema }),
    ),
  })
  .refine((value) => {
    const flows = value.entities.filter((row) => row.kind === "flow");
    const flow = flows[0]?.entity;
    if (!flow || flows.length !== 1) return false;
    const changes = value.entities.filter(
      (row) => row.kind === "occurrence-change",
    );
    const payments = value.entities.filter((row) => row.kind === "transaction");
    if (
      changes.length +
        value.deleted.filter((row) => row.kind === "occurrence-change").length >
        1 ||
      value.entities.filter((row) => row.kind === "account").length > 4 ||
      value.entities.some((row) => row.entity.budgetId !== flow.budgetId)
    )
      return false;
    const upserts = value.entities.map((row) => `${row.kind}:${row.entity.id}`);
    const deletions = value.deleted.map((row) => `${row.kind}:${row.id}`);
    if (
      !unique(upserts) ||
      !unique(deletions) ||
      deletions.some((key) => upserts.includes(key))
    )
      return false;
    if (
      ![...changes, ...payments].every(
        ({ entity }) =>
          entity.flowId === flow.id &&
          flow.schedules.some((schedule) => schedule.id === entity.scheduleId),
      )
    )
      return false;
    if (
      !payments.every(
        ({ entity }) =>
          entity.source === "manual" &&
          entity.sourceIdentity === null &&
          entity.receiptId === null &&
          entity.historyId === null &&
          entity.balanceState === "applied",
      )
    )
      return false;
    return (
      value.created.length ===
        payments.filter(({ entity }) => entity.version === 1).length &&
      unique(value.created.map((row) => row.operationId)) &&
      unique(value.created.map((row) => row.transactionId)) &&
      value.created.every((row) =>
        payments.some(
          (payment) =>
            payment.entity.id === row.transactionId &&
            payment.entity.version === 1,
        ),
      )
    );
  });

export type OccurrenceSaveTransaction = z.infer<
  typeof occurrenceSaveTransactionSchema
>;
export type OccurrenceSaveCommand = z.infer<typeof occurrenceSaveCommandSchema>;
export type OccurrenceSaveResult = z.infer<typeof occurrenceSaveResultSchema>;

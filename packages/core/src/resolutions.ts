import { z } from "zod";
import { accountEntitySchema } from "./accounts.js";
import { flowEntitySchema } from "./flows.js";
import { historyEntitySchema } from "./history.js";
import {
  dateOnlySchema,
  positionSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";
import { transactionEntitySchema } from "./transactions.js";

const target = {
  requestId: uuidSchema,
  budgetId: uuidSchema,
  flowId: uuidSchema,
  scheduleId: uuidSchema,
  position: positionSchema,
  expectedFlowVersion: versionSchema,
};
export const resolutionCommandSchema = z.discriminatedUnion("command", [
  z.strictObject({
    command: z.literal("occurrence.resolve"),
    ...target,
    paidDate: dateOnlySchema.nullable(),
  }),
  z.strictObject({ command: z.literal("occurrence.skip"), ...target }),
  z.strictObject({
    command: z.literal("occurrence.unresolve"),
    ...target,
    historyId: uuidSchema,
    expectedVersion: versionSchema,
    reverseBalance: z.boolean(),
  }),
]);
export const resolutionMutationResultSchema = z
  .strictObject({
    requestId: uuidSchema,
    scopeRevision: positionSchema,
    entities: z
      .array(
        z.discriminatedUnion("kind", [
          z.strictObject({ kind: z.literal("flow"), entity: flowEntitySchema }),
          z.strictObject({
            kind: z.literal("history"),
            entity: historyEntitySchema,
          }),
          z.strictObject({
            kind: z.literal("account"),
            entity: accountEntitySchema,
          }),
          z.strictObject({
            kind: z.literal("transaction"),
            entity: transactionEntitySchema,
          }),
        ]),
      )
      .min(1),
    deleted: z
      .array(
        z.strictObject({
          kind: z.literal("history"),
          id: uuidSchema,
          version: versionSchema,
        }),
      )
      .max(1),
  })
  .refine((value) => {
    const flows = value.entities.filter((entry) => entry.kind === "flow");
    const histories = value.entities.filter(
      (entry) => entry.kind === "history",
    );
    const flow = flows[0]?.entity;
    if (
      flow === undefined ||
      flows.length !== 1 ||
      histories.length + value.deleted.length !== 1
    )
      return false;
    const keys = value.entities.map(
      (entry) => `${entry.kind}:${entry.entity.id}`,
    );
    if (
      new Set(keys).size !== keys.length ||
      value.entities.some((entry) => entry.entity.budgetId !== flow.budgetId) ||
      value.entities.filter((entry) => entry.kind === "account").length > 2
    )
      return false;
    const history = histories[0]?.entity;
    if (
      history !== undefined &&
      (history.flowId !== flow.id ||
        !flow.schedules.some(
          (schedule) =>
            schedule.id === history.scheduleId &&
            (history.status === "resolved"
              ? schedule.resolvedPositions
              : schedule.deletedPositions
            ).includes(history.position),
        ))
    )
      return false;
    const transactions = value.entities
      .filter((entry) => entry.kind === "transaction")
      .map((entry) => entry.entity);
    if (
      transactions.some(
        (transaction) =>
          transaction.flowId !== flow.id ||
          !flow.schedules.some(
            (schedule) => schedule.id === transaction.scheduleId,
          ),
      )
    )
      return false;
    if (history !== undefined)
      return (
        transactions.length === history.transactionIds.length &&
        transactions.every(
          (transaction) =>
            transaction.historyId === history.id &&
            transaction.scheduleId === history.scheduleId &&
            transaction.position === history.position &&
            history.transactionIds.includes(transaction.id),
        )
      );
    return transactions.every(
      (transaction) =>
        transaction.historyId === null &&
        flow.schedules.some(
          (schedule) =>
            schedule.id === transaction.scheduleId &&
            !schedule.resolvedPositions.includes(transaction.position) &&
            !schedule.deletedPositions.includes(transaction.position),
        ) &&
        transaction.scheduleId === transactions[0]!.scheduleId &&
        transaction.position === transactions[0]!.position,
    );
  });
export type ResolutionCommand = z.infer<typeof resolutionCommandSchema>;
export type ResolutionMutationResult = z.infer<
  typeof resolutionMutationResultSchema
>;

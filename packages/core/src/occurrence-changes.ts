import { z } from "zod";
import { accountEntitySchema } from "./accounts.js";
import {
  entityDescriptionSchema,
  entityNameSchema,
  sortRankSchema,
  storedEntityNameSchema,
} from "./entity-fields.js";
import { flowEntitySchema } from "./flows.js";
import {
  dateOnlySchema,
  instantSchema,
  nonnegativeMinorUnitsSchema,
  positionSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";

const fields = {
  name: entityNameSchema,
  description: entityDescriptionSchema,
  accountId: uuidSchema,
  categoryId: uuidSchema,
  transferToAccountId: uuidSchema.nullable(),
  amount: nonnegativeMinorUnitsSchema,
  sortOrder: sortRankSchema,
  status: z.enum(["scheduled", "pending"]),
  payOnDate: dateOnlySchema,
  paidDate: dateOnlySchema.nullable(),
};
function overrideAction<T extends z.ZodType>(value: T) {
  return z.discriminatedUnion("operation", [
    z.strictObject({ operation: z.literal("set"), value }),
    z.strictObject({ operation: z.literal("inherit") }),
  ]);
}
export const occurrencePatchSchema = z
  .strictObject({
    name: overrideAction(fields.name),
    description: overrideAction(fields.description),
    accountId: overrideAction(fields.accountId),
    categoryId: overrideAction(fields.categoryId),
    transferToAccountId: overrideAction(fields.transferToAccountId),
    amount: overrideAction(fields.amount),
    sortOrder: overrideAction(fields.sortOrder),
    status: overrideAction(fields.status),
    payOnDate: overrideAction(fields.payOnDate),
    paidDate: overrideAction(fields.paidDate),
  })
  .partial()
  .refine((value) => Object.values(value).some((field) => field !== undefined));
const target = {
  requestId: uuidSchema,
  budgetId: uuidSchema,
  flowId: uuidSchema,
  scheduleId: uuidSchema,
  position: positionSchema,
  expectedFlowVersion: versionSchema,
};
export const occurrenceCommandSchema = z.discriminatedUnion("command", [
  z.strictObject({
    command: z.literal("occurrence.update"),
    ...target,
    expectedVersion: versionSchema.nullable(),
    patch: occurrencePatchSchema,
  }),
  z.strictObject({
    command: z.literal("occurrence.reset"),
    ...target,
    expectedVersion: versionSchema,
  }),
]);
export const occurrenceChangeEntitySchema = z.strictObject({
  ...z.strictObject(fields).partial().shape,
  name: storedEntityNameSchema.optional(),
  id: uuidSchema,
  budgetId: uuidSchema,
  flowId: uuidSchema,
  scheduleId: uuidSchema,
  position: positionSchema,
  createdAt: instantSchema,
  updatedAt: instantSchema,
  version: versionSchema,
});
export const occurrenceMutationResultSchema = z
  .strictObject({
    requestId: uuidSchema,
    scopeRevision: positionSchema,
    entities: z
      .array(
        z.discriminatedUnion("kind", [
          z.strictObject({ kind: z.literal("flow"), entity: flowEntitySchema }),
          z.strictObject({
            kind: z.literal("occurrence-change"),
            entity: occurrenceChangeEntitySchema,
          }),
          z.strictObject({
            kind: z.literal("account"),
            entity: accountEntitySchema,
          }),
        ]),
      )
      .min(1)
      .max(6),
    deleted: z
      .array(
        z.strictObject({
          kind: z.literal("occurrence-change"),
          id: uuidSchema,
          version: versionSchema,
        }),
      )
      .max(1),
  })
  .refine((value) => {
    const flows = value.entities.filter((entry) => entry.kind === "flow");
    const changes = value.entities.filter(
      (entry) => entry.kind === "occurrence-change",
    );
    const flow = flows[0]?.entity;
    if (
      flow === undefined ||
      flows.length !== 1 ||
      changes.length + value.deleted.length !== 1
    )
      return false;
    const keys = value.entities.map(
      (entry) => `${entry.kind}:${entry.entity.id}`,
    );
    if (
      value.entities.filter((entry) => entry.kind === "account").length > 4 ||
      new Set(keys).size !== keys.length ||
      value.entities.some((entry) => entry.entity.budgetId !== flow.budgetId)
    )
      return false;
    return changes.every(
      ({ entity }) =>
        entity.flowId === flow.id &&
        flow.schedules.some((schedule) => schedule.id === entity.scheduleId),
    );
  });
export type OccurrenceCommand = z.infer<typeof occurrenceCommandSchema>;
export type OccurrenceChangeEntity = z.infer<
  typeof occurrenceChangeEntitySchema
>;
export type OccurrenceMutationResult = z.infer<
  typeof occurrenceMutationResultSchema
>;

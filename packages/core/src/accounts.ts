import { z } from "zod";
import {
  databaseTextSchema,
  entityDescriptionSchema,
  entityNameSchema,
  sortRankSchema,
  storedEntityNameSchema,
} from "./entity-fields.js";
import {
  countSchema,
  instantSchema,
  minorUnitsSchema,
  positionSchema,
  sumMinorUnits,
  uuidSchema,
  versionSchema,
} from "./primitives.js";
import { accountSnapshotSchema } from "./history.js";

const accountType = accountSnapshotSchema.shape.type;
const writable = {
  name: entityNameSchema,
  description: entityDescriptionSchema,
  iconName: databaseTextSchema.nullable(),
  type: accountType,
  sortOrder: sortRankSchema,
};
export const accountEntitySchema = z.strictObject({
  id: uuidSchema,
  budgetId: uuidSchema,
  ...writable,
  name: storedEntityNameSchema,
  balance: minorUnitsSchema,
  bankAccountId: uuidSchema.nullable(),
  lastModifiedBy: uuidSchema.nullable(),
  createdAt: instantSchema,
  updatedAt: instantSchema,
  version: versionSchema,
});
/** A committed account update may carry its locked pre-write balance; old receipts omit it. */
export const accountMutationEntrySchema = z.strictObject({
  kind: z.literal("account"),
  entity: accountEntitySchema,
  balanceBefore: minorUnitsSchema.optional(),
});
const target = {
  requestId: uuidSchema,
  budgetId: uuidSchema,
  accountId: uuidSchema,
  expectedVersion: versionSchema,
};
export const accountEditorInputSchema = z
  .strictObject({ ...writable, balance: minorUnitsSchema })
  .omit({ sortOrder: true });
export type AccountEditorInput = z.infer<typeof accountEditorInputSchema>;
export const accountOrderSchema = z
  .array(
    z.strictObject({ accountId: uuidSchema, expectedVersion: versionSchema }),
  )
  .min(1)
  .refine(
    (order) =>
      new Set(order.map((entry) => entry.accountId)).size === order.length,
  );
export type AccountOrder = z.infer<typeof accountOrderSchema>;
export const accountCommandSchema = z.discriminatedUnion("command", [
  z
    .strictObject({
      command: z.literal("account.delete"),
      ...target,
      expectedScopeRevision: countSchema,
      replacement: z
        .strictObject({ accountId: uuidSchema, expectedVersion: versionSchema })
        .nullable(),
    })
    .refine((value) => value.replacement?.accountId !== value.accountId),
  z.strictObject({
    command: z.literal("account.reorder"),
    requestId: uuidSchema,
    budgetId: uuidSchema,
    order: accountOrderSchema,
  }),
  z.strictObject({
    command: z.literal("account.create"),
    requestId: uuidSchema,
    budgetId: uuidSchema,
    input: z.strictObject({
      ...writable,
      balance: minorUnitsSchema,
      description: entityDescriptionSchema.default(null),
      iconName: writable.iconName.default(null),
      type: accountType.default("checking"),
      sortOrder: sortRankSchema.optional(),
    }),
  }),
  z.strictObject({
    command: z.literal("account.update"),
    ...target,
    patch: z
      .strictObject(writable)
      .partial()
      .refine((value) =>
        Object.values(value).some((field) => field !== undefined),
      ),
  }),
  z.strictObject({
    command: z.literal("account.edit"),
    ...target,
    input: accountEditorInputSchema,
  }),
  z.strictObject({
    command: z.literal("account.adjustBalance"),
    ...target,
    input: z.strictObject({ balance: minorUnitsSchema }),
  }),
]);
export const accountMutationResultSchema = z
  .strictObject({
    requestId: uuidSchema,
    entities: z
      .array(accountMutationEntrySchema)
      .refine(
        (entries) =>
          new Set(entries.map(({ entity }) => entity.id)).size ===
          entries.length,
      ),
    deleted: z
      .array(
        z.strictObject({
          kind: z.literal("account"),
          id: uuidSchema,
          budgetId: uuidSchema,
          version: versionSchema,
          bankAccountId: uuidSchema.nullable(),
        }),
      )
      .max(1),
    scopeRevision: positionSchema,
  })
  .refine((result) => {
    const removed = result.deleted[0];
    return removed
      ? result.entities.length <= 1 &&
          result.entities.every(
            ({ entity }) =>
              entity.id !== removed.id && entity.budgetId === removed.budgetId,
          )
      : result.entities.length > 0;
  });
export const accountTotalsSchema = z.strictObject({
  checking: minorUnitsSchema,
  savings: minorUnitsSchema,
  total: minorUnitsSchema,
});
const totalInput = z.array(
  z.strictObject({ type: accountType, balance: minorUnitsSchema }),
);
export type AccountTotals = z.infer<typeof accountTotalsSchema>;
export function calculateAccountTotals(
  input: z.infer<typeof totalInput>,
): AccountTotals {
  const accounts = totalInput.parse(input);
  return {
    checking: sumMinorUnits(
      accounts
        .filter((account) => account.type === "checking")
        .map((account) => account.balance),
    ),
    savings: sumMinorUnits(
      accounts
        .filter((account) => account.type === "savings")
        .map((account) => account.balance),
    ),
    total: sumMinorUnits(accounts.map((account) => account.balance)),
  };
}
export type AccountEntity = z.infer<typeof accountEntitySchema>;
export type AccountCommand = z.infer<typeof accountCommandSchema>;
export type AccountMutationResult = z.infer<typeof accountMutationResultSchema>;

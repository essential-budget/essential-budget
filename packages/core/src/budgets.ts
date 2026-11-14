import { z } from "zod";
import { budgetDisposalReviewSchema } from "./budget-deletion.js";
import { entityNameSchema, storedEntityNameSchema } from "./entity-fields.js";
import { languageSchema } from "./localization.js";
import {
  currencySchema,
  dateOnlySchema,
  countSchema,
  instantSchema,
  positionSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";

/** Names count Unicode characters, matching PostgreSQL character length. */
export const budgetNameSchema = entityNameSchema;
export const budgetSharingModeSchema = z.enum(["personal", "shared"]);
export const budgetPermissionSchema = z.enum(["view", "edit", "owner"]);
export const budgetEntitySchema = z.strictObject({
  id: uuidSchema,
  name: storedEntityNameSchema,
  currency: currencySchema,
  receiptsFirst: z.boolean(),
  shareDetailsVisibleToAll: z.boolean(),
  sharingMode: budgetSharingModeSchema,
  isAiGenerated: z.boolean(),
  themeId: uuidSchema.nullable(),
  iconSetId: uuidSchema.nullable(),
  permission: budgetPermissionSchema,
  createdAt: instantSchema,
  updatedAt: instantSchema,
  version: versionSchema,
});

const writable = {
  name: budgetNameSchema,
  currency: currencySchema,
  receiptsFirst: z.boolean(),
  shareDetailsVisibleToAll: z.boolean(),
};
const createInput = z.strictObject({
  ...writable,
  receiptsFirst: writable.receiptsFirst.default(false),
  shareDetailsVisibleToAll: writable.shareDetailsVisibleToAll.default(false),
});
const patch = z
  .strictObject(writable)
  .partial()
  .refine((value) => Object.values(value).some((field) => field !== undefined));
const target = {
  requestId: uuidSchema,
  budgetId: uuidSchema,
  expectedVersion: versionSchema,
};
export const budgetCommandSchema = z.discriminatedUnion("command", [
  z.strictObject({
    command: z.literal("budget.create"),
    requestId: uuidSchema,
    input: createInput,
  }),
  z.strictObject({
    command: z.literal("budget.sample"),
    requestId: uuidSchema,
    input: z.strictObject({
      name: budgetNameSchema,
      currency: currencySchema,
      language: languageSchema,
      // Annual examples need a representable December occurrence on or after this date.
      startDate: dateOnlySchema.refine((value) => value <= "9999-12-01"),
    }),
  }),
  z.strictObject({ command: z.literal("budget.update"), ...target, patch }),
  z.strictObject({
    command: z.literal("budget.delete"),
    ...target,
    review: budgetDisposalReviewSchema.optional(),
  }),
]);

export const budgetMutationResultSchema = z
  .strictObject({
    requestId: uuidSchema,
    entities: z
      .array(
        z.strictObject({
          kind: z.literal("budget"),
          // Old committed receipts remain exact and contain no grouping field.
          // Consumers must refresh missing details, never infer current grouping.
          entity: z.union([
            budgetEntitySchema,
            budgetEntitySchema.omit({ sharingMode: true }),
          ]),
        }),
      )
      .max(1),
    deleted: z
      .array(
        z.strictObject({
          kind: z.literal("budget"),
          id: uuidSchema,
          version: versionSchema,
        }),
      )
      .max(1),
    scopeRevision: positionSchema,
  })
  .refine((value) => value.entities.length + value.deleted.length === 1);

export type BudgetEntity = z.infer<typeof budgetEntitySchema>;
export type BudgetCommand = z.infer<typeof budgetCommandSchema>;
export type BudgetMutationResult = z.infer<typeof budgetMutationResultSchema>;

/** Full authorized collection at one personal-scope revision. */
export const budgetListResultSchema = z.strictObject({
  scopeRevision: countSchema,
  budgets: z
    .array(budgetEntitySchema)
    .refine(
      (values) =>
        new Set(values.map((value) => value.id)).size === values.length,
    ),
});
export type BudgetListResult = z.infer<typeof budgetListResultSchema>;

/** Bind a committed response to the requested action, target and next version. */
export function matchesBudgetReceipt(
  commandInput: unknown,
  resultInput: unknown,
): boolean {
  const command = budgetCommandSchema.safeParse(commandInput);
  const result = budgetMutationResultSchema.safeParse(resultInput);
  if (
    !command.success ||
    !result.success ||
    command.data.requestId !== result.data.requestId
  )
    return false;
  if (command.data.command === "budget.create")
    return (
      result.data.entities[0]?.entity.version === 1 &&
      result.data.entities[0].entity.permission === "owner"
    );
  if (command.data.command === "budget.sample") {
    const created = result.data.entities[0]?.entity;
    return (
      created?.version === 1 &&
      created.permission === "owner" &&
      created.name === command.data.input.name &&
      created.currency === command.data.input.currency
    );
  }
  if (command.data.expectedVersion === Number.MAX_SAFE_INTEGER) return false;
  const version = command.data.expectedVersion + 1;
  if (command.data.command === "budget.delete")
    return (
      result.data.deleted[0]?.id === command.data.budgetId &&
      result.data.deleted[0].version === version
    );
  return (
    result.data.entities[0]?.entity.id === command.data.budgetId &&
    result.data.entities[0].entity.version === version
  );
}

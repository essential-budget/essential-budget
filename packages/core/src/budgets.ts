import { z } from "zod";
import {
  currencySchema,
  instantSchema,
  positionSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";

const normalizedName = z
  .string()
  .min(1)
  .refine(
    (value) =>
      [...value].length <= 200 &&
      value === value.trim() &&
      !value.includes("\0") &&
      !/\p{Surrogate}/u.test(value),
  );
/** Names count Unicode characters, matching PostgreSQL character length. */
export const budgetNameSchema = z.string().trim().pipe(normalizedName);
export const budgetPermissionSchema = z.enum(["view", "edit", "owner"]);
export const budgetEntitySchema = z.strictObject({
  id: uuidSchema,
  name: normalizedName,
  currency: currencySchema,
  receiptsFirst: z.boolean(),
  shareDetailsVisibleToAll: z.boolean(),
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
  z.strictObject({ command: z.literal("budget.update"), ...target, patch }),
  z.strictObject({ command: z.literal("budget.delete"), ...target }),
]);

export const budgetMutationResultSchema = z
  .strictObject({
    requestId: uuidSchema,
    entities: z
      .array(
        z.strictObject({
          kind: z.literal("budget"),
          entity: budgetEntitySchema,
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

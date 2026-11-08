import { z } from "zod";
import { categoryEntitySchema } from "./categories.js";
import { countSchema, uuidSchema } from "./primitives.js";

export const categoryDeletionRequestSchema = z.strictObject({
  budgetId: uuidSchema,
  categoryId: uuidSchema,
});
export const categoryDeletionImpactSchema = z
  .strictObject({
    budgetId: uuidSchema,
    permission: z.enum(["owner", "edit"]),
    scopeRevision: countSchema,
    category: categoryEntitySchema,
    affected: z.strictObject({
      subcategories: countSchema,
      flows: countSchema,
      occurrenceChanges: countSchema,
      history: countSchema,
    }),
    replacements: z.array(categoryEntitySchema),
  })
  .refine(
    (value) =>
      value.category.budgetId === value.budgetId &&
      value.replacements.every(
        (category) =>
          category.budgetId === value.budgetId &&
          category.id !== value.category.id &&
          category.parentId !== value.category.id &&
          category.type === value.category.type,
      ) &&
      new Set(value.replacements.map((category) => category.id)).size ===
        value.replacements.length,
  );
export type CategoryDeletionImpact = z.infer<
  typeof categoryDeletionImpactSchema
>;

/** A complete impact snapshot describes current references, never write authority. */
export function matchesCategoryDeletionImpact(
  request: unknown,
  result: unknown,
): boolean {
  const expected = categoryDeletionRequestSchema.safeParse(request);
  const actual = categoryDeletionImpactSchema.safeParse(result);
  return (
    expected.success &&
    actual.success &&
    expected.data.budgetId === actual.data.budgetId &&
    expected.data.categoryId === actual.data.category.id
  );
}

import {
  categoryCommandSchema,
  categoryMutationResultSchema,
} from "./categories.js";

/** Bind one committed category to its normalized fields, scope and reviewed version. */
export function matchesCategoryReceipt(
  commandInput: unknown,
  resultInput: unknown,
): boolean {
  const command = categoryCommandSchema.safeParse(commandInput);
  const result = categoryMutationResultSchema.safeParse(resultInput);
  if (
    !command.success ||
    !result.success ||
    command.data.requestId !== result.data.requestId
  )
    return false;
  const requested = command.data;
  const entity = result.data.entities[0]!.entity;
  if (entity.budgetId !== requested.budgetId) return false;
  if (requested.command === "category.create") {
    return (
      entity.version === 1 &&
      Object.entries(requested.input).every(
        ([key, value]) =>
          value === undefined ||
          entity[key as keyof typeof requested.input] === value,
      )
    );
  }
  return (
    requested.expectedVersion < Number.MAX_SAFE_INTEGER &&
    entity.id === requested.categoryId &&
    entity.version === requested.expectedVersion + 1 &&
    Object.entries(requested.patch).every(
      ([key, value]) =>
        value === undefined ||
        entity[key as keyof typeof requested.patch] === value,
    )
  );
}

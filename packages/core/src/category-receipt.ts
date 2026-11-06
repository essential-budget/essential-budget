import {
  categoryCommandSchema,
  categoryMutationResultSchema,
} from "./categories.js";

/** Bind committed categories to normalized fields, exact scope and reviewed versions. */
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
  if (requested.command === "category.delete") {
    const removed = result.data.deleted[0];
    return (
      removed !== undefined &&
      requested.expectedVersion < Number.MAX_SAFE_INTEGER &&
      requested.expectedScopeRevision < Number.MAX_SAFE_INTEGER &&
      removed.budgetId === requested.budgetId &&
      removed.id === requested.categoryId &&
      removed.version === requested.expectedVersion + 1 &&
      result.data.scopeRevision === requested.expectedScopeRevision + 1
    );
  }
  if (result.data.deleted.length !== 0) return false;
  const entity = result.data.entities[0]!.entity;
  if (entity.budgetId !== requested.budgetId) return false;
  if (requested.command === "category.reorder") {
    const entities = new Map(
      result.data.entities.map(({ entity }) => [entity.id, entity]),
    );
    return (
      entities.size === requested.order.length &&
      requested.order.every((entry, index) => {
        const saved = entities.get(entry.categoryId);
        return (
          entry.expectedVersion < Number.MAX_SAFE_INTEGER &&
          saved?.version === entry.expectedVersion + 1 &&
          saved.type === requested.type &&
          saved.parentId === entry.parentId &&
          saved.sortOrder === String(index + 1)
        );
      })
    );
  }
  if (requested.command === "category.edit") {
    const entities = new Map(
      result.data.entities.map(({ entity }) => [entity.id, entity]),
    );
    const root = entities.get(requested.categoryId);
    if (
      !root ||
      requested.expectedVersion === Number.MAX_SAFE_INTEGER ||
      root.version !== requested.expectedVersion + 1 ||
      entities.size !== requested.children.length + 1 ||
      !Object.entries(requested.input).every(
        ([key, value]) => root[key as keyof typeof requested.input] === value,
      )
    )
      return false;
    return requested.children.every((child) => {
      const saved = entities.get(child.categoryId);
      return (
        child.expectedVersion < Number.MAX_SAFE_INTEGER &&
        saved?.version === child.expectedVersion + 1 &&
        saved.parentId === requested.categoryId &&
        saved.type === requested.input.type
      );
    });
  }
  if (result.data.entities.length !== 1) return false;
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

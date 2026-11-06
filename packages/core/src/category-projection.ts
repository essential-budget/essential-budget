import type { CategoryEntity, CategoryOrder } from "./categories.js";
import { moveCategoryOrder } from "./category-order.js";

export interface CategoryProjection {
  readonly depth: number;
  readonly parentId: string | null;
  readonly order: CategoryOrder;
}

/** Project the retained flattened tree gesture into one complete reviewed move. */
export function projectCategoryOrder(
  rows: readonly Readonly<CategoryEntity>[],
  visibleIds: readonly string[],
  categoryId: string,
  overId: string,
  horizontalOffset: number,
  indentation = 50,
): CategoryProjection | null {
  if (
    !Number.isFinite(horizontalOffset) ||
    !Number.isFinite(indentation) ||
    indentation <= 0 ||
    new Set(visibleIds).size !== visibleIds.length
  )
    return null;
  const entities = new Map(rows.map((row) => [row.id, row]));
  const source = entities.get(categoryId),
    over = entities.get(overId);
  if (
    !source ||
    !over ||
    source.type !== over.type ||
    source.budgetId !== over.budgetId ||
    visibleIds.some((id) => !entities.has(id))
  )
    return null;
  const visible = visibleIds
    .map((id) => entities.get(id)!)
    .filter((row) => row.parentId !== categoryId);
  const from = visible.findIndex((row) => row.id === categoryId),
    to = visible.findIndex((row) => row.id === overId);
  if (from < 0 || to < 0) return null;
  visible.splice(from, 1);
  visible.splice(to, 0, source);
  const previous = visible[to - 1],
    next = visible[to + 1];
  const maxDepth = previous ? 1 : 0,
    minDepth = next && next.parentId !== null ? 1 : 0;
  if (minDepth > maxDepth) return null;
  const requested =
    (source.parentId === null ? 0 : 1) +
    Math.round(horizontalOffset / indentation);
  const depth = Math.max(minDepth, Math.min(maxDepth, requested));
  const parentId = depth === 0 ? null : (previous!.parentId ?? previous!.id);
  if (parentId !== null && rows.some((row) => row.parentId === categoryId))
    return null;
  const peers = (row: Readonly<CategoryEntity>) =>
    row.budgetId === source.budgetId &&
    row.type === source.type &&
    row.parentId === parentId;
  const before = visible.slice(0, to).filter(peers).at(-1),
    after = visible.slice(to + 1).find(peers);
  const target = from < to ? (before ?? after) : (after ?? before);
  const order = moveCategoryOrder(
    rows,
    categoryId,
    parentId,
    target?.id ?? null,
    target === before,
  );
  return order ? { depth, parentId, order } : null;
}

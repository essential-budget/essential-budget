import {
  categoryOrderSchema,
  type CategoryEntity,
  type CategoryOrder,
} from "./categories.js";
import { categoryTree } from "./category-tree.js";

/** Move one category relative to a visible peer while retaining the complete hidden tree. */
export function moveCategoryOrder(
  rows: readonly Readonly<CategoryEntity>[],
  categoryId: string,
  parentId: string | null,
  targetId: string | null,
  after: boolean,
): CategoryOrder | null {
  const source = rows.find((row) => row.id === categoryId);
  if (!source || targetId === categoryId || parentId === categoryId)
    return null;
  const peers = rows.filter(
    (row) => row.budgetId === source.budgetId && row.type === source.type,
  );
  const entities = new Map(peers.map((row) => [row.id, row]));
  const tree = categoryTree(
    peers.map((row) => ({ ...row, pending: null })),
    "",
  );
  const groups = new Map<string | null, string[]>([
    [null, tree.items.map(({ row }) => row.id)],
  ]);
  for (const item of tree.items)
    groups.set(
      item.row.id,
      item.children.map((child) => child.id),
    );
  const oldSiblings = groups.get(source.parentId),
    nextSiblings = groups.get(parentId);
  if (
    !oldSiblings ||
    !nextSiblings ||
    (parentId !== null && (groups.get(source.id)?.length ?? 0) > 0)
  )
    return null;
  const from = oldSiblings.indexOf(source.id);
  if (targetId !== null && !nextSiblings.includes(targetId)) return null;
  oldSiblings.splice(from, 1);
  const destination =
    targetId === null
      ? nextSiblings.length
      : nextSiblings.indexOf(targetId) + (after ? 1 : 0);
  nextSiblings.splice(destination, 0, source.id);
  if (parentId === null && !groups.has(source.id)) groups.set(source.id, []);
  const entry = (id: string, parentId: string | null) => ({
    categoryId: id,
    expectedVersion: entities.get(id)!.version,
    parentId,
  });
  const order = groups
    .get(null)!
    .flatMap((root) => [
      entry(root, null),
      ...groups.get(root)!.map((child) => entry(child, root)),
    ]);
  if (order.length !== peers.length) return null;
  const prior = tree.items.flatMap(({ row, children }) => [
    entry(row.id, null),
    ...children.map((child) => entry(child.id, row.id)),
  ]);
  if (JSON.stringify(order) === JSON.stringify(prior)) return null;
  const parsed = categoryOrderSchema.safeParse(order);
  return parsed.success ? parsed.data : null;
}

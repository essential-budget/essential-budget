import type { CategoryViewRow } from "./category-state.js";
import { compareSortRanks } from "./order.js";

export interface CategoryTreeItem {
  readonly row: CategoryViewRow;
  readonly children: readonly CategoryViewRow[];
}
export interface CategoryTree {
  readonly items: readonly CategoryTreeItem[];
  readonly matched: number;
}

/** The retained search filters names and keeps ancestors of matching children. */
export function categoryTree(
  rows: readonly CategoryViewRow[],
  query: string,
): CategoryTree {
  const needle = query.toLowerCase();
  const searching = Boolean(needle.trim());
  const ordered = [...rows].sort((a, b) =>
    a.sortOrder === null
      ? b.sortOrder === null
        ? a.id.localeCompare(b.id)
        : 1
      : b.sortOrder === null
        ? -1
        : compareSortRanks(a.sortOrder, b.sortOrder) ||
          a.id.localeCompare(b.id),
  );
  const matches = new Set(
    ordered
      .filter((row) => !searching || row.name.toLowerCase().includes(needle))
      .map((row) => row.id),
  );
  const children = new Map<string, CategoryViewRow[]>();
  for (const row of ordered) {
    if (row.parentId === null || !matches.has(row.id)) continue;
    const key = row.budgetId + "\0" + row.parentId;
    const siblings = children.get(key);
    if (siblings) siblings.push(row);
    else children.set(key, [row]);
  }
  return {
    matched: searching ? matches.size : 0,
    items: ordered
      .filter((row) => row.parentId === null)
      .map((row) => ({
        row,
        children: children.get(row.budgetId + "\0" + row.id) ?? [],
      }))
      .filter((item) => matches.has(item.row.id) || item.children.length > 0),
  };
}

/** Shared retained name search for parent choices. */
export function filterCategoryNames<T extends { readonly name: string }>(
  rows: readonly T[],
  query: string,
): readonly T[] {
  const needle = query.toLowerCase();
  return needle.trim()
    ? rows.filter((row) => row.name.toLowerCase().includes(needle))
    : rows;
}

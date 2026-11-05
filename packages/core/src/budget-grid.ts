import type { BudgetEntity } from "./budgets.js";
import type { BudgetViewRow } from "./budget-optimism.js";

export type BudgetGridGroup = "personal" | "shared" | "unconfirmed";
export type BudgetGridRow =
  | { id: string; header: true; group: BudgetGridGroup; count: number }
  | {
      id: string;
      header: false;
      group: BudgetGridGroup;
      row: BudgetViewRow;
      detail: Readonly<BudgetEntity> | undefined;
    };

/** Group only by confirmed stored sharing state. Missing details never imply private access. */
export function groupBudgetGridRows(
  rows: readonly BudgetViewRow[],
  details: Readonly<Record<string, Readonly<BudgetEntity>>>,
  order: readonly string[],
): BudgetGridRow[] {
  const positions = new Map(order.map((id, index) => [id, index]));
  const groups: Record<BudgetGridGroup, BudgetGridRow[]> = {
    personal: [],
    shared: [],
    unconfirmed: [],
  };
  const sorted = [...rows].sort(
    (a, b) =>
      (positions.get(a.id) ?? order.length) -
      (positions.get(b.id) ?? order.length),
  );
  for (const row of sorted) {
    const detail = details[row.id];
    const group = detail?.sharingMode ?? "unconfirmed";
    groups[group].push({ id: row.id, header: false, group, row, detail });
  }
  const result: BudgetGridRow[] = [];
  for (const group of ["personal", "shared", "unconfirmed"] as const) {
    const items = groups[group];
    if (items.length)
      result.push(
        { id: `header-${group}`, header: true, group, count: items.length },
        ...items,
      );
  }
  return result;
}

/** Reorder one saved group while retaining every other group's relative and global slots. */
export function reorderBudgetGridRows(
  rows: readonly BudgetGridRow[],
  order: readonly string[],
  draggedId: string,
  targetIndex: number,
): string[] | null {
  const dragged = rows.find((row) => row.id === draggedId);
  const target = rows[targetIndex];
  if (
    !dragged ||
    dragged.header ||
    dragged.row.pending ||
    dragged.group === "unconfirmed" ||
    !target ||
    target.group !== dragged.group
  )
    return null;
  const members = rows
    .filter((row) => !row.header && row.group === dragged.group)
    .map((row) => row.id);
  const position = rows
    .slice(0, targetIndex)
    .filter((row) => !row.header && row.group === dragged.group).length;
  const remaining = members.filter((id) => id !== draggedId);
  remaining.splice(Math.min(position, remaining.length), 0, draggedId);
  const included = new Set(members);
  // A stale navigation read cannot drop newly created budgets or reintroduce revoked ones.
  const visible = rows.filter((row) => !row.header).map((row) => row.id);
  if (
    order.length !== visible.length ||
    new Set(order).size !== visible.length ||
    order.some((id) => !visible.includes(id))
  )
    return null;
  let index = 0;
  const next = order.map((id) => (included.has(id) ? remaining[index++]! : id));
  return next.every((id, i) => id === order[i]) ? null : next;
}

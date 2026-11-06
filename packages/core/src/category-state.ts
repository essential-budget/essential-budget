import {
  categoryMutationResultSchema,
  type CategoryCommand,
  type CategoryEntity,
} from "./categories.js";
import { categoryListResultSchema } from "./budget-contents.js";
import type { CategoryListResult } from "./budget-contents.js";
import { DomainError } from "./primitives.js";
import { compareSortRanks } from "./order.js";

export interface CategoryRecords {
  readonly budgetId: string;
  readonly permission: CategoryListResult["permission"] | null;
  readonly scopeRevision: number;
  readonly readRevision: number;
  readonly rows: readonly Readonly<CategoryEntity>[];
  readonly tombstones: Readonly<Record<string, number>>;
}
export type CategoryPending = Readonly<{
  command: CategoryCommand;
  status: "saving" | "uncertain";
}>;
export type CategoryViewRow = Readonly<
  Pick<
    CategoryEntity,
    "budgetId" | "name" | "description" | "iconName" | "type" | "parentId"
  > & {
    id: string;
    sortOrder: string | null;
    version: number | null;
    pending: CategoryPending["status"] | null;
  }
>;
function freeze(state: CategoryRecords): CategoryRecords {
  return Object.freeze({
    ...state,
    tombstones: Object.freeze({ ...state.tombstones }),
    rows: Object.freeze(
      state.rows
        .map((row) => Object.freeze({ ...row }))
        .sort(
          (a, b) =>
            compareSortRanks(a.sortOrder, b.sortOrder) ||
            a.id.localeCompare(b.id),
        ),
    ),
  });
}
export function initialCategoryRecords(input: unknown): CategoryRecords {
  const { items, ...scope } = categoryListResultSchema.parse(input);
  const byId = new Map(items.map((row) => [row.id, row]));
  if (
    items.some((row) => {
      if (row.parentId === null) return false;
      const parent = byId.get(row.parentId);
      return !parent || parent.parentId !== null || parent.type !== row.type;
    })
  )
    throw new DomainError("invalid_input");
  return freeze({
    ...scope,
    readRevision: scope.scopeRevision,
    rows: items,
    tombstones: {},
  });
}
export function applyCategoryRead(
  state: CategoryRecords,
  input: unknown,
): CategoryRecords {
  const next = initialCategoryRecords(input);
  if (next.budgetId !== state.budgetId) throw new DomainError("invalid_input");
  return next.scopeRevision < state.scopeRevision ? state : next;
}
/** Older replay receipts cannot resurrect categories absent from a newer full read. */
export function applyCategoryReceipt(
  state: CategoryRecords,
  input: unknown,
): CategoryRecords {
  const result = categoryMutationResultSchema.parse(input);
  if (
    result.entities.some(({ entity }) => entity.budgetId !== state.budgetId) ||
    result.deleted.some((entity) => entity.budgetId !== state.budgetId)
  )
    throw new DomainError("invalid_input");
  if (state.permission === null || result.scopeRevision <= state.readRevision)
    return state;
  const rows = new Map(state.rows.map((row) => [row.id, row]));
  const tombstones = { ...state.tombstones };
  let changed = false;
  for (const { entity } of result.entities) {
    if (
      entity.version <=
      Math.max(rows.get(entity.id)?.version ?? 0, tombstones[entity.id] ?? 0)
    )
      continue;
    rows.set(entity.id, entity);
    changed = true;
  }
  for (const removed of result.deleted) {
    if (
      removed.version <=
      Math.max(rows.get(removed.id)?.version ?? 0, tombstones[removed.id] ?? 0)
    )
      continue;
    rows.delete(removed.id);
    tombstones[removed.id] = removed.version;
    changed = true;
  }
  if (!changed) return state;
  return freeze({
    ...state,
    scopeRevision: Math.max(state.scopeRevision, result.scopeRevision),
    rows: [...rows.values()],
    tombstones,
  });
}
export function revokeCategoryRecords(state: CategoryRecords): CategoryRecords {
  return freeze({ ...state, permission: null, rows: [], tombstones: {} });
}
export function categoryMutationResource(command: CategoryCommand): string {
  if (command.command === "category.reorder")
    return `order:${command.budgetId}:${command.type}`;
  return command.command === "category.create"
    ? `create:${command.requestId}`
    : command.categoryId;
}
/** Tree ordering and parent type changes own their affected collection until confirmed. */
export function categoryMutationsOverlap(
  left: CategoryCommand,
  right: CategoryCommand,
): boolean {
  if (left.budgetId !== right.budgetId) return false;
  if (
    left.command === "category.delete" ||
    right.command === "category.delete" ||
    left.command === "category.reorder" ||
    right.command === "category.reorder"
  )
    return true;
  const resources = (command: CategoryCommand) => [
    categoryMutationResource(command),
    ...(command.command === "category.edit"
      ? command.children.map((child) => child.categoryId)
      : []),
  ];
  const requested = new Set(resources(right));
  return resources(left).some((resource) => requested.has(resource));
}
/** Pending drafts are presentation only; creates have no invented committed version. */
export function optimisticCategoryRows(
  state: CategoryRecords,
  pending: readonly CategoryPending[],
): readonly CategoryViewRow[] {
  const rows = new Map<string, CategoryViewRow>(
    state.rows.map((row) => [row.id, { ...row, pending: null }]),
  );
  if (state.permission === "owner" || state.permission === "edit") {
    for (const { command, status } of pending) {
      if (command.budgetId !== state.budgetId) continue;
      if (command.command === "category.delete") {
        rows.delete(command.categoryId);
      } else if (command.command === "category.reorder") {
        command.order.forEach((entry, index) => {
          const current = rows.get(entry.categoryId);
          if (current)
            rows.set(current.id, {
              ...current,
              parentId: entry.parentId,
              sortOrder: String(index + 1),
              pending: status,
            });
        });
      } else if (command.command === "category.create") {
        const id = `pending:${command.requestId}`;
        rows.set(id, {
          ...command.input,
          id,
          budgetId: state.budgetId,
          sortOrder: command.input.sortOrder ?? null,
          version: null,
          pending: status,
        });
      } else {
        const row = rows.get(command.categoryId);
        if (row) {
          rows.set(row.id, {
            ...row,
            ...Object.fromEntries(
              Object.entries(
                command.command === "category.edit"
                  ? command.input
                  : command.patch,
              ).filter(([, value]) => value !== undefined),
            ),
            pending: status,
          });
          if (command.command === "category.edit") {
            for (const child of command.children) {
              const current = rows.get(child.categoryId);
              if (current)
                rows.set(current.id, {
                  ...current,
                  type: command.input.type,
                  pending: status,
                });
            }
          }
        }
      }
    }
  }
  return Object.freeze(
    [...rows.values()]
      .sort((a, b) =>
        a.sortOrder === null
          ? b.sortOrder === null
            ? a.id.localeCompare(b.id)
            : 1
          : b.sortOrder === null
            ? -1
            : compareSortRanks(a.sortOrder, b.sortOrder) ||
              a.id.localeCompare(b.id),
      )
      .map((row) => Object.freeze(row)),
  );
}

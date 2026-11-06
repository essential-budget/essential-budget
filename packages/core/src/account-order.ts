import {
  accountOrderSchema,
  type AccountEntity,
  type AccountOrder,
} from "./accounts.js";

/** A filtered drop targets its visible neighbor inside the complete committed order. */
export function moveAccountOrder(
  rows: readonly Readonly<AccountEntity>[],
  visibleIds: readonly string[],
  draggedId: string,
  toIndex: number,
): AccountOrder | null {
  const from = visibleIds.indexOf(draggedId);
  if (
    !Number.isInteger(toIndex) ||
    toIndex < 0 ||
    toIndex >= visibleIds.length ||
    from < 0 ||
    from === toIndex ||
    new Set(visibleIds).size !== visibleIds.length
  )
    return null;
  const ids = new Set(rows.map((row) => row.id));
  if (visibleIds.some((id) => !ids.has(id))) return null;
  const next = rows.map((row) => ({
    accountId: row.id,
    expectedVersion: row.version,
  }));
  const sourceIndex = next.findIndex((row) => row.accountId === draggedId);
  const [source] = next.splice(sourceIndex, 1);
  const targetIndex = next.findIndex(
    (row) => row.accountId === visibleIds[toIndex],
  );
  next.splice(targetIndex + (from < toIndex ? 1 : 0), 0, source!);
  return accountOrderSchema.parse(next);
}

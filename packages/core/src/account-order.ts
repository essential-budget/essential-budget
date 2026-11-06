import {
  accountOrderSchema,
  type AccountEntity,
  type AccountOrder,
} from "./accounts.js";
import { moveEntityOrder } from "./order.js";

/** Bind the complete filtered move to the versions reviewed by the account editor. */
export function moveAccountOrder(
  rows: readonly Readonly<AccountEntity>[],
  visibleIds: readonly string[],
  draggedId: string,
  toIndex: number,
): AccountOrder | null {
  const next = moveEntityOrder(rows, visibleIds, draggedId, toIndex);
  return next === null
    ? null
    : accountOrderSchema.parse(
        next.map((row) => ({
          accountId: row.id,
          expectedVersion: row.version,
        })),
      );
}

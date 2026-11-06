import { flowOrderSchema, type FlowEntity, type FlowOrder } from "./flows.js";
import { moveEntityOrder } from "./order.js";

/** Bind the complete filtered move to the reviewed flow versions without changing schedules. */
export function moveFlowOrder(
  rows: readonly Readonly<FlowEntity>[],
  visibleIds: readonly string[],
  draggedId: string,
  toIndex: number,
): FlowOrder | null {
  const next = moveEntityOrder(rows, visibleIds, draggedId, toIndex);
  return next === null
    ? null
    : flowOrderSchema.parse(
        next.map((row) => ({ flowId: row.id, expectedVersion: row.version })),
      );
}

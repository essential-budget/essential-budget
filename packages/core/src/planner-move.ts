import { Decimal } from "decimal.js";
import { z } from "zod";
import { sortRankSchema } from "./entity-fields.js";
import {
  generateSortValues,
  compareSortRanks,
  moveEntityOrder,
} from "./order.js";
import { occurrenceSchema, type Occurrence } from "./occurrences.js";
import { dateOnlySchema, DomainError } from "./primitives.js";
import { plannerOccurrenceId, type PlannerViewRow } from "./planner-view.js";

export const plannerMoveTargetSchema = z.strictObject({
  eventId: z.string().min(1),
  payOnDate: dateOnlySchema,
  afterId: z.string().min(1).nullable(),
});
export type PlannerMoveTarget = z.infer<typeof plannerMoveTargetSchema>;
const moveSchema = occurrenceSchema
  .pick({ flowId: true, scheduleId: true, position: true, payOnDate: true })
  .extend({ sortOrder: sortRankSchema });
export type PlannerMove = z.infer<typeof moveSchema>;

/** Translate the retained visible grid drop, including headings, into a dated anchor. */
export function plannerGridMoveTarget(
  rows: readonly PlannerViewRow[],
  draggedId: string,
  toIndex: number,
): PlannerMoveTarget | null {
  const fromIndex = rows.findIndex((row) => row.id === draggedId);
  const moving = rows[fromIndex];
  if (!moving || moving.kind === "header") return null;
  const next = moveEntityOrder(
    rows,
    rows.map((row) => row.id),
    draggedId,
    toIndex,
  );
  if (!next) return null;
  const scan = (start: number, step: -1 | 1) => {
    for (let i = start; i >= 0 && i < next.length; i += step) {
      const row = next[i]!;
      if (row.kind === "occurrence") return row.occurrence;
    }
    return null;
  };
  const direction =
    toIndex < fromIndex
      ? next[toIndex + 1]!.kind === "header"
        ? -1
        : 1
      : next[toIndex - 1]!.kind === "header"
        ? 1
        : -1;
  const neighbor = scan(toIndex + direction, direction);
  const payOnDate = neighbor?.payOnDate ?? moving.occurrence.payOnDate;
  const before = next
    .slice(0, toIndex)
    .findLast(
      (row) =>
        row.kind === "occurrence" && row.occurrence.payOnDate === payOnDate,
    );
  return plannerMoveTargetSchema.parse({
    eventId: draggedId,
    payOnDate,
    afterId: before?.id ?? null,
  });
}

/**
 * Plan against the complete projected visual order, before search filtering.
 * The caller binds resulting date/rank patches to original versions atomically.
 * Original dates, payments and every unrelated customization remain untouched.
 */
export function planPlannerMove(
  input: readonly Occurrence[],
  targetInput: PlannerMoveTarget,
): PlannerMove[] {
  const rows = z.array(occurrenceSchema).parse(input);
  const target = plannerMoveTargetSchema.parse(targetInput);
  const ids = rows.map(plannerOccurrenceId);
  if (new Set(ids).size !== ids.length)
    throw new DomainError("duplicate_identity");
  for (const row of rows) {
    sortRankSchema.parse(row.sortOrder);
    if (row.status !== "scheduled" && row.status !== "pending")
      throw new DomainError("invalid_input");
  }
  const moving = rows.find(
    (row) => plannerOccurrenceId(row) === target.eventId,
  );
  if (!moving) throw new DomainError("missing_reference");
  if (target.afterId === target.eventId) throw new DomainError("invalid_input");
  const peers = rows.filter(
    (row) =>
      row.payOnDate === target.payOnDate &&
      plannerOccurrenceId(row) !== target.eventId,
  );
  const after =
    target.afterId === null
      ? -1
      : peers.findIndex((row) => plannerOccurrenceId(row) === target.afterId);
  if (target.afterId !== null && after < 0)
    throw new DomainError("missing_reference");
  const same = peers.filter((row) => row.direction === moving.direction);
  const insertion = peers
    .slice(0, after + 1)
    .filter((row) => row.direction === moving.direction).length;
  const ordered = [...same];
  ordered.splice(insertion, 0, moving);
  const original = rows.filter(
    (row) =>
      row.payOnDate === target.payOnDate && row.direction === moving.direction,
  );
  if (
    moving.payOnDate === target.payOnDate &&
    ordered.every((row, index) => row === original[index])
  )
    return [];

  const previous = ordered[insertion - 1];
  const next = ordered[insertion + 1];
  const Exact = Decimal.clone({ precision: 200 });
  let rank: string | null = null;
  if (previous && next) {
    if (compareSortRanks(previous.sortOrder, next.sortOrder) < 0) {
      try {
        rank = generateSortValues(1, previous.sortOrder, next.sortOrder)[0]!;
      } catch {
        // Bounded decimal precision may leave no representable rank between peers.
        rank = null;
      }
    }
  } else {
    rank = previous
      ? new Exact(previous.sortOrder).plus(1).toFixed()
      : next
        ? new Exact(next.sortOrder).minus(1).toFixed()
        : "1";
  }
  const changes =
    rank !== null && sortRankSchema.safeParse(rank).success
      ? [{ row: moving, rank }]
      : ordered.map((row, index) => ({ row, rank: String(index + 1) }));
  return changes
    .filter(
      ({ row, rank }) =>
        row.payOnDate !== target.payOnDate ||
        compareSortRanks(row.sortOrder, rank) !== 0,
    )
    .map(({ row, rank }) =>
      moveSchema.parse({
        flowId: row.flowId,
        scheduleId: row.scheduleId,
        position: row.position,
        payOnDate: target.payOnDate,
        sortOrder: rank,
      }),
    );
}

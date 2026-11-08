import { Decimal } from "decimal.js";
import { z } from "zod";
import { decimalStringSchema, DomainError } from "./primitives.js";
import { sortRankSchema } from "./entity-fields.js";

/** Retained date moves place an occurrence one half-step before its first peer. */
export function precedingSortRank(upper: string): string {
  const Exact = Decimal.clone({ precision: 200 });
  const value = new Exact(sortRankSchema.parse(upper)).minus("0.5").toFixed();
  if (!sortRankSchema.safeParse(value).success)
    throw new DomainError("excess_precision");
  return value;
}

export function compareSortRanks(left: string, right: string): number {
  const Exact = Decimal.clone({ precision: 200 });
  return new Exact(decimalStringSchema.parse(left)).cmp(
    decimalStringSchema.parse(right),
  );
}
/** Decimal ranks stay exact on the wire. Rebalance when bounded precision is exhausted. */
export function generateSortValues(
  count: number,
  lower: string,
  upper: string,
): string[] {
  z.number().int().min(1).max(10000).parse(count);
  decimalStringSchema.parse(lower);
  decimalStringSchema.parse(upper);
  const Exact = Decimal.clone({ precision: 200 });
  const start = new Exact(lower);
  const end = new Exact(upper);
  if (start.gte(end)) throw new DomainError("invalid_input");
  const firstWhole = start.floor().plus(1);
  const wholeFits = firstWhole.plus(count - 1).lt(end);
  const step = end.minus(start).div(count + 1);
  const values = Array.from({ length: count }, (_, index) =>
    wholeFits
      ? firstWhole.plus(index).toFixed()
      : start
          .plus(step.times(index + 1))
          .toDecimalPlaces(60)
          .toFixed(),
  );
  let previous = lower;
  for (const value of values) {
    if (
      !decimalStringSchema.safeParse(value).success ||
      compareSortRanks(value, previous) <= 0 ||
      compareSortRanks(value, upper) >= 0
    )
      throw new DomainError("excess_precision");
    previous = value;
  }
  return values;
}

/** A filtered drop moves its target inside the complete order and retains hidden neighbors. */
export function moveEntityOrder<T extends Readonly<{ id: string }>>(
  rows: readonly T[],
  visibleIds: readonly string[],
  draggedId: string,
  toIndex: number,
): T[] | null {
  const from = visibleIds.indexOf(draggedId);
  const ids = new Set(rows.map((row) => row.id));
  if (
    !Number.isInteger(toIndex) ||
    toIndex < 0 ||
    toIndex >= visibleIds.length ||
    from < 0 ||
    from === toIndex ||
    ids.size !== rows.length ||
    new Set(visibleIds).size !== visibleIds.length ||
    visibleIds.some((id) => !ids.has(id))
  )
    return null;
  const next = [...rows];
  const sourceIndex = next.findIndex((row) => row.id === draggedId);
  const [source] = next.splice(sourceIndex, 1);
  const targetIndex = next.findIndex((row) => row.id === visibleIds[toIndex]);
  next.splice(targetIndex + (from < toIndex ? 1 : 0), 0, source!);
  return next;
}

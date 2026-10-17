import { Decimal } from "decimal.js";
import { z } from "zod";
import { decimalStringSchema, DomainError } from "./primitives.js";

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

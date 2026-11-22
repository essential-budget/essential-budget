import type { ReportBalancePeriod } from "@essential-budget/platform";

/** Keep the splitter reachable and retain the saved dimension's 600px ceiling. */
export function reportLegendLimit(
  mobile: boolean,
  width: number,
  height: number,
) {
  return Math.max(0, Math.min(600, mobile ? height / 2 : width - 80));
}
export function reportLegendSize(value: number, limit: number) {
  return Math.max(0, Math.min(limit, value));
}

/** Drawing bounds only; balances and totals remain the shared integer results. */
export function reportBalanceDomain(
  points: ReportBalancePeriod["points"],
): [number, number] {
  let minimum = 0,
    maximum = 0;
  for (const point of points) {
    minimum = Math.min(minimum, point.total);
    maximum = Math.max(maximum, point.total);
    for (const row of point.balances) {
      minimum = Math.min(minimum, row.balance);
      maximum = Math.max(maximum, row.balance);
    }
  }
  return minimum === maximum ? [-1, 1] : [minimum, maximum];
}

/** Retained chart zoom bounds and scroll anchoring use CSS pixels, never money. */
export function reportZoomLevel(value: number) {
  return Math.min(3, Math.max(0.5, value));
}
export function reportZoomScroll(input: {
  left: number;
  top: number;
  x: number;
  y: number;
  before: number;
  after: number;
}) {
  const ratio = input.after / input.before;
  return {
    left: Math.max(0, Math.round((input.left + input.x) * ratio - input.x)),
    top: Math.max(0, Math.round((input.top + input.y) * ratio - input.y)),
  };
}

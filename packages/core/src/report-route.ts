import { uuidSchema } from "./primitives.js";

const reportPathPattern =
  /^\/budgets\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\/reports(?:\/(account-balance|category|unresolved-expenses|cashflow-bars|cashflow-sankey))?\/?$/;
/** Only implemented report pages receive the offline application shell. */
export const reportNavigationPattern = new RegExp(
  reportPathPattern.source.slice(0, -1) + "(?:\\?[^#]*)?$",
);

export function readReportRoute(pathname: string) {
  const match = reportPathPattern.exec(pathname);
  if (!match || !uuidSchema.safeParse(match[1]).success) return null;
  return { budgetId: match[1]!, reportId: match[2] };
}

import { expect, it } from "vitest";
import {
  readReportRoute,
  reportNavigationPattern,
} from "../src/report-route.js";
const budget = "00000000-0000-4000-8000-000000000020";
const path = `/budgets/${budget}/reports`;
it("admits generic and implemented report pages with strict budget and path boundaries", () => {
  expect(readReportRoute(path)).toEqual({
    budgetId: budget,
    reportId: undefined,
  });
  for (const reportId of [
    "account-balance",
    "category",
    "unresolved-expenses",
    "cashflow-bars",
    "cashflow-sankey",
  ]) {
    expect(readReportRoute(`${path}/${reportId}`)).toEqual({
      budgetId: budget,
      reportId,
    });
    expect(readReportRoute(`${path}/${reportId}/`)).toEqual({
      budgetId: budget,
      reportId,
    });
    expect(
      reportNavigationPattern.test(`${path}/${reportId}?synthetic=true`),
    ).toBe(true);
  }
  expect(reportNavigationPattern.test(path + "?synthetic=true")).toBe(true);
  for (const invalid of [
    path + "/unknown",
    path + "/category/file",
    path + "/category#fragment",
    path + "/../api",
    "/api/reports",
    "/archive-download/file",
    "/auth/callback",
    path.replace(budget, "not-a-budget"),
  ]) {
    expect(readReportRoute(invalid)).toBeNull();
    expect(reportNavigationPattern.test(invalid)).toBe(false);
  }
  expect(readReportRoute(path + "?synthetic=true")).toBeNull();
  expect(
    readReportRoute(
      path.replace(budget, "00000000-0000-0000-0000-000000000020"),
    ),
  ).toBeNull();
});

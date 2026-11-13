import {
  prepareUnresolvedReport,
  type UnresolvedReportBill,
} from "@essential-budget/platform";
import { categoryForecast } from "./report-category-fixture.js";
export function unresolvedFixture() {
  return prepareUnresolvedReport(categoryForecast(), {
    period: "monthly",
    today: "2026-01-12",
    offset: 0,
    locale: "en-US",
  });
}
export function barsFixture(
  amounts: readonly number[] = [10000, 10000, 100000000, 0],
): UnresolvedReportBill[] {
  const bill = unresolvedFixture().bills[0]!;
  return amounts.map((amount, index) => ({
    ...bill,
    key: `bill-${index}`,
    displayName: index < 2 ? "Rent" : "Rent (2)",
    amount,
  }));
}

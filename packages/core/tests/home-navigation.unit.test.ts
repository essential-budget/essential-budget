import { expect, it } from "vitest";
import { homeBudgetLink } from "../src/home-navigation.js";
import {
  budgetDestinationSchema,
  reportIdSchema,
} from "../src/display-preferences.js";
import {
  captureDevicePreferences,
  preferencesSchema,
} from "../src/localization.js";
import { id, freeze } from "./fixtures.js";
const budget = id(20);
it("uses implemented planner, calendar and report destinations without changing saved choices", () => {
  expect(homeBudgetLink(budget)).toEqual({
    path: `/budgets/${budget}/planner/grid`,
    unavailable: false,
  });
  expect(homeBudgetLink(budget, { kind: "planner" })).toEqual(
    homeBudgetLink(budget),
  );
  expect(homeBudgetLink(budget, { kind: "calendar" })).toEqual({
    path: `/budgets/${budget}/planner/calendar`,
    unavailable: false,
  });
  for (const report of [
    "account-balance",
    "category",
    "unresolved-expenses",
    "cashflow-bars",
    "cashflow-sankey",
  ]) {
    const choice = freeze({ kind: "report", report });
    expect(homeBudgetLink(budget, choice)).toEqual({
      path: `/budgets/${budget}/reports/${report}`,
      unavailable: false,
    });
    expect(choice).toEqual({ kind: "report", report });
  }
});
it("keeps later-feature reports recoverable while supplying an explicit planner fallback", () => {
  for (const report of [
    "subscriptions",
    "insights",
    "receipt-spending",
    "receipt-prices",
    "receipt-stores",
    "receipt-recap",
  ]) {
    const choice = freeze({ kind: "report", report });
    expect(budgetDestinationSchema.parse(choice)).toEqual(choice);
    expect(homeBudgetLink(budget, choice)).toEqual({
      path: `/budgets/${budget}/planner/grid`,
      unavailable: true,
    });
    expect(choice).toEqual({ kind: "report", report });
  }
});
it("rejects invalid IDs and destinations instead of constructing arbitrary navigation", () => {
  expect(() => homeBudgetLink("../private")).toThrow();
  for (const value of [
    null,
    {},
    "calendar",
    { kind: "unknown" },
    { kind: "report" },
    { kind: "report", report: "receipt-area" },
    { kind: "planner", path: "https://example.invalid" },
  ])
    expect(() => homeBudgetLink(budget, value)).toThrow();
});
it("captures the effective default and every retained explicit destination without mutating preferences", () => {
  const base = freeze({
    language: "en",
    formatLocale: "en-US",
    theme: "system",
  });
  expect(preferencesSchema.parse(base)).not.toHaveProperty("budgetDestination");
  expect(captureDevicePreferences(base).budgetDestination).toEqual({
    kind: "planner",
  });
  for (const budgetDestination of [
    { kind: "planner" },
    { kind: "calendar" },
    ...reportIdSchema.options.map((report) => ({ kind: "report", report })),
  ]) {
    const input = freeze({ ...base, budgetDestination });
    const captured = captureDevicePreferences(input);
    expect(captured.budgetDestination).toEqual(budgetDestination);
    expect(captured.budgetDestination).not.toBe(budgetDestination);
  }
  expect(base).not.toHaveProperty("budgetDestination");
});

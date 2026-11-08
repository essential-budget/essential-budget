import { expect, it } from "vitest";
import { budgetFormNameIssue } from "../src/budget-form.js";

it("validates Unicode labels and retains case-insensitive duplicate feedback without excluding the current name", () => {
  const budgets = [
    { id: "one", name: "Household" },
    { id: "two", name: "Café" },
  ];
  expect(budgetFormNameIssue(" ", budgets, null)).toBe("required");
  for (const name of ["a\0b", "a".repeat(201), "\ud800"])
    expect(budgetFormNameIssue(name, budgets, null)).toBe("invalid");
  expect(budgetFormNameIssue(" household ", budgets, null)).toBe("duplicate");
  expect(budgetFormNameIssue("CAFÉ", budgets, "one")).toBe("duplicate");
  expect(budgetFormNameIssue("household", budgets, "one")).toBeNull();
  expect(budgetFormNameIssue("Savings", budgets, null)).toBeNull();
  expect(budgetFormNameIssue("😀".repeat(200), [], null)).toBeNull();
  expect(budgets[0]?.name).toBe("Household");
});

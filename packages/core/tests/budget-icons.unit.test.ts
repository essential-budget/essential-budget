import { expect, it } from "vitest";
import { budgetIcons, groupedBudgetIcons } from "../src/budget-icons.js";
import { commonEn, commonEs } from "../src/catalogs.js";
it("retains all categories and selectable choices with complete bilingual labels", () => {
  expect(budgetIcons).toHaveLength(84);
  for (const language of ["en", "es"] as const) {
    const groups = groupedBudgetIcons("", language);
    expect(groups).toHaveLength(15);
    expect(groups.flatMap((group) => group.icons)).toHaveLength(83);
    expect(
      groups.flatMap((group) => group.icons).some((icon) => icon.systemOnly),
    ).toBe(false);
  }
  for (const icon of budgetIcons) {
    for (const labels of [commonEn, commonEs]) {
      expect(labels[icon.nameKey].length).toBeGreaterThan(0);
      expect(labels[icon.categoryKey].length).toBeGreaterThan(0);
    }
  }
});
it("searches translated labels, categories and retained synonyms without case or accent dependence", () => {
  expect(
    groupedBudgetIcons("  CAFE  ", "es").flatMap((group) =>
      group.icons.map((icon) => icon.icon),
    ),
  ).toEqual(["Coffee"]);
  expect(groupedBudgetIcons("Vivienda", "es")[0]?.icons).toHaveLength(7);
  expect(
    groupedBudgetIcons("PLASTIC", "en")[0]?.icons.map((icon) => icon.icon),
  ).toEqual(["CreditCard"]);
  expect(
    groupedBudgetIcons("Bank", "en")[0]?.icons.some(
      (icon) => icon.icon === "Landmark",
    ),
  ).toBe(true);
  expect(groupedBudgetIcons("no matching synthetic choice", "es")).toEqual([]);
  expect(groupedBudgetIcons("AI Services", "en")).toEqual([]);
});

import { expect, it } from "vitest";
import {
  flowGridRows,
  filterFlowRows,
  filterSelectionOptions,
} from "../src/flow-grid.js";
import { initialFlowRecords, optimisticFlowRows } from "../src/flow-state.js";
import { accountEntitySchema } from "../src/accounts.js";
import { categoryEntitySchema } from "../src/categories.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const meta = {
  id: id(1),
  budgetId: id(1),
  createdAt: "2026-11-06T00:00:00.000Z",
  updatedAt: "2026-11-06T00:00:00.000Z",
  version: 1,
};
const account = accountEntitySchema.parse({
  ...meta,
  name: "Checking",
  type: "checking",
  description: null,
  iconName: null,
  balance: 0,
  sortOrder: "1",
  bankAccountId: null,
  lastModifiedBy: null,
});
const category = categoryEntitySchema.parse({
  ...meta,
  name: "Groceries",
  type: "expense",
  description: null,
  iconName: "ShoppingCart",
  parentId: null,
  sortOrder: "1",
});
const flow = {
  ...meta,
  name: "Weekly food",
  description: null,
  accountId: id(1),
  categoryId: id(1),
  transferToAccountId: null,
  autoPay: false,
  showProgress: false,
  spansPeriod: false,
  bankDescription: null,
  sortOrder: "1",
  schedules: [],
};
it("uses current same-budget labels without hiding rows whose related read has not arrived", () => {
  const rows = optimisticFlowRows(
    initialFlowRecords({
      budgetId: id(1),
      permission: "owner",
      scopeRevision: 1,
      items: [flow],
    }),
    [],
  );
  expect(flowGridRows(rows, [account], [category])).toEqual([
    {
      ...rows[0],
      accountName: "Checking",
      categoryName: "Groceries",
      categoryType: "expense",
      iconName: "ShoppingCart",
    },
  ]);
  expect(
    flowGridRows(
      rows,
      [{ ...account, name: "Renamed account" }],
      [{ ...category, name: "Current category", iconName: null }],
    )[0],
  ).toMatchObject({
    accountName: "Renamed account",
    categoryName: "Current category",
    iconName: null,
  });
  const missing = flowGridRows(
    rows,
    [{ ...account, budgetId: id(2) }],
    [{ ...category, budgetId: id(2) }],
  );
  expect(missing).toEqual([
    {
      ...rows[0],
      accountName: null,
      categoryName: null,
      categoryType: null,
      iconName: null,
    },
  ]);
  const joined = flowGridRows(rows, [account], [category]);
  expect(filterFlowRows(joined, " ")).toBe(joined);
  for (const query of ["FOOD", "checking", "GROC"])
    expect(filterFlowRows(joined, query)).toEqual(joined);
  expect(filterFlowRows(joined, "missing")).toEqual([]);
  expect(filterFlowRows(missing, "checking")).toEqual([]);
  expect(rows[0]).not.toHaveProperty("accountName");
});
it("filters retained selection labels and secondary labels without changing source order", () => {
  const options = [
    { id: "1", label: "First" },
    { id: "2", label: "Second", sublabel: "Checking" },
    { id: "3", label: "Third", sublabel: "Other" },
  ];
  expect(filterSelectionOptions(options, " ")).toBe(options);
  expect(filterSelectionOptions(options, "first")).toEqual([options[0]]);
  expect(filterSelectionOptions(options, "CHECK")).toEqual([options[1]]);
  expect(filterSelectionOptions(options, "unmatched")).toEqual([]);
  expect(options.map((row) => row.id)).toEqual(["1", "2", "3"]);
});

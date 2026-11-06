import type { FlowViewRow } from "./flow-state.js";
import type { AccountEntity } from "./accounts.js";
import type { CategoryEntity } from "./categories.js";

export type FlowGridRow = FlowViewRow &
  Readonly<{
    accountName: string | null;
    categoryName: string | null;
    categoryType: CategoryEntity["type"] | null;
    iconName: string | null;
  }>;
/** Related labels always come from the current same-budget collections. */
export function flowGridRows(
  flows: readonly FlowViewRow[],
  accounts: readonly Readonly<AccountEntity>[],
  categories: readonly Readonly<CategoryEntity>[],
): readonly FlowGridRow[] {
  const accountMap = new Map(
    accounts.map((row) => [row.budgetId + ":" + row.id, row]),
  );
  const categoryMap = new Map(
    categories.map((row) => [row.budgetId + ":" + row.id, row]),
  );
  return flows.map((flow) => {
    const account = accountMap.get(flow.budgetId + ":" + flow.accountId);
    const category = categoryMap.get(flow.budgetId + ":" + flow.categoryId);
    return {
      ...flow,
      accountName: account?.name ?? null,
      categoryName: category?.name ?? null,
      categoryType: category?.type ?? null,
      iconName: category?.iconName ?? null,
    };
  });
}
export function filterFlowRows(
  rows: readonly FlowGridRow[],
  query: string,
): readonly FlowGridRow[] {
  const needle = query.toLowerCase();
  return needle.trim()
    ? rows.filter(
        (row) =>
          row.name.toLowerCase().includes(needle) ||
          row.accountName?.toLowerCase().includes(needle) ||
          row.categoryName?.toLowerCase().includes(needle),
      )
    : rows;
}
export function filterSelectionOptions<
  T extends { label: string; sublabel?: string },
>(options: readonly T[], query: string): readonly T[] {
  const needle = query.toLowerCase();
  return needle.trim()
    ? options.filter(
        (option) =>
          option.label.toLowerCase().includes(needle) ||
          option.sublabel?.toLowerCase().includes(needle),
      )
    : options;
}

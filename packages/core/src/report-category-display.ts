import { categoryChartPreferencesSchema } from "./chart-preferences.js";
import { sumMinorUnits } from "./primitives.js";
import type { CategoryReport, CategoryReportNode } from "./report-category.js";

const displayOptionsSchema = categoryChartPreferencesSchema.omit({
  hiddenAccounts: true,
});
const levelKeys = {
  account: "accounts",
  category: "categories",
  subcategory: "subcategories",
  flow: "items",
} as const;
export type CategoryReportDisplayNode = Readonly<
  Omit<CategoryReportNode, "children"> & {
    children: readonly CategoryReportDisplayNode[];
    ownAmount: number;
  }
>;

/** Remove hierarchy levels by meaning; collapsed contributions stay with their visible ancestor. */
export function projectCategoryReport(
  report: CategoryReport,
  optionsInput: unknown,
) {
  const options = displayOptionsSchema.parse(optionsInput);
  const levels = Object.freeze({
    accounts: options.displayLevels?.accounts ?? true,
    categories: options.displayLevels?.categories ?? true,
    subcategories: options.displayLevels?.subcategories ?? true,
    items: options.displayLevels?.items ?? true,
  });
  const showIndividualEvents = options.showIndividualEvents ?? true;
  const allLevelsHidden = Object.values(levels).every((visible) => !visible);
  function project(
    node: CategoryReportNode,
  ): readonly CategoryReportDisplayNode[] {
    const children = Object.freeze(node.children.flatMap(project));
    const visible =
      node.kind === "event"
        ? showIndividualEvents
        : levels[levelKeys[node.kind]];
    if (!visible) return children;
    return [
      Object.freeze({
        ...node,
        children,
        ownAmount: sumMinorUnits([
          node.amount,
          -sumMinorUnits(children.map((child) => child.amount)),
        ]),
      }),
    ];
  }
  const nodes = Object.freeze(
    allLevelsHidden ? [] : report.nodes.flatMap(project),
  );
  return Object.freeze({
    ...report,
    nodes,
    levels,
    showIndividualEvents,
    includeEventName: options.includeEventName ?? false,
    ownAmount: sumMinorUnits([
      report.totalAmount,
      -sumMinorUnits(nodes.map((node) => node.amount)),
    ]),
    emptyReason: allLevelsHidden
      ? ("hidden-levels" as const)
      : report.events.length === 0
        ? ("no-expenses" as const)
        : nodes.length === 0
          ? ("no-visible-levels" as const)
          : report.totalAmount === 0
            ? ("zero-amount" as const)
            : null,
  });
}
export type CategoryReportDisplay = ReturnType<typeof projectCategoryReport>;

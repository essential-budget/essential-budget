import { sankeyChartPreferencesSchema } from "./chart-preferences.js";
import { sumMinorUnits } from "./primitives.js";
import {
  cashflowReportOptionsSchema,
  prepareCashflowReport,
} from "./report-cashflow.js";
import type { ReportForecast } from "./report-forecast.js";
import { groupReportRows, type ReportGroupNode } from "./report-groups.js";
import type { ReportViewRow } from "./report-view.js";

const optionsSchema = cashflowReportOptionsSchema
  .omit({ hiddenAccounts: true })
  .extend({ preferences: sankeyChartPreferencesSchema.default({}) });

type NodeValue = Readonly<{
  key: string;
  rank: number;
  /** Exact gross amount; accounts use the greater of income and expense. */
  amount: number;
  events: readonly ReportViewRow[];
}>;
export type SankeyGraphNode = NodeValue &
  (
    | Readonly<{ kind: "entity"; group: ReportGroupNode }>
    | Readonly<{ kind: "junction" }>
  );
export type SankeyGraphLink = Readonly<{
  key: string;
  source: string;
  target: string;
  amount: number;
  direction: "income" | "expense";
  events: readonly ReportViewRow[];
}>;

const incomeRanks = { category: 0, subcategory: 1, flow: 2, event: 3 } as const;
const expenseRanks = {
  category: 5,
  subcategory: 6,
  flow: 7,
  event: 8,
} as const;

/** Preserve exact event paths when display levels collapse; layout owns no financial totals. */
export function prepareSankeyReport(
  forecast: ReportForecast,
  optionsInput: unknown,
) {
  const { preferences, ...options } = optionsSchema.parse(optionsInput);
  const report = prepareCashflowReport(forecast, {
    ...options,
    hiddenAccounts: preferences.hiddenAccounts ?? [],
  });
  const groups = groupReportRows(
    forecast,
    report.events,
    options.locale,
    "sankey",
  );
  const levels = Object.freeze({
    incomeCategories: preferences.displayLevels?.incomeCategories ?? false,
    incomeSubcategories:
      preferences.displayLevels?.incomeSubcategories ?? false,
    incomeItems: preferences.displayLevels?.incomeItems ?? true,
    accounts: preferences.displayLevels?.accounts ?? true,
    expenseCategories: preferences.displayLevels?.expenseCategories ?? true,
    expenseSubcategories:
      preferences.displayLevels?.expenseSubcategories ?? true,
    expenseItems: preferences.displayLevels?.expenseItems ?? true,
  });
  const showIndividualIncomeEvents =
    preferences.showIndividualIncomeEvents ?? true;
  const showIndividualExpenseEvents =
    preferences.showIndividualExpenseEvents ?? true;
  const allLevelsHidden = Object.values(levels).every((value) => !value);
  const schedules = new Map(
    forecast.flows.flatMap((flow) =>
      flow.schedules.map((schedule) => [schedule.id, schedule] as const),
    ),
  );
  const detailed = new Set(
    report.events
      .filter((row) => {
        if (
          report.detail === "aggregate" ||
          !(row.direction === "income"
            ? showIndividualIncomeEvents
            : showIndividualExpenseEvents)
        )
          return false;
        const schedule =
          row.kind === "history"
            ? row.history.scheduleSnapshot.timing
            : schedules.get(row.occurrence.scheduleId)!;
        return !(
          schedule.kind === "monthly" &&
          (schedule.intervalEvery === 3 || schedule.intervalEvery === 12)
        );
      })
      .map((row) => row.key),
  );
  const visible = (node: ReportGroupNode) => {
    if (node.kind === "account") return levels.accounts;
    if (node.kind === "event") return detailed.has(node.events[0]!.key);
    const income = node.events[0]!.direction === "income";
    if (node.kind === "category")
      return income ? levels.incomeCategories : levels.expenseCategories;
    if (node.kind === "subcategory")
      return income ? levels.incomeSubcategories : levels.expenseSubcategories;
    return income ? levels.incomeItems : levels.expenseItems;
  };
  const nodes = new Map<string, SankeyGraphNode>();
  const links = new Map<
    string,
    Omit<SankeyGraphLink, "events" | "amount"> & {
      amount: number;
      events: ReportViewRow[];
    }
  >();
  const addNode = (group: ReportGroupNode) => {
    if (nodes.has(group.key)) return;
    const account = group.kind === "account";
    const amount = account
      ? Math.max(
          sumMinorUnits(
            group.events
              .filter((row) => row.direction === "income")
              .map((row) => Math.abs(row.amount)),
          ),
          sumMinorUnits(
            group.events
              .filter((row) => row.direction === "expense")
              .map((row) => Math.abs(row.amount)),
          ),
        )
      : Math.abs(group.amount);
    const value = {
      key: group.key,
      rank:
        group.kind === "account"
          ? 4
          : (group.events[0]!.direction === "income"
              ? incomeRanks
              : expenseRanks)[group.kind],
      amount,
      events: group.events,
    };
    // Hiding an account removes its entity presentation, not its many-to-many
    // routing boundary. A junction has no editable entity or invented allocation.
    nodes.set(
      group.key,
      Object.freeze(
        account && !levels.accounts
          ? { ...value, kind: "junction" as const }
          : { ...value, kind: "entity" as const, group },
      ),
    );
  };
  const connect = (path: readonly ReportGroupNode[], row: ReportViewRow) => {
    path.forEach(addNode);
    for (let index = 1; index < path.length; index++) {
      const source = path[index - 1]!.key,
        target = path[index]!.key;
      const key = JSON.stringify([source, target]);
      let link = links.get(key);
      if (!link) {
        link = {
          key,
          source,
          target,
          amount: 0,
          direction: row.direction === "income" ? "income" : "expense",
          events: [],
        };
        links.set(key, link);
      }
      link.amount = sumMinorUnits([link.amount, Math.abs(row.amount)]);
      link.events.push(row);
    }
  };
  const walk = (node: ReportGroupNode, path: readonly ReportGroupNode[]) => {
    const current = [...path, node];
    if (node.kind !== "event") {
      node.children.forEach((child) => walk(child, current));
      return;
    }
    const account = current[0]!,
      row = node.events[0]!;
    const branch = current.slice(1).filter(visible);
    if (!levels.accounts && branch.length === 0) return;
    connect(
      row.direction === "income" ? [...branch, account] : [account, ...branch],
      row,
    );
  };
  const projectLegend = (node: ReportGroupNode): readonly ReportGroupNode[] => {
    const children = Object.freeze(node.children.flatMap(projectLegend));
    return visible(node) ? [Object.freeze({ ...node, children })] : children;
  };
  if (!allLevelsHidden) groups.forEach((node) => walk(node, []));
  const legend = Object.freeze(
    allLevelsHidden ? [] : groups.flatMap(projectLegend),
  );
  return Object.freeze({
    navigation: report.navigation,
    period: report.period,
    detail: report.detail,
    income: report.income,
    expense: report.expense,
    net: report.net,
    events: report.events,
    groups,
    nodes: Object.freeze([...nodes.values()]),
    links: Object.freeze(
      [...links.values()].map((link) =>
        Object.freeze({ ...link, events: Object.freeze(link.events) }),
      ),
    ),
    legend,
    levels,
    showIndividualIncomeEvents,
    showIndividualExpenseEvents,
    includeIncomeEventName: preferences.includeIncomeEventName ?? false,
    includeExpenseEventName: preferences.includeExpenseEventName ?? false,
    emptyReason: allLevelsHidden
      ? ("hidden-levels" as const)
      : report.events.length === 0
        ? ("no-events" as const)
        : legend.length === 0
          ? ("no-visible-levels" as const)
          : report.income === 0 && report.expense === 0
            ? ("zero-amount" as const)
            : null,
  });
}
export type SankeyReport = ReturnType<typeof prepareSankeyReport>;

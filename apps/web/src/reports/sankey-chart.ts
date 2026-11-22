import {
  defaultAccountColor,
  NumberUtils,
  type SavedChartPreferences,
  type SankeyReport,
  type SankeyGraphNode,
} from "@essential-budget/platform";
import { categoryEventDate } from "./category-chart.js";
import { shadeChartColor } from "./chart-color.js";

type Preferences = NonNullable<
  Extract<SavedChartPreferences, { version: 1 }>["sankey"]
>;
type Group = SankeyReport["groups"][number];

/** Retained chart colors use the original palette, independently of icon contrast adjustment. */
export function sankeyChartColors(report: SankeyReport) {
  const colors = new Map<string, string>();
  const palette = (index: number) =>
    defaultAccountColor(index, true).toLowerCase();
  const income = [0, -10, -20, 10].map((change) =>
    shadeChartColor("#10b981", change),
  );
  const paths = new Map<string, readonly Group[]>();
  const collect = (group: Group, parents: readonly Group[]) => {
    const path = [...parents, group];
    if (group.kind === "event") paths.set(group.id, path);
    else group.children.forEach((child) => collect(child, path));
  };
  report.groups.forEach((account) => collect(account, []));
  const accounts = new Map<
    string,
    { group: Group; categories: Map<string, Group> }
  >();
  // The retained palette follows first event appearance, income before expense.
  // Frozen group keys preserve that ordering without joining names or live IDs.
  for (const direction of ["income", "expense"] as const) {
    for (const row of report.events.filter(
      (event) => event.direction === direction,
    )) {
      const path = paths.get(row.key)!;
      const group = path[0]!;
      let account = accounts.get(group.key);
      if (!account) {
        account = { group, categories: new Map() };
        accounts.set(group.key, account);
      }
      // A child category first introduces itself, then its parent.
      for (const category of path.slice(1, -2).reverse())
        account.categories.set(category.key, category);
    }
  }
  let expenseIndex = 0,
    accountIndex = 0;
  for (const account of accounts.values()) {
    colors.set(account.group.key, palette(accountIndex++ % 4));
    let incomeIndex = 0;
    for (const category of account.categories.values()) {
      const isIncome = category.events[0]!.direction === "income";
      const color = isIncome
        ? income[incomeIndex++ % 4]!
        : palette(expenseIndex++);
      colors.set(category.key, color);
      const childColor = isIncome
        ? income[incomeIndex % 4]!
        : palette(expenseIndex);
      for (const child of category.children) {
        if (child.kind !== "flow") continue;
        colors.set(child.key, childColor);
        child.children.forEach((event) => colors.set(event.key, childColor));
      }
    }
  }
  return colors;
}

export function sankeyDrawingSettings(
  preferences: Preferences,
  fontScale: number,
  mobile: boolean,
) {
  const em = 16 * fontScale;
  const widthEm = preferences.nodeWidthEm ?? 1.8125;
  // A saved single dimension still needs room for its peer's default.
  const spacingEm = Math.max(
    widthEm + 3,
    preferences.columnSpacingEm ?? (mobile ? 10 : 13.75),
  );
  return Object.freeze({
    fontSize: Math.round(13 * fontScale),
    nodeWidth: Math.round(widthEm * em),
    nodePadding: Math.round((preferences.nodePaddingEm ?? 1.21875) * em),
    columnSpacing: Math.round(spacingEm * em),
    showInnerLabels: preferences.showInnerLabels ?? true,
    showAmounts: preferences.showAmountsInDiagram ?? false,
    showPercentages: preferences.showPercentagesInDiagram ?? true,
    percentDecimals: preferences.percentDecimals ?? 1,
  });
}
export type SankeyDrawingSettings = ReturnType<typeof sankeyDrawingSettings>;

/** A depth total may exceed a safe number even though every financial amount is safe. */
export function sankeyPercentage(
  amount: number,
  total: bigint,
  decimals: number,
  locale: string,
) {
  const scale = 10n ** BigInt(decimals);
  const format = (value: number, digits = decimals) =>
    new Intl.NumberFormat(locale, {
      style: "percent",
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(value);
  if (total === 0n) return format(0, 0);
  const numerator = BigInt(amount) * 100n * scale;
  if (numerator > 0n && numerator < total)
    return `<${format(1 / Number(100n * scale))}`;
  const rounded = (numerator * 2n + total) / (2n * total);
  return format(Number(rounded) / Number(100n * scale));
}

export function sankeyNodeLabel(
  node: SankeyGraphNode,
  report: SankeyReport,
  settings: SankeyDrawingSettings,
  currency: string,
  locale: string,
  total: bigint,
) {
  if (node.kind === "junction") return "";
  const row = node.events[0]!;
  const name =
    node.group.kind !== "event"
      ? node.group.name
      : (
            row.direction === "income"
              ? report.includeIncomeEventName
              : report.includeExpenseEventName
          )
        ? `${row.name}: ${categoryEventDate(row.payOnDate, locale)}`
        : categoryEventDate(row.payOnDate, locale);
  const parts = [
    ...(settings.showAmounts
      ? [NumberUtils.formatCurrency(node.amount, currency, locale)]
      : []),
    ...(settings.showPercentages
      ? [sankeyPercentage(node.amount, total, settings.percentDecimals, locale)]
      : []),
  ];
  return parts.length ? `${name} (${parts.join(" · ")})` : name;
}

/** Names may order a layout, but never establish graph joins or editable identities. */
export function sankeyLayoutOrder(node: SankeyGraphNode) {
  const row = node.events[0]!;
  if (node.kind === "junction" || node.group.kind === "account")
    return `account-${row.account.id}-${node.key}`;
  const prefix = row.direction === "income" ? "income-" : "";
  if (node.group.kind === "event")
    return `${prefix || "expense-"}event-${row.key}-${node.key}`;
  if (node.group.kind === "flow")
    return `${prefix}item__${row.account.id}__${row.category.id}__${node.group.name}__${node.key}`;
  return `${prefix}category__${row.account.id}__${node.group.id}__${node.key}`;
}

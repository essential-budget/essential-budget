import {
  hierarchy,
  partition,
  type HierarchyRectangularNode,
} from "d3-hierarchy";
import { arc } from "d3-shape";
import {
  DateUtils,
  defaultAccountColor,
  defaultHistoryCategoryColor,
  type CategoryReport,
  type CategoryReportNode,
  type CategoryReportDisplay,
  type CategoryReportDisplayNode,
} from "@essential-budget/platform";

function shade(color: string, percent: number) {
  const change = Math.round(2.55 * percent);
  return `#${[1, 3, 5]
    .map((start) =>
      Math.max(
        0,
        Math.min(
          255,
          Number.parseInt(color.slice(start, start + 2), 16) + change,
        ),
      )
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/** Assign before hiding levels so the same recorded group keeps its color. */
export function categoryChartColors(report: CategoryReport, dark: boolean) {
  const colors = new Map<string, string>();
  let categoryIndex = 0;
  const direction = dark ? -1 : 1;
  function visit(
    node: CategoryReportNode,
    parentColor: string,
    parentKind: CategoryReportNode["kind"],
  ) {
    const first = node.events[0]!;
    let color: string;
    if (node.kind === "category") {
      const palette = defaultAccountColor(categoryIndex++, dark);
      color =
        first.kind === "history" &&
        node.events.every((event) => event.kind === "history")
          ? defaultHistoryCategoryColor(
              { ...first.category, parent: null },
              dark,
            )
          : palette;
    } else if (node.kind === "event" && first.kind === "history")
      color = first.color;
    else
      color = shade(
        parentColor,
        direction *
          (node.kind === "flow"
            ? parentKind === "subcategory"
              ? 12
              : 15
            : 10),
      );
    colors.set(node.key, color);
    node.children.forEach((child) => visit(child, color, node.kind));
  }
  report.nodes.forEach((account, index) => {
    const color = defaultAccountColor(index, dark);
    colors.set(account.key, color);
    account.children.forEach((child) => visit(child, color, "account"));
  });
  return colors;
}

type Datum = {
  node: CategoryReportDisplayNode | null;
  ownAmount: number;
  children: Datum[];
};

/** Partition disjoint contributions, including amounts collapsed into the root. */
export function categorySunburst(
  report: CategoryReportDisplay,
  width: number,
  height: number,
) {
  const radius = Math.min(width, height) / 2;
  if (report.emptyReason !== null || radius <= 0)
    return { radius: 0, centerRadius: 0, nodes: [] };
  function datum(node: CategoryReportDisplayNode): Datum {
    return {
      node,
      ownAmount: node.ownAmount,
      children: node.children.map(datum),
    };
  }
  const root = hierarchy<Datum>({
    node: null,
    ownAmount: report.ownAmount,
    children: report.nodes.map(datum),
  })
    .sum((value) => value.ownAmount)
    .sort((a, b) => b.value! - a.value!);
  const layout = partition<Datum>().size([2 * Math.PI, radius])(root);
  const visual = arc<HierarchyRectangularNode<Datum>>()
    .startAngle((node) => node.x0)
    .endAngle((node) => node.x1)
    .padAngle((node) => Math.min((node.x1 - node.x0) / 2, 0.005))
    .padRadius(radius / 2)
    .innerRadius((node) => node.y0 + node.depth * 3)
    .outerRadius((node) => node.y1 - 1);
  const hit = arc<HierarchyRectangularNode<Datum>>()
    .startAngle((node) => node.x0)
    .endAngle((node) => node.x1)
    .padAngle(0)
    .innerRadius((node) => node.y0 + node.depth * 3 - 1)
    .outerRadius((node) => node.y1);
  return {
    radius,
    centerRadius: layout.y1,
    nodes: layout
      .descendants()
      .slice(1)
      .map((value) => ({
        node: value.data.node!,
        value: value.value!,
        start: value.x0,
        end: value.x1,
        depth: value.depth,
        path: visual(value)!,
        hit: hit(value)!,
      })),
  };
}

export function findCategoryNode(
  nodes: readonly CategoryReportDisplayNode[],
  key: string | null,
): CategoryReportDisplayNode | null {
  if (key === null) return null;
  for (const node of nodes) {
    if (node.key === key) return node;
    const child = findCategoryNode(node.children, key);
    if (child) return child;
  }
  return null;
}

export function categoryEventDate(value: string, locale: string) {
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(DateUtils.toDateAtNoon(value, "UTC"));
}

export function categoryLegendNodes(
  nodes: readonly CategoryReportDisplayNode[],
) {
  return nodes.toSorted((a, b) => b.amount - a.amount);
}

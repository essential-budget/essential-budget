import {
  sankey,
  sankeyLeft,
  sankeyLinkHorizontal,
  type SankeyNode,
  type SankeyLink,
} from "d3-sankey";
import type {
  SankeyGraphNode,
  SankeyGraphLink,
  SankeyReport,
} from "@essential-budget/platform";
import {
  sankeyLayoutOrder,
  type SankeyDrawingSettings,
} from "./sankey-chart.js";

type NodeData = { original: SankeyGraphNode; order: string };
type LinkData = { original: SankeyGraphLink };
type LayoutNode = SankeyNode<NodeData, LinkData>;
type LayoutLink = SankeyLink<NodeData, LinkData>;

/** Copy only drawing state into D3; financial rows and graph memberships remain immutable. */
export function sankeyGeometry(
  report: SankeyReport,
  settings: SankeyDrawingSettings,
  height: number,
  labelWidth: number,
) {
  const fontSize = Math.max(10, settings.fontSize);
  const counts = new Map<number, number>();
  for (const node of report.nodes) {
    if (node.kind !== "entity") continue;
    // Retained sizing hints are independent of D3's computed topology. Income
    // flows share the subcategory hint when individual detail is enabled.
    const hint =
      node.rank === 2
        ? report.detail === "events" && report.showIndividualIncomeEvents
          ? 1
          : 2
        : node.rank >= 3
          ? node.rank - 1
          : node.rank;
    counts.set(hint, (counts.get(hint) ?? 0) + 1);
  }
  const columns = Math.max(1, counts.size);
  const maximum = Math.max(1, ...counts.values());
  const innerWidth = columns * settings.columnSpacing;
  const innerHeight = Math.max(
    1,
    height - 60,
    maximum * (fontSize + 4) * 0.5 + (maximum - 1) * settings.nodePadding,
  );
  const margin = Object.freeze({
    left: 60,
    right: Math.max(0, labelWidth) + 15,
    top: 30,
    bottom: 30,
  });
  const dimensions = {
    margin,
    width: margin.left + innerWidth + margin.right,
    height: innerHeight + 60,
    innerWidth,
    innerHeight,
    fontSize,
  };
  const copied: LayoutNode[] =
    report.emptyReason !== null
      ? []
      : report.nodes
          .map((original) => ({
            original,
            order: sankeyLayoutOrder(original),
            fixedValue: original.amount,
          }))
          .sort((a, b) => a.order.localeCompare(b.order, "en"));
  const orders = new Map(copied.map((node) => [node.original.key, node.order]));
  const copiedLinks: LayoutLink[] =
    copied.length === 0
      ? []
      : report.links
          .map((original) => ({
            original,
            source: original.source,
            target: original.target,
            value: original.amount,
          }))
          .sort(
            (a, b) =>
              orders
                .get(a.original.source)!
                .localeCompare(orders.get(b.original.source)!, "en") ||
              orders
                .get(a.original.target)!
                .localeCompare(orders.get(b.original.target)!, "en"),
          );
  if (copied.length > 0) {
    if (copiedLinks.length > 0) {
      sankey<NodeData, LinkData>()
        .nodeId((node) => node.original.key)
        .nodeWidth(settings.nodeWidth)
        .nodePadding(settings.nodePadding)
        .nodeAlign(sankeyLeft)
        .iterations(32)
        .extent([
          [0, 0],
          [innerWidth, innerHeight],
        ])({ nodes: copied, links: copiedLinks });
    } else {
      // A one-column view has useful account totals even without visible links.
      const largest = Math.max(...copied.map((node) => node.original.amount));
      const weights = copied.map((node) => node.original.amount / largest);
      const total = weights.reduce((sum, value) => sum + value, 0);
      const available =
        innerHeight - (copied.length - 1) * settings.nodePadding;
      let top = 0;
      copied.forEach((node, index) => {
        node.depth = 0;
        node.x0 = 0;
        node.x1 = settings.nodeWidth;
        node.y0 = top;
        node.y1 = top + (available * weights[index]!) / total;
        top = node.y1 + settings.nodePadding;
      });
    }
  }
  // Remove empty account columns from horizontal spacing without joining unrelated branches.
  if (copied.some((node) => node.original.kind === "junction")) {
    const depths = [
      ...new Set(
        copied
          .filter((node) => node.original.kind === "entity")
          .map((node) => node.depth!),
      ),
    ].sort((a, b) => a - b);
    const step =
      depths.length > 1
        ? (innerWidth - settings.nodeWidth) / (depths.length - 1)
        : 0;
    const origin =
      depths.length === 1 ? (innerWidth - settings.nodeWidth) / 2 : 0;
    for (const node of copied) {
      if (node.original.kind === "entity") {
        node.x0 = origin + depths.indexOf(node.depth!) * step;
        node.x1 = node.x0 + settings.nodeWidth;
      } else {
        const before = depths.findLastIndex((depth) => depth < node.depth!);
        const after = depths.findIndex((depth) => depth > node.depth!);
        const exact = depths.indexOf(node.depth!);
        const x =
          exact >= 0
            ? origin + exact * step + settings.nodeWidth / 2
            : before < 0
              ? 0
              : after < 0
                ? innerWidth
                : (before * step + settings.nodeWidth + after * step) / 2;
        node.x0 = x;
        node.x1 = x;
      }
    }
  }
  const incoming = new Set(copiedLinks.map((link) => link.original.target));
  const outgoing = new Set(copiedLinks.map((link) => link.original.source));
  const totals = new Map<number, bigint>();
  for (const node of copied)
    if (node.original.kind === "entity")
      totals.set(
        node.depth!,
        (totals.get(node.depth!) ?? 0n) + BigInt(node.original.amount),
      );
  const nodes = Object.freeze(
    copied.map((node) =>
      Object.freeze({
        original: node.original,
        depth: node.depth!,
        x: node.x0!,
        y: node.y0!,
        width: node.x1! - node.x0!,
        height: node.y1! - node.y0!,
        labelX: node.x1! + 8,
        labelY: (node.y0! + node.y1!) / 2,
        showLabel:
          node.original.kind === "entity" &&
          (settings.showInnerLabels ||
            !incoming.has(node.original.key) ||
            !outgoing.has(node.original.key)),
        depthTotal: totals.get(node.depth!) ?? 0n,
      }),
    ),
  );
  const positions = new Map(copied.map((node) => [node.original.key, node]));
  const path = sankeyLinkHorizontal<NodeData, LinkData>()
    .source((link) => [positions.get(link.original.source)!.x1!, link.y0!])
    .target((link) => [positions.get(link.original.target)!.x0!, link.y1!]);
  const links = Object.freeze(
    copiedLinks.map((link) =>
      Object.freeze({
        original: link.original,
        path: path(link)!,
        width: Math.max(1, link.width!),
        sourceX: positions.get(link.original.source)!.x1!,
        targetX: positions.get(link.original.target)!.x0!,
        y0: link.y0!,
        y1: link.y1!,
      }),
    ),
  );
  return Object.freeze({ ...dimensions, nodes, links });
}

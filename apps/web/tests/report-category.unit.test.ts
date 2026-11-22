import { expect, it } from "vitest";
import {
  projectCategoryReport,
  defaultAccountColor,
} from "@essential-budget/platform";
import {
  categoryChartColors,
  categorySunburst,
  findCategoryNode,
  categoryEventDate,
  categoryLegendNodes,
} from "../src/reports/category-chart.js";
import { categoryFixture } from "./report-category-fixture.js";

it.each([false, true])(
  "retains recorded event colors and shades the complete hierarchy before level changes: dark=%s",
  (dark) => {
    const report = categoryFixture(dark);
    const display = projectCategoryReport(report, {});
    const colors = categoryChartColors(report, dark);
    const drawing = categorySunburst(display, 800, 600);
    expect(colors.size).toBe(drawing.nodes.length);
    expect(colors.get(report.nodes[0]!.key)).toBe(defaultAccountColor(0, dark));
    const event = drawing.nodes.find(
      ({ node }) => node.kind === "event" && node.events[0]!.kind === "history",
    )!.node;
    expect(colors.get(event.key)).toBe(event.events[0]!.color);
    const category = drawing.nodes.find(
      ({ node }) =>
        node.kind === "category" && node.name === "Recorded category",
    )!.node;
    expect(colors.get(category.key)?.toLowerCase()).toBe(
      defaultAccountColor(3, dark).toLowerCase(),
    );
    const current = drawing.nodes.find(
      ({ node }) =>
        node.kind === "category" && node.name === "Synthetic category",
    )!.node;
    const child = current.children.find((node) => node.kind === "subcategory")!;
    expect(colors.get(child.key)).not.toBe(colors.get(current.key));
    expect(colors.get(child.children[0]!.key)).not.toBe(colors.get(child.key));
    const hidden = projectCategoryReport(report, {
      displayLevels: { accounts: false, categories: false },
    });
    for (const { node } of categorySunburst(hidden, 600, 400).nodes)
      expect(colors.has(node.key)).toBe(true);
    const mixed = categoryFixture(dark, true);
    const mixedCategory = mixed.nodes[0]!.children[0]!;
    expect(categoryChartColors(mixed, dark).get(mixedCategory.key)).toBe(
      defaultAccountColor(0, dark),
    );
  },
);

it.each(Array.from({ length: 32 }, (_, mask) => mask))(
  "keeps disjoint partition weights and hidden root contributions for combination %s",
  (mask) => {
    const report = projectCategoryReport(categoryFixture(), {
      displayLevels: {
        accounts: Boolean(mask & 1),
        categories: Boolean(mask & 2),
        subcategories: Boolean(mask & 4),
        items: Boolean(mask & 8),
      },
      showIndividualEvents: Boolean(mask & 16),
    });
    const before = JSON.stringify(report);
    const drawing = categorySunburst(report, 800, 600);
    expect(JSON.stringify(report)).toBe(before);
    if (report.emptyReason) {
      expect(drawing.nodes).toEqual([]);
      return;
    }
    expect(drawing.radius).toBe(300);
    const topAngle = drawing.nodes
      .filter((node) => node.depth === 1)
      .reduce((sum, node) => sum + node.end - node.start, 0);
    expect(topAngle).toBeCloseTo(
      (2 * Math.PI * (report.totalAmount - report.ownAmount)) /
        report.totalAmount,
      12,
    );
    for (const value of drawing.nodes) {
      expect(value.value).toBe(value.node.amount);
      expect(value.path).toMatch(/^M/);
      expect(value.hit).toMatch(/^M/);
      expect(value.path).not.toMatch(/NaN|Infinity/);
    }
  },
);

it("uses retained radial boundaries, sorts siblings by amount and finds original identities through hidden ancestors", () => {
  const display = projectCategoryReport(categoryFixture(), {});
  const drawing = categorySunburst(display, 800, 600);
  expect(drawing.centerRadius).toBe(50);
  expect(
    drawing.nodes.filter((node) => node.depth === 1).map((node) => node.value),
  ).toEqual([500, 75]);
  const target = drawing.nodes.at(-1)!.node;
  expect(findCategoryNode(display.nodes, target.key)).toBe(target);
  expect(findCategoryNode(display.nodes, display.nodes[0]!.key)).toBe(
    display.nodes[0],
  );
  expect(findCategoryNode(display.nodes, "missing")).toBeNull();
  expect(findCategoryNode(display.nodes, null)).toBeNull();
  expect(categorySunburst(display, 0, 400).nodes).toEqual([]);
  expect(categorySunburst(display, 400, 0).nodes).toEqual([]);
});

it("formats recorded date-only labels in their locale without shifting the calendar day", () => {
  expect(categoryEventDate("2026-01-01", "en-US")).toBe("Jan 1");
  expect(categoryEventDate("2026-12-31", "es-ES")).toBe("31 dic");
});

it("orders legend siblings by amount without mutating prepared order or losing equal-value identities", () => {
  const nodes = projectCategoryReport(categoryFixture(), {}).nodes;
  const original = [...nodes];
  const sorted = categoryLegendNodes(nodes);
  expect(sorted.map((node) => node.amount)).toEqual([500, 75]);
  expect(sorted[0]).toBe(nodes[1]);
  expect(sorted[1]).toBe(nodes[0]);
  expect(nodes).toEqual(original);
  const tied = nodes.map((node) => ({ ...node, amount: 100 }));
  expect(categoryLegendNodes(tied)).toEqual(tied);
  expect(categoryLegendNodes([])).toEqual([]);
});

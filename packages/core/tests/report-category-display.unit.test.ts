import { describe, expect, it } from "vitest";
import { prepareCategoryReport } from "../src/report-category.js";
import {
  projectCategoryReport,
  type CategoryReportDisplayNode,
} from "../src/report-category-display.js";
import { prepareReportForecast } from "../src/report-forecast.js";
import { snapshot, history } from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";

function report(data = snapshot(), child = true) {
  if (child) {
    data.categories.push({
      ...data.categories[0]!,
      id: id(6),
      parentId: id(4),
      name: "Child",
    });
    data.flows[0]!.categoryId = id(6);
  }
  return prepareCategoryReport(
    prepareReportForecast(freeze({ data, committed: [], pending: [] }), {
      until: "2026-01-31",
      locale: "en-US",
      dark: false,
    }),
    { range: { start: "2026-01-01", end: "2026-01-31" }, locale: "en-US" },
  );
}
function all(
  nodes: readonly CategoryReportDisplayNode[],
): CategoryReportDisplayNode[] {
  return nodes.flatMap((node) => [node, ...all(node.children)]);
}
const combinations = Array.from({ length: 32 }, (_, mask) => ({
  displayLevels: {
    accounts: Boolean(mask & 1),
    categories: Boolean(mask & 2),
    subcategories: Boolean(mask & 4),
    items: Boolean(mask & 8),
  },
  showIndividualEvents: Boolean(mask & 16),
}));

describe("semantic category hierarchy display", () => {
  it.each(combinations)(
    "selects each level independently and preserves every minor unit: %j",
    (options) => {
      const source = report();
      const before = JSON.stringify(source);
      const result = projectCategoryReport(source, freeze(options));
      const { accounts, categories, subcategories, items } =
        options.displayLevels;
      const hidden = !accounts && !categories && !subcategories && !items;
      const expected = hidden
        ? []
        : [
            ...(accounts ? ["account"] : []),
            ...(categories ? ["category"] : []),
            ...(subcategories ? ["subcategory"] : []),
            ...(items ? ["flow"] : []),
            ...(options.showIndividualEvents ? ["event", "event"] : []),
          ];
      const nodes = all(result.nodes);
      expect(nodes.map((node) => node.kind)).toEqual(expected);
      expect(result.totalAmount).toBe(200);
      expect(
        result.ownAmount + nodes.reduce((sum, node) => sum + node.ownAmount, 0),
      ).toBe(200);
      expect(result.emptyReason).toBe(hidden ? "hidden-levels" : null);
      expect(result.events).toBe(source.events);
      expect(JSON.stringify(source)).toBe(before);
      for (const node of nodes) {
        const original = (function find(
          values: typeof source.nodes,
        ): (typeof source.nodes)[number] | undefined {
          for (const value of values) {
            if (value.key === node.key) return value;
            const found = find(value.children);
            if (found) return found;
          }
          return undefined;
        })(source.nodes)!;
        expect(node.events).toBe(original.events);
        expect(node.liveId).toBe(original.liveId);
        expect(node.amount).toBe(original.amount);
        expect(Object.isFrozen(node)).toBe(true);
        expect(Object.isFrozen(node.children)).toBe(true);
      }
    },
  );

  it("defaults to the full hierarchy, preserves names and makes event-name display explicit", () => {
    const source = report();
    const result = projectCategoryReport(source, {});
    expect(result.levels).toEqual({
      accounts: true,
      categories: true,
      subcategories: true,
      items: true,
    });
    expect(result.showIndividualEvents).toBe(true);
    expect(result.includeEventName).toBe(false);
    expect(all(result.nodes).map((node) => node.kind)).toEqual([
      "account",
      "category",
      "subcategory",
      "flow",
      "event",
      "event",
    ]);
    expect(
      projectCategoryReport(source, { includeEventName: true })
        .includeEventName,
    ).toBe(true);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.nodes)).toBe(true);
    expect(Object.isFrozen(result.levels)).toBe(true);
    expect(
      projectCategoryReport(source, { displayLevels: { items: false } }).levels,
    ).toEqual({
      accounts: true,
      categories: true,
      subcategories: true,
      items: false,
    });
  });

  it("keeps direct flows collapsed at the closest visible ancestor without inventing editable events", () => {
    const source = report(snapshot(), false);
    const result = projectCategoryReport(source, {
      showIndividualEvents: false,
      displayLevels: { items: false },
    });
    const nodes = all(result.nodes);
    expect(nodes.map((node) => [node.kind, node.ownAmount])).toEqual([
      ["account", 0],
      ["category", 200],
    ]);
    expect(nodes[1]!.events).toHaveLength(2);
    expect(nodes[1]!.liveId).toBe(id(4));
    const onlySubcategories = projectCategoryReport(source, {
      showIndividualEvents: false,
      displayLevels: {
        accounts: false,
        categories: false,
        subcategories: true,
        items: false,
      },
    });
    expect(onlySubcategories).toMatchObject({
      totalAmount: 200,
      ownAmount: 200,
      nodes: [],
      emptyReason: "no-visible-levels",
    });
  });

  it("preserves mixed direct and subcategory contributions when only subcategories are expanded", () => {
    const data = snapshot();
    const original = data.flows[0]!;
    data.flows.push({
      ...original,
      id: id(7),
      schedules: original.schedules.map((row) => ({
        ...row,
        id: id(8),
        flowId: id(7),
        amount: 50,
      })),
    });
    const result = projectCategoryReport(report(data), {
      showIndividualEvents: false,
      displayLevels: {
        accounts: false,
        categories: false,
        subcategories: true,
        items: false,
      },
    });
    expect(result).toMatchObject({
      totalAmount: 300,
      ownAmount: 100,
      emptyReason: null,
    });
    expect(
      result.nodes.map((node) => [node.kind, node.amount, node.ownAmount]),
    ).toEqual([["subcategory", 200, 200]]);
  });

  it("retains archived event inspection and never turns an archived flow group into an event", () => {
    const data = snapshot();
    const old = history();
    old.payOnDate = "2026-01-01";
    data.history.push(old);
    data.flows[0]!.schedules[0]!.resolvedPositions = [1];
    const source = report(data, false);
    const expanded = projectCategoryReport(source, {
      displayLevels: { items: false },
    });
    const event = all(expanded.nodes).find(
      (node) => node.kind === "event" && node.events[0]!.kind === "history",
    )!;
    expect(event.liveId).toBeNull();
    expect(event.events[0]).toMatchObject({
      kind: "history",
      history: { id: id(90) },
    });
    const collapsed = projectCategoryReport(source, {
      showIndividualEvents: false,
    });
    expect(
      all(collapsed.nodes).filter((node) => node.kind === "event"),
    ).toHaveLength(0);
    expect(
      all(collapsed.nodes)
        .filter((node) => node.kind === "flow")
        .map((node) => node.amount)
        .toSorted((a, b) => a - b),
    ).toEqual([75, 100]);
  });

  it("distinguishes absent expenses from zero-value events and explicitly hidden levels", () => {
    const empty = snapshot();
    empty.flows = [];
    const emptyReport = report(empty, false);
    expect(projectCategoryReport(emptyReport, {}).emptyReason).toBe(
      "no-expenses",
    );
    expect(
      projectCategoryReport(emptyReport, {
        displayLevels: {
          accounts: false,
          categories: false,
          subcategories: false,
          items: false,
        },
      }).emptyReason,
    ).toBe("hidden-levels");
    const zero = snapshot();
    zero.flows[0]!.schedules[0]!.amount = 0;
    const result = projectCategoryReport(report(zero), {});
    expect(result.emptyReason).toBe("zero-amount");
    expect(result.events).toHaveLength(2);
  });

  it("rejects invalid or financial-filter options instead of silently ignoring a new account selection", () => {
    const source = report();
    for (const input of [
      null,
      { extra: true },
      { hiddenAccounts: [] },
      { displayLevels: { accounts: "true" } },
      { displayLevels: { unknown: true } },
      { showIndividualEvents: 1 },
      { includeEventName: "yes" },
    ])
      expect(() => projectCategoryReport(source, input)).toThrow();
  });
});

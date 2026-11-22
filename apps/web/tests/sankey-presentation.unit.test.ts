import { expect, it } from "vitest";
import {
  sankeyHighlights,
  sankeyHistoryNode,
} from "../src/reports/sankey-selection.js";
import {
  sankeyDimensionControls,
  changeSankeyDimension,
} from "../src/reports/sankey-settings.js";
import { sankeyData, sankeyFixture } from "./report-sankey-fixture.js";

it("highlights only the selected downstream branch and stops income before the account", () => {
  const report = sankeyFixture({ displayLevels: { incomeCategories: true } });
  const original = JSON.stringify(report);
  const income = report.nodes.find(
    (node) =>
      node.kind === "entity" &&
      node.group.kind === "flow" &&
      node.events[0]!.direction === "income",
  )!;
  const account = report.nodes.find(
    (node) => node.kind === "entity" && node.group.kind === "account",
  )!;
  const highlight = sankeyHighlights(report, income.key)!;
  expect(highlight.nodes.has(income.key)).toBe(true);
  expect(highlight.nodes.has(account.key)).toBe(false);
  expect(highlight.nodes.size).toBe(2);
  expect(highlight.links.size).toBe(2);
  expect(
    [...highlight.links].every(
      (key) =>
        report.links.find((link) => link.key === key)!.direction === "income",
    ),
  ).toBe(true);
  const fromAccount = sankeyHighlights(report, account.key)!;
  expect(fromAccount.nodes.has(account.key)).toBe(true);
  expect(fromAccount.nodes.has(income.key)).toBe(false);
  expect(
    [...fromAccount.links].every(
      (key) =>
        report.links.find((link) => link.key === key)!.direction === "expense",
    ),
  ).toBe(true);
  const leaf = report.nodes.find(
    (node) =>
      node.kind === "entity" &&
      node.group.kind === "event" &&
      node.events[0]!.direction === "expense",
  )!;
  expect(sankeyHighlights(report, leaf.key)).toEqual({
    nodes: new Set([leaf.key]),
    links: new Set(),
  });
  expect(sankeyHighlights(report, null)).toBeNull();
  expect(sankeyHighlights(report, "missing")).toBeNull();
  expect(JSON.stringify(report)).toBe(original);
});

it("keeps a hidden account junction out of selection and income highlighting", () => {
  const report = sankeyFixture({ displayLevels: { accounts: false } });
  const junction = report.nodes.find((node) => node.kind === "junction")!;
  const income = report.nodes.find(
    (node) =>
      node.kind === "entity" &&
      node.group.kind === "flow" &&
      node.events[0]!.direction === "income",
  )!;
  expect(sankeyHighlights(report, junction.key)).toBeNull();
  const highlighted = sankeyHighlights(report, income.key)!;
  expect(highlighted.nodes.has(junction.key)).toBe(false);
  expect(
    report.links.some(
      (link) => highlighted.links.has(link.key) && link.target === junction.key,
    ),
  ).toBe(true);
  expect(sankeyHistoryNode(junction)).toBe(false);
});

it("stripes only original History event nodes", () => {
  const data = sankeyData();
  data.history[0]!.payOnDate = "2026-01-01";
  const report = sankeyFixture({}, data);
  const history = report.nodes.filter(sankeyHistoryNode);
  expect(history).toHaveLength(1);
  expect(history[0]!.events[0]!.kind).toBe("history");
  expect(history[0]!.kind === "entity" && history[0]!.group.kind).toBe("event");
  expect(
    report.nodes.some(
      (node) =>
        node.events.some((row) => row.kind === "history") &&
        !sankeyHistoryNode(node),
    ),
  ).toBe(true);
});

it("shows retained default slider positions and admits every slider step through strict saved preferences", () => {
  expect(
    sankeyDimensionControls({}, false).map((control) => control.percent),
  ).toEqual([10, 10, 30]);
  expect(
    sankeyDimensionControls({}, true).map((control) => control.percent),
  ).toEqual([10, 10, 15]);
  for (const mobile of [false, true]) {
    for (const control of sankeyDimensionControls({}, mobile)) {
      for (let percent = 0; percent <= 100; percent += 5) {
        const original = Object.freeze({
          nodePaddingEm: 1.21875,
          nodeWidthEm: 1.8125,
          columnSpacingEm: 10,
        });
        const changed = changeSankeyDimension(
          original,
          control.key,
          percent,
          mobile,
        )!;
        expect(changed).not.toBe(original);
        expect(sankeyFixture(changed).emptyReason).toBeNull();
        const resulting = sankeyDimensionControls(changed, mobile).find(
          (value) => value.key === control.key,
        )!;
        expect(resulting.percent).toBe(percent);
      }
    }
  }
});

it("widens the saved gap atomically, retains unrelated settings and rounds fractional minimums outward", () => {
  const changed = changeSankeyDimension(
    { showAmountsInDiagram: true, columnSpacingEm: 6.25 },
    "nodeWidthEm",
    100,
    false,
  )!;
  expect(changed.nodeWidthEm).toBe(12.5);
  expect(changed.columnSpacingEm).toBeGreaterThanOrEqual(15.5);
  expect(changed.showAmountsInDiagram).toBe(true);
  expect(sankeyFixture(changed).emptyReason).toBeNull();
  for (const mobile of [false, true]) {
    expect(
      changeSankeyDimension({}, "nodeWidthEm", 10, mobile)!.columnSpacingEm,
    ).toBe(mobile ? 10 : 13.75);
  }
  const precise = changeSankeyDimension(
    { nodeWidthEm: 3.2500000000000004 },
    "columnSpacingEm",
    0,
    false,
  )!;
  expect(precise.columnSpacingEm).toBeGreaterThan(6.25);
  expect(sankeyFixture(precise).emptyReason).toBeNull();
  const wide = sankeyDimensionControls({ nodeWidthEm: 12.5 }, true);
  expect(wide[2]!.percent).toBe(0);
});

it.each([NaN, Infinity, -Infinity, -1, 101])(
  "rejects an invalid slider value %s without changing preferences",
  (value) => {
    const original = Object.freeze({ showInnerLabels: false });
    expect(
      changeSankeyDimension(original, "nodePaddingEm", value, false),
    ).toBeNull();
    expect(original).toEqual({ showInnerLabels: false });
  },
);

import { expect, it } from "vitest";
import {
  sankeyChartColors,
  sankeyDrawingSettings,
  sankeyNodeLabel,
  sankeyPercentage,
  sankeyLayoutOrder,
} from "../src/reports/sankey-chart.js";
import { sankeyGeometry } from "../src/reports/sankey-geometry.js";
import {
  sankeyData,
  sankeyFixture,
  sankeyId,
  sankeyLevels,
} from "./report-sankey-fixture.js";

it("resolves retained font-scaled dimensions and label choices with a usable default gap", () => {
  expect(sankeyDrawingSettings({}, 1, false)).toEqual({
    fontSize: 13,
    nodeWidth: 29,
    nodePadding: 20,
    columnSpacing: 220,
    showInnerLabels: true,
    showAmounts: false,
    showPercentages: true,
    percentDecimals: 1,
  });
  expect(sankeyDrawingSettings({}, 1.5, true)).toMatchObject({
    fontSize: 20,
    nodeWidth: 44,
    nodePadding: 29,
    columnSpacing: 240,
  });
  expect(
    sankeyDrawingSettings({ nodeWidthEm: 12.5 }, 1, true).columnSpacing,
  ).toBe(248);
  expect(
    sankeyDrawingSettings(
      {
        nodeWidthEm: 2,
        nodePaddingEm: 2,
        columnSpacingEm: 10,
        showInnerLabels: false,
        showAmountsInDiagram: true,
        showPercentagesInDiagram: false,
        percentDecimals: 4,
      },
      1,
      false,
    ),
  ).toEqual({
    fontSize: 13,
    nodeWidth: 32,
    nodePadding: 32,
    columnSpacing: 160,
    showInnerLabels: false,
    showAmounts: true,
    showPercentages: false,
    percentDecimals: 4,
  });
});

it("assigns retained palette and income shades before filtering levels", () => {
  const complete = sankeyFixture({ displayLevels: { incomeCategories: true } });
  const colors = sankeyChartColors(complete);
  const account = complete.groups[0]!;
  expect(colors.get(account.key)).toBe("#3880ff");
  const income = account.children.find(
    (group) => group.events[0]!.direction === "income",
  )!;
  expect(colors.get(income.key)).toBe("#10b981");
  expect(colors.get(income.children[0]!.key)).toBe("#00a068");
  const expense = account.children.find(
    (group) => group.events[0]!.direction === "expense",
  )!;
  expect(colors.get(expense.key)).toBe("#5260ff");
  expect(
    colors.get(
      expense.children.find((child) => child.kind === "subcategory")!.key,
    ),
  ).toBe("#3880ff");
  const hidden = sankeyFixture({
    displayLevels: { accounts: false, expenseCategories: false },
  });
  expect(sankeyChartColors(hidden)).toEqual(colors);
});

it("formats exact, localized percentages without adding safe amounts into an unsafe number", () => {
  expect(sankeyPercentage(0, 0n, 4, "en-US")).toBe("0%");
  expect(sankeyPercentage(0, 1000n, 1, "en-US")).toBe("0.0%");
  expect(sankeyPercentage(1, 2000n, 1, "en-US")).toBe("<0.1%");
  expect(sankeyPercentage(1, 200n, 0, "en-US")).toBe("<1%");
  expect(sankeyPercentage(1, 16n, 1, "en-US")).toBe("6.3%");
  expect(
    sankeyPercentage(
      Number.MAX_SAFE_INTEGER,
      BigInt(Number.MAX_SAFE_INTEGER) * 2n,
      4,
      "en-US",
    ),
  ).toBe("50.0000%");
  expect(sankeyPercentage(1, 2000n, 1, "es-ES")).toBe("<0,1 %");
  expect(sankeyPercentage(1, 2n, 1, "es-ES")).toBe("50,0 %");
});

it("keeps first-seen child colors and retained column hints across individual and aggregate periods", () => {
  const data = sankeyData();
  data.categories.push({
    ...data.categories.find((category) => category.id === sankeyId(7))!,
    id: sankeyId(9),
    name: "Income child",
    parentId: sankeyId(7),
  });
  data.flows.find((flow) => flow.id === sankeyId(13))!.categoryId = sankeyId(9);
  const preferences = {
    displayLevels: { incomeCategories: true, incomeSubcategories: true },
  };
  const report = sankeyFixture(preferences, data);
  const colors = sankeyChartColors(report);
  const parent = report.groups[0]!.children.find(
    (group) => group.id === sankeyId(7),
  )!;
  const child = parent.children[0]!;
  expect(colors.get(parent.key)).toBe("#00a068");
  expect(colors.get(child.key)).toBe("#10b981");
  expect(colors.get(child.children[0]!.key)).toBe("#00a068");
  const settings = sankeyDrawingSettings({}, 1, false);
  const monthly = sankeyGeometry(report, settings, 0, 0);
  expect(monthly.innerWidth).toBe(8 * 220);
  const quarterly = sankeyGeometry(
    sankeyFixture(preferences, data, "quarterly"),
    settings,
    0,
    0,
  );
  expect(quarterly.innerWidth).toBe(7 * 220);
  expect(
    quarterly.nodes.some(
      (node) =>
        node.original.kind === "entity" && node.original.group.kind === "event",
    ),
  ).toBe(false);
});

it("keeps separate safe account values exact when their drawing-column total exceeds a safe number", () => {
  const data = sankeyData();
  data.history = [];
  data.accounts[0]!.balance = 0;
  data.accounts.push({ ...data.accounts[0]!, id: sankeyId(8), name: "Other" });
  data.flows = data.flows.filter((flow) => flow.id !== sankeyId(12));
  const income = data.flows.find((flow) => flow.id === sankeyId(13))!;
  income.schedules[0]!.amount = Number.MAX_SAFE_INTEGER;
  const expense = data.flows.find((flow) => flow.id === sankeyId(11))!;
  expense.accountId = sankeyId(8);
  expense.schedules = [
    { ...income.schedules[0]!, id: sankeyId(31), flowId: expense.id },
  ];
  const report = sankeyFixture(
    {
      displayLevels: { ...sankeyLevels, accounts: true },
      showIndividualIncomeEvents: false,
      showIndividualExpenseEvents: false,
    },
    data,
  );
  const drawing = sankeyGeometry(
    report,
    sankeyDrawingSettings({}, 1, false),
    500,
    120,
  );
  expect(drawing.nodes).toHaveLength(2);
  expect(drawing.links).toEqual([]);
  const colors = sankeyChartColors(report);
  for (const node of drawing.nodes) {
    expect(node.original.amount).toBe(Number.MAX_SAFE_INTEGER);
    expect(node.depthTotal).toBe(BigInt(Number.MAX_SAFE_INTEGER) * 2n);
    expect(node.height).toBe(210);
    expect(
      sankeyPercentage(node.original.amount, node.depthTotal, 1, "en-US"),
    ).toBe("50.0%");
    expect(colors.get(node.original.key)).toBe(
      node.original.events[0]!.direction === "income" ? "#3880ff" : "#5260ff",
    );
  }
});

it("labels original event dates and exact amounts independently of drawing values", () => {
  const report = sankeyFixture({
    includeIncomeEventName: true,
    includeExpenseEventName: true,
  });
  const settings = sankeyDrawingSettings(
    { showAmountsInDiagram: true },
    1,
    false,
  );
  const income = report.nodes.find(
    (node) =>
      node.kind === "entity" &&
      node.group.kind === "event" &&
      node.events[0]!.direction === "income",
  )!;
  const expense = report.nodes.find(
    (node) =>
      node.kind === "entity" &&
      node.group.kind === "event" &&
      node.events[0]!.direction === "expense",
  )!;
  expect(sankeyNodeLabel(income, report, settings, "USD", "en-US", 2000n)).toBe(
    "Synthetic income: Jan 5 ($10.00 · 50.0%)",
  );
  expect(
    sankeyNodeLabel(expense, report, settings, "USD", "en-US", 1000n),
  ).toContain(expense.events[0]!.name);
  const hidden = sankeyFixture({ displayLevels: { accounts: false } });
  const junction = hidden.nodes.find((node) => node.kind === "junction")!;
  expect(sankeyNodeLabel(junction, hidden, settings, "USD", "en-US", 0n)).toBe(
    "",
  );
  const ordinary = sankeyFixture();
  const event = ordinary.nodes.find(
    (node) => node.kind === "entity" && node.group.kind === "event",
  )!;
  const noValues = sankeyDrawingSettings(
    { showPercentagesInDiagram: false },
    1,
    false,
  );
  expect(
    sankeyNodeLabel(event, ordinary, noValues, "USD", "en-US", 0n),
  ).toMatch(/^Jan \d+$/);
  const group = ordinary.nodes.find(
    (node) => node.kind === "entity" && node.group.kind === "flow",
  )!;
  expect(sankeyNodeLabel(group, ordinary, noValues, "USD", "en-US", 0n)).toBe(
    group.kind === "entity" ? group.group.name : "",
  );
  const names = ordinary.nodes.map(sankeyLayoutOrder);
  expect(new Set(names).size).toBe(names.length);
  expect(sankeyLayoutOrder(junction)).toMatch(/^account-/);
});

it("copies drawing state, retains bounded node/link geometry and leaves financial memberships untouched", () => {
  const report = sankeyFixture({ displayLevels: { incomeCategories: true } });
  const before = JSON.stringify(report),
    settings = sankeyDrawingSettings({}, 1, false);
  const drawing = sankeyGeometry(report, settings, 500, 120);
  expect(drawing.margin).toEqual({ left: 60, right: 135, top: 30, bottom: 30 });
  expect(drawing.innerHeight).toBe(440);
  expect(drawing.height).toBe(500);
  expect(drawing.width).toBe(
    new Set(report.nodes.map((node) => node.rank)).size * 220 + 195,
  );
  expect(drawing.nodes).toHaveLength(report.nodes.length);
  expect(drawing.links).toHaveLength(report.links.length);
  for (const node of drawing.nodes) {
    expect(report.nodes).toContain(node.original);
    expect(node.x).toBeGreaterThanOrEqual(-0.000001);
    expect(node.y).toBeGreaterThanOrEqual(-0.000001);
    expect(node.x + node.width).toBeLessThanOrEqual(
      drawing.innerWidth + 0.000001,
    );
    expect(node.y + node.height).toBeLessThanOrEqual(
      drawing.innerHeight + 0.000001,
    );
    expect(node.width).toBe(29);
    expect(node.depthTotal).toBeGreaterThan(0n);
    expect(node.labelX).toBe(node.x + node.width + 8);
    expect(node.labelY).toBeCloseTo(node.y + node.height / 2, 10);
    expect(Object.isFrozen(node)).toBe(true);
  }
  for (const link of drawing.links) {
    expect(link.path).toMatch(/^M/);
    expect(link.path).not.toMatch(/NaN|Infinity/);
    expect(link.width).toBeGreaterThanOrEqual(1);
    expect(report.links).toContain(link.original);
    expect(Object.isFrozen(link)).toBe(true);
  }
  expect(Object.isFrozen(drawing.nodes)).toBe(true);
  expect(Object.isFrozen(drawing.links)).toBe(true);
  expect(Object.isFrozen(drawing)).toBe(true);
  expect(JSON.stringify(report)).toBe(before);
  expect(sankeyGeometry(report, settings, 500, 120)).toEqual(drawing);
});

it("keeps hidden account junctions at zero width and preserves their incoming/outgoing paths", () => {
  const report = sankeyFixture({ displayLevels: { accounts: false } });
  const drawing = sankeyGeometry(
    report,
    sankeyDrawingSettings({ showInnerLabels: false }, 1, false),
    400,
    80,
  );
  const junction = drawing.nodes.find(
    (node) => node.original.kind === "junction",
  )!;
  expect(junction.width).toBe(0);
  expect(junction.showLabel).toBe(false);
  expect(junction.depthTotal).toBe(0n);
  const inputs = drawing.links.filter(
      (link) => link.original.target === junction.original.key,
    ),
    outputs = drawing.links.filter(
      (link) => link.original.source === junction.original.key,
    );
  expect(inputs.length).toBeGreaterThan(0);
  expect(outputs.length).toBeGreaterThan(0);
  expect(
    inputs.every(
      (link) => link.sourceX < junction.x && link.targetX === junction.x,
    ),
  ).toBe(true);
  expect(
    outputs.every(
      (link) => link.sourceX === junction.x && link.targetX > junction.x,
    ),
  ).toBe(true);
  expect(
    drawing.nodes.some(
      (node) => node.original.kind === "entity" && !node.showLabel,
    ),
  ).toBe(true);
  expect(drawing.nodes.some((node) => node.showLabel)).toBe(true);
});

it.each(["incomeItems", "expenseCategories"] as const)(
  "centers one visible %s column between its hidden routing boundary and viewport",
  (level) => {
    const report = sankeyFixture({
      displayLevels: { ...sankeyLevels, [level]: true },
      showIndividualIncomeEvents: false,
      showIndividualExpenseEvents: false,
    });
    const drawing = sankeyGeometry(
      report,
      sankeyDrawingSettings({}, 1, false),
      0,
      0,
    );
    const entity = drawing.nodes.find(
        (node) => node.original.kind === "entity",
      )!,
      junction = drawing.nodes.find(
        (node) => node.original.kind === "junction",
      )!;
    expect(entity.x).toBe((drawing.innerWidth - entity.width) / 2);
    expect(junction.x).toBe(level === "incomeItems" ? drawing.innerWidth : 0);
    expect(drawing.links.every((link) => link.targetX > link.sourceX)).toBe(
      true,
    );
  },
);

it("handles a junction sharing another account's visible depth without losing either identity", () => {
  const data = sankeyData();
  data.accounts.push({ ...data.accounts[0]!, id: sankeyId(8), name: "Other" });
  data.flows.find((flow) => flow.categoryId === sankeyId(7))!.accountId =
    sankeyId(8);
  const report = sankeyFixture(
    { displayLevels: { accounts: false }, showIndividualIncomeEvents: false },
    data,
  );
  const drawing = sankeyGeometry(
    report,
    sankeyDrawingSettings({}, 1, false),
    400,
    40,
  );
  const junctions = drawing.nodes.filter(
    (node) => node.original.kind === "junction",
  );
  expect(junctions).toHaveLength(2);
  expect(new Set(junctions.map((node) => node.original.key)).size).toBe(2);
  for (const node of junctions) expect(Number.isFinite(node.x)).toBe(true);
  expect(drawing.links.every((link) => !/NaN|Infinity/.test(link.path))).toBe(
    true,
  );
});

it("lays out link-free account totals without dividing by an absent column interval", () => {
  const report = sankeyFixture({
    displayLevels: { ...sankeyLevels, accounts: true },
    showIndividualIncomeEvents: false,
    showIndividualExpenseEvents: false,
  });
  const drawing = sankeyGeometry(
    report,
    sankeyDrawingSettings({}, 1, false),
    500,
    120,
  );
  expect(drawing.width).toBe(415);
  expect(drawing.links).toEqual([]);
  expect(drawing.nodes).toHaveLength(1);
  expect(drawing.nodes[0]).toMatchObject({
    x: 0,
    y: 0,
    width: 29,
    height: 440,
    depth: 0,
    showLabel: true,
    depthTotal: 1000n,
  });
});

it("keeps empty and zero-value graphs finite and accepts the largest safe amount without mutating it", () => {
  const empty = sankeyData();
  empty.flows = [];
  empty.history = [];
  const settings = sankeyDrawingSettings({}, 1, false);
  expect(
    sankeyGeometry(sankeyFixture({}, empty), settings, 0, -1).nodes,
  ).toEqual([]);
  const data = sankeyData();
  data.accounts[0]!.balance = 0;
  for (const flow of data.flows)
    for (const schedule of flow.schedules) schedule.amount = 0;
  const zero = sankeyGeometry(sankeyFixture({}, data), settings, 0, 0);
  expect(zero.nodes).toEqual([]);
  expect(zero.links).toEqual([]);
  data.flows.find(
    (flow) => flow.categoryId === sankeyId(7),
  )!.schedules[0]!.amount = Number.MAX_SAFE_INTEGER;
  const large = sankeyFixture({}, data),
    drawing = sankeyGeometry(large, settings, 500, 160);
  expect(large.income).toBe(Number.MAX_SAFE_INTEGER);
  expect(
    drawing.nodes.every((node) =>
      [node.x, node.y, node.width, node.height].every(Number.isFinite),
    ),
  ).toBe(true);
  expect(drawing.links.every((link) => !/NaN|Infinity/.test(link.path))).toBe(
    true,
  );
});

it("keeps every level/detail combination finite with exact original path amounts", () => {
  const levels = Object.keys(sankeyLevels);
  for (let mask = 0; mask < 512; mask++) {
    const report = sankeyFixture({
      displayLevels: Object.fromEntries(
        levels.map((key, index) => [key, Boolean(mask & (1 << index))]),
      ),
      showIndividualIncomeEvents: Boolean(mask & 128),
      showIndividualExpenseEvents: Boolean(mask & 256),
    });
    const drawing = sankeyGeometry(
      report,
      sankeyDrawingSettings({}, 0.5, true),
      0,
      0,
    );
    expect(drawing.fontSize).toBe(10);
    expect(drawing.nodes.length).toBe(
      report.emptyReason ? 0 : report.nodes.length,
    );
    for (const node of drawing.nodes)
      expect(
        [node.x, node.y, node.width, node.height].every(Number.isFinite),
      ).toBe(true);
    for (const link of drawing.links) {
      expect(link.path).not.toMatch(/NaN|Infinity/);
      expect(link.original.amount).toBe(
        link.original.events.reduce(
          (sum, row) => sum + Math.abs(row.amount),
          0,
        ),
      );
    }
  }
});

it("recognizes a zero-value visible direction when the positive direction is hidden", () => {
  const data = sankeyData();
  for (const flow of data.flows)
    if (flow.categoryId !== sankeyId(7))
      for (const schedule of flow.schedules) schedule.amount = 0;
  const report = sankeyFixture(
    {
      displayLevels: { ...sankeyLevels, expenseItems: true },
      showIndividualIncomeEvents: false,
      showIndividualExpenseEvents: false,
    },
    data,
  );
  expect(report.income).toBe(1000);
  expect(report.expense).toBe(0);
  const drawing = sankeyGeometry(
    report,
    sankeyDrawingSettings({}, 1, false),
    500,
    0,
  );
  expect(
    drawing.nodes.every((node) =>
      [node.x, node.y, node.width, node.height].every(Number.isFinite),
    ),
  ).toBe(true);
  expect(drawing.links.every((link) => !/NaN|Infinity/.test(link.path))).toBe(
    true,
  );
});

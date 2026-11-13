import { describe, expect, it } from "vitest";
import {
  prepareSankeyReport,
  type SankeyReport,
} from "../src/report-sankey.js";
import { prepareReportForecast } from "../src/report-forecast.js";
import type { ReportGroupNode } from "../src/report-groups.js";
import { snapshot, history } from "./budget-occurrences-fixture.js";
import { freeze, id, monthly } from "./fixtures.js";

const options = { period: "monthly", today: "2026-01-12", offset: 0 };
const allLevels = {
  incomeCategories: true,
  incomeSubcategories: true,
  incomeItems: true,
  accounts: true,
  expenseCategories: true,
  expenseSubcategories: true,
  expenseItems: true,
};
function dataFixture() {
  const data = snapshot(),
    template = data.flows[0]!,
    schedule = template.schedules[0]!;
  data.categories = [
    {
      ...data.categories[0]!,
      id: id(4),
      name: "Expenses",
      type: "expense",
      parentId: null,
    },
    {
      ...data.categories[0]!,
      id: id(5),
      name: "Daily expenses",
      type: "expense",
      parentId: id(4),
    },
    {
      ...data.categories[0]!,
      id: id(6),
      name: "Income",
      type: "income",
      parentId: null,
    },
    {
      ...data.categories[0]!,
      id: id(7),
      name: "Other income",
      type: "income",
      parentId: id(6),
    },
  ];
  data.flows = [1000, 2000, 400, 600].map((amount, index) => ({
    ...template,
    id: id(40 + index),
    name: `Synthetic flow ${index + 1}`,
    categoryId: id([6, 7, 4, 5][index]!),
    schedules: [
      {
        ...schedule,
        id: id(60 + index),
        flowId: id(40 + index),
        amount,
        kind: "one-time",
        oneTimeDate: `2026-01-0${index + 5}`,
        startDate: null,
        endDate: null,
        intervalEvery: null,
        monthDays: [],
        weekdays: [],
      },
    ],
  }));
  return data;
}
function forecast(data = dataFixture()) {
  return prepareReportForecast(freeze({ data, committed: [], pending: [] }), {
    until: "2026-12-31",
    locale: "en-US",
    dark: false,
  });
}
function descendants(nodes: readonly ReportGroupNode[]): ReportGroupNode[] {
  return nodes.flatMap((node) => [node, ...descendants(node.children)]);
}
function entity(
  report: SankeyReport,
  kind: ReportGroupNode["kind"],
  identifier: string,
) {
  const node = report.nodes.find(
    (value) =>
      value.kind === "entity" &&
      value.group.kind === kind &&
      value.group.id === identifier,
  );
  if (!node || node.kind !== "entity")
    throw new Error("Expected visible entity");
  return node;
}
function linked(report: SankeyReport, source: string, target: string) {
  return report.links.find(
    (link) => link.source === source && link.target === target,
  )!;
}

describe("immutable Sankey membership and projection", () => {
  it("keeps exact branching income, expense and account values with original event identities", () => {
    const source = forecast(),
      before = JSON.stringify(source);
    const result = prepareSankeyReport(
      source,
      freeze({ ...options, preferences: { displayLevels: allLevels } }),
    );
    expect(result).toMatchObject({
      income: 3000,
      expense: 1000,
      net: 2000,
      emptyReason: null,
    });
    expect(result.nodes).toHaveLength(13);
    expect(result.links).toHaveLength(13);
    const account = entity(result, "account", id(3)),
      income = entity(result, "category", id(6)),
      expense = entity(result, "category", id(4));
    expect(account.amount).toBe(3000);
    expect(account.group.amount).toBe(2000);
    expect(income.amount).toBe(3000);
    expect(expense.amount).toBe(1000);
    expect(expense.group.amount).toBe(-1000);
    const expenseChild = entity(result, "subcategory", id(5));
    expect(expenseChild.group.amount).toBe(-600);
    expect(linked(result, account.key, expense.key).amount).toBe(1000);
    expect(linked(result, expense.key, expenseChild.key).amount).toBe(600);
    expect(
      linked(result, income.key, entity(result, "subcategory", id(7)).key)
        .amount,
    ).toBe(2000);
    for (const node of result.nodes) {
      expect(Object.isFrozen(node)).toBe(true);
      expect(Object.isFrozen(node.events)).toBe(true);
      for (const row of node.events)
        expect(source.rows.find((value) => value.key === row.key)).toBe(row);
    }
    for (const link of result.links) {
      expect(Object.isFrozen(link)).toBe(true);
      expect(Object.isFrozen(link.events)).toBe(true);
    }
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.nodes)).toBe(true);
    expect(Object.isFrozen(result.links)).toBe(true);
    expect(Object.isFrozen(result.legend)).toBe(true);
    expect(Object.isFrozen(result.levels)).toBe(true);
    expect(JSON.stringify(source)).toBe(before);
    expect(
      prepareSankeyReport(source, {
        ...options,
        preferences: { displayLevels: allLevels },
      }),
    ).toEqual(result);
  });

  it("preserves every branch through an invisible account junction without allocating income to expenses", () => {
    const data = dataFixture();
    data.categories[1]!.parentId = null;
    const result = prepareSankeyReport(forecast(data), {
      ...options,
      preferences: {
        displayLevels: { accounts: false },
        showIndividualIncomeEvents: false,
        showIndividualExpenseEvents: false,
      },
    });
    const junction = result.nodes.find((node) => node.kind === "junction")!;
    expect(junction).toMatchObject({ kind: "junction", amount: 3000, rank: 4 });
    expect(junction).not.toHaveProperty("group");
    expect(
      result.links
        .filter((link) => link.target === junction.key)
        .map((link) => link.amount)
        .sort((a, b) => a - b),
    ).toEqual([1000, 2000]);
    expect(
      result.links
        .filter((link) => link.source === junction.key)
        .map((link) => link.amount)
        .sort((a, b) => a - b),
    ).toEqual([400, 600]);
    expect(
      result.links.every((link) =>
        link.events.every((row) => row.direction === link.direction),
      ),
    ).toBe(true);
    expect(result.legend.map((node) => node.kind)).toEqual([
      "flow",
      "flow",
      "category",
      "category",
    ]);
    expect(entity(result, "flow", id(40)).amount).toBe(1000);
    expect(entity(result, "flow", id(41)).amount).toBe(2000);
    expect(entity(result, "category", id(4)).amount).toBe(400);
    expect(entity(result, "category", id(5)).amount).toBe(600);
  });

  it("keeps amounts and acyclic event memberships across all 128 level choices and four detail choices", () => {
    const source = forecast();
    const amounts: Record<string, number> = {
      [`category:${id(4)}`]: 1000,
      [`subcategory:${id(5)}`]: 600,
      [`category:${id(6)}`]: 3000,
      [`subcategory:${id(7)}`]: 2000,
      ...Object.fromEntries(
        [1000, 2000, 400, 600].flatMap((amount, index) => [
          [`flow:${id(40 + index)}`, amount],
          [`event:${id(60 + index)}:1`, amount],
        ]),
      ),
    };
    const eventAmounts = new Map(
      source.rows.map((row) => [row.key, amounts[`event:${row.key}`]!]),
    );
    for (let mask = 0; mask < 128; mask++)
      for (const income of [false, true])
        for (const expense of [false, true]) {
          const levels = Object.fromEntries(
            Object.keys(allLevels).map((key, index) => [
              key,
              Boolean(mask & (1 << index)),
            ]),
          );
          const result = prepareSankeyReport(source, {
            ...options,
            preferences: {
              displayLevels: levels,
              showIndividualIncomeEvents: income,
              showIndividualExpenseEvents: expense,
            },
          });
          expect([result.income, result.expense, result.net]).toEqual([
            3000, 1000, 2000,
          ]);
          if (mask === 0) {
            expect(result.emptyReason).toBe("hidden-levels");
            expect(result.nodes).toEqual([]);
            expect(result.links).toEqual([]);
            expect(result.legend).toEqual([]);
            continue;
          }
          const nodes = new Map(result.nodes.map((node) => [node.key, node]));
          for (const node of result.nodes) {
            expect(node.amount).toBe(
              node.kind === "junction" || node.group.kind === "account"
                ? 3000
                : amounts[`${node.group.kind}:${node.group.id}`],
            );
          }
          for (const link of result.links) {
            const start = nodes.get(link.source)!,
              end = nodes.get(link.target)!;
            expect(start.rank).toBeLessThan(end.rank);
            expect(link.amount).toBe(
              link.events.reduce(
                (sum, row) => sum + eventAmounts.get(row.key)!,
                0,
              ),
            );
            expect(new Set(link.events.map((row) => row.key)).size).toBe(
              link.events.length,
            );
            for (const row of link.events) {
              expect(start.events).toContain(row);
              expect(end.events).toContain(row);
            }
          }
          for (const node of descendants(result.legend)) {
            expect(Object.isFrozen(node)).toBe(true);
            expect(Object.isFrozen(node.children)).toBe(true);
            expect(nodes.get(node.key)?.kind).toBe("entity");
          }
        }
  });

  it.each([3, 12])(
    "collapses monthly interval %i event detail while retaining the flow-to-account contribution",
    (intervalEvery) => {
      const data = dataFixture(),
        flow = data.flows[0]!;
      flow.schedules[0] = {
        ...flow.schedules[0]!,
        kind: "monthly",
        oneTimeDate: null,
        startDate: "2026-01-01",
        intervalEvery,
        monthDays: [5],
        weekdays: [],
      };
      const result = prepareSankeyReport(forecast(data), options);
      const source = entity(result, "flow", flow.id),
        account = entity(result, "account", id(3));
      expect(source.amount).toBe(1000);
      expect(linked(result, source.key, account.key)).toMatchObject({
        amount: 1000,
        direction: "income",
      });
      expect(linked(result, source.key, account.key).events).toEqual(
        source.events,
      );
      expect(
        result.nodes.some(
          (node) =>
            node.kind === "entity" &&
            node.group.kind === "event" &&
            node.events[0]!.key === `${id(60)}:1`,
        ),
      ).toBe(false);
      expect(
        descendants(result.legend).some(
          (node) => node.kind === "event" && node.id === `${id(60)}:1`,
        ),
      ).toBe(false);
    },
  );

  it.each(["quarterly", "yearly"])(
    "suppresses individual nodes for %s periods without losing totals",
    (period) => {
      const result = prepareSankeyReport(forecast(), {
        ...options,
        period,
        preferences: {
          includeIncomeEventName: true,
          includeExpenseEventName: true,
        },
      });
      expect(result).toMatchObject({
        income: 3000,
        expense: 1000,
        net: 2000,
        detail: "aggregate",
        includeIncomeEventName: true,
        includeExpenseEventName: true,
      });
      expect(
        descendants(result.legend).some((node) => node.kind === "event"),
      ).toBe(false);
      expect(
        result.nodes.some(
          (node) => node.kind === "entity" && node.group.kind === "event",
        ),
      ).toBe(false);
      expect(
        result.links
          .filter(
            (link) => link.target === entity(result, "account", id(3)).key,
          )
          .map((link) => link.amount)
          .sort((a, b) => a - b),
      ).toEqual([1000, 2000]);
    },
  );

  it("retains same-position schedules as distinct events under one flow", () => {
    const data = dataFixture(),
      flow = data.flows[0]!;
    flow.schedules.push({ ...flow.schedules[0]!, id: id(64), amount: 333 });
    const result = prepareSankeyReport(forecast(data), options);
    const events = result.nodes.filter(
      (node) =>
        node.kind === "entity" &&
        node.group.kind === "event" &&
        node.events[0]!.kind === "occurrence" &&
        node.events[0]!.occurrence.flowId === flow.id,
    );
    expect(events.map((node) => node.events[0]!.key)).toEqual([
      `${id(60)}:1`,
      `${id(64)}:1`,
    ]);
    expect(events.map((node) => node.amount)).toEqual([1000, 333]);
    expect(entity(result, "flow", flow.id).amount).toBe(1333);
  });

  it("keeps frozen orphan labels and schedule eligibility independent of current entities", () => {
    const data = dataFixture(),
      archived = history();
    data.history = [
      {
        ...archived,
        flowId: null,
        categoryId: null,
        accountId: null,
        payOnDate: "2026-01-09",
        transactionIds: [],
        categorySnapshot: { ...archived.categorySnapshot, type: "income" },
        amount: 123,
        scheduleSnapshot: {
          ...archived.scheduleSnapshot,
          timing: monthly({ intervalEvery: 3 }),
        },
      },
    ];
    const source = forecast(data),
      result = prepareSankeyReport(source, {
        ...options,
        preferences: { displayLevels: allLevels },
      });
    const old = source.rows.find((row) => row.kind === "history")!;
    const recorded = result.nodes.find(
      (node) =>
        node.kind === "entity" &&
        node.group.kind === "flow" &&
        node.events.includes(old),
    )!;
    expect(recorded).toMatchObject({
      amount: 123,
      kind: "entity",
      group: { name: "Synthetic frozen", liveId: null },
    });
    expect(recorded.events[0]).toBe(old);
    expect(result.legend.map((node) => node.name)).toContain(
      "Synthetic original account",
    );
    expect(
      result.nodes.some(
        (node) =>
          node.kind === "entity" &&
          node.group.kind === "event" &&
          node.events.includes(old),
      ),
    ).toBe(false);
    expect(
      result.links.find(
        (link) => link.source === recorded.key && link.events.includes(old),
      )?.amount,
    ).toBe(123);
  });

  it("uses the same visible membership for headline, graph and legend while navigation keeps full bounds", () => {
    const data = dataFixture();
    data.accounts.push({ ...data.accounts[0]!, id: id(8), name: "Savings" });
    data.flows[0]!.accountId = id(8);
    data.flows[1]!.accountId = id(8);
    data.flows[1]!.schedules[0]!.oneTimeDate = "2026-03-06";
    const source = forecast(data),
      all = prepareSankeyReport(source, options);
    const hidden = prepareSankeyReport(source, {
      ...options,
      preferences: {
        hiddenAccounts: [
          { kind: "account", budgetId: data.budgetId, accountId: id(8) },
          { kind: "account", budgetId: id(99), accountId: id(3) },
        ],
      },
    });
    expect(hidden).toMatchObject({ income: 0, expense: 1000, net: -1000 });
    expect(hidden.navigation).toEqual(all.navigation);
    expect(hidden.navigation.nextRange).not.toBeNull();
    expect(hidden.events).toHaveLength(2);
    expect(
      hidden.nodes.every((node) =>
        node.events.every((row) => row.direction === "expense"),
      ),
    ).toBe(true);
    expect(hidden.legend).toHaveLength(1);
    expect(hidden.legend[0]!.amount).toBe(-1000);
  });

  it("keeps same-name archived flows distinct when their entire live catalog is gone", () => {
    const data = snapshot(),
      archived = history();
    data.flows = [];
    data.accounts = [];
    data.categories = [];
    data.history = [400, 600].map((amount, index) => ({
      ...archived,
      id: id(90 + index),
      name: "Recorded name",
      amount: -amount,
      flowId: null,
      categoryId: null,
      accountId: null,
      scheduleId: id(100 + index),
      payOnDate: "2026-01-04",
      transactionIds: [],
      scheduleSnapshot: {
        ...archived.scheduleSnapshot,
        id: id(100 + index),
        flowId: id(70 + index),
      },
    }));
    const source = forecast(data),
      result = prepareSankeyReport(source, options);
    const flows = result.nodes.filter(
      (node) => node.kind === "entity" && node.group.kind === "flow",
    );
    expect(flows).toHaveLength(2);
    expect(flows.map((node) => node.amount)).toEqual([400, 600]);
    expect(new Set(flows.map((node) => node.key)).size).toBe(2);
    for (const node of flows) {
      expect(node).toMatchObject({
        kind: "entity",
        group: { name: "Recorded name", liveId: null },
      });
      expect(node.events).toHaveLength(1);
      expect(source.rows).toContain(node.events[0]);
      expect(
        result.links.find((link) => link.target === node.key)?.events,
      ).toEqual(node.events);
    }
    expect(result).toMatchObject({ income: 0, expense: 1000, net: -1000 });
    expect(entity(result, "category", id(4))).toMatchObject({
      amount: 1000,
      group: { name: "Synthetic original category", liveId: null },
    });
    expect(
      descendants(result.legend).filter((node) => node.kind === "event"),
    ).toHaveLength(2);
  });

  it("distinguishes no data, hidden levels, no applicable levels and zero amounts", () => {
    const data = dataFixture();
    data.flows = [];
    expect(prepareSankeyReport(forecast(data), options).emptyReason).toBe(
      "no-events",
    );
    const onlyIncome = Object.fromEntries(
      Object.keys(allLevels).map((key) => [key, key === "incomeCategories"]),
    );
    const expenses = dataFixture();
    expenses.flows = expenses.flows.slice(2);
    const noVisible = prepareSankeyReport(forecast(expenses), {
      ...options,
      preferences: {
        displayLevels: onlyIncome,
        showIndividualExpenseEvents: false,
      },
    });
    expect(noVisible.emptyReason).toBe("no-visible-levels");
    expect(noVisible.nodes).toEqual([]);
    const zeros = dataFixture();
    for (const flow of zeros.flows) flow.schedules[0]!.amount = 0;
    const zero = prepareSankeyReport(forecast(zeros), options);
    expect(zero.emptyReason).toBe("zero-amount");
    expect(zero.events).toHaveLength(4);
    expect(zero.nodes.every((node) => node.amount === 0)).toBe(true);
  });

  it("keeps safe integer bounds without overflowing a cancelling account total", () => {
    const data = snapshot(),
      archived = history();
    data.flows = [];
    data.accounts = [];
    data.categories = [];
    data.history = [Number.MAX_SAFE_INTEGER, -Number.MAX_SAFE_INTEGER].map(
      (amount, index) => ({
        ...archived,
        id: id(90 + index * 2),
        flowId: null,
        categoryId: null,
        accountId: null,
        scheduleId: id(91 + index * 2),
        payOnDate: "2026-01-09",
        amount,
        transactionIds: [],
        categorySnapshot: {
          ...archived.categorySnapshot,
          type: index === 0 ? "income" : "expense",
        },
        scheduleSnapshot: {
          ...archived.scheduleSnapshot,
          id: id(91 + index * 2),
        },
      }),
    );
    const result = prepareSankeyReport(forecast(data), {
      ...options,
      preferences: { displayLevels: allLevels },
    });
    expect(result).toMatchObject({
      income: Number.MAX_SAFE_INTEGER,
      expense: Number.MAX_SAFE_INTEGER,
      net: 0,
    });
    expect(entity(result, "account", id(3))).toMatchObject({
      amount: Number.MAX_SAFE_INTEGER,
      group: { amount: 0 },
    });
    expect(
      result.nodes.filter(
        (node) => node.kind === "entity" && node.group.kind === "category",
      ),
    ).toHaveLength(2);
  });

  it.each([
    { period: "unknown" },
    { offset: 0.5 },
    { today: "2026-02-30" },
    { locale: "not_a_locale" },
    { preferences: { displayLevels: { unexpected: true } } },
    { preferences: { percentDecimals: 5 } },
    { preferences: { nodeWidthEm: 10, columnSpacingEm: 12 } },
    { preferences: { showIndividualIncomeEvents: "yes" } },
  ])(
    "rejects invalid options without relaxing the shared preference contract: %j",
    (patch) => {
      expect(() =>
        prepareSankeyReport(forecast(), { ...options, ...patch }),
      ).toThrow();
    },
  );
});

it.each([false, true])(
  "keeps subcategories before direct flows when levels promote descendants: reverse=%s",
  (reverse) => {
    const data = dataFixture();
    data.categories.find((category) => category.id === id(5))!.name =
      "Z subcategory";
    data.flows.find((flow) => flow.id === id(42))!.name = "A direct flow";
    data.flows.find((flow) => flow.id === id(43))!.name = "Z child flow";
    if (reverse)
      data.flows.find((flow) => flow.id === id(43))!.schedules[0]!.oneTimeDate =
        "2026-01-01";
    const result = prepareSankeyReport(forecast(data), {
      ...options,
      preferences: { displayLevels: allLevels },
    });
    const expense = descendants(result.legend).find(
      (group) => group.id === id(4),
    )!;
    expect(expense.children.map((group) => group.kind)).toEqual([
      "subcategory",
      "flow",
    ]);
    const hidden = prepareSankeyReport(forecast(data), {
      ...options,
      preferences: {
        displayLevels: { ...allLevels, expenseSubcategories: false },
      },
    });
    const promoted = descendants(hidden.legend).find(
      (group) => group.id === id(4),
    )!;
    expect(promoted.children.map((group) => group.id)).toEqual([
      id(43),
      id(42),
    ]);
    expect(promoted.amount).toBe(-1000);
  },
);

it("sorts multiple subcategories by name before direct flows", () => {
  const data = dataFixture();
  const child = data.categories.find((category) => category.id === id(5))!;
  child.name = "Z child";
  data.categories.push({ ...child, id: id(8), name: "A child" });
  const flow = data.flows.find((value) => value.id === id(43))!;
  data.flows.push({
    ...flow,
    id: id(44),
    name: "Other child flow",
    categoryId: id(8),
    schedules: [
      { ...flow.schedules[0]!, id: id(64), flowId: id(44), amount: 200 },
    ],
  });
  const result = prepareSankeyReport(forecast(data), {
    ...options,
    preferences: { displayLevels: allLevels },
  });
  const expense = descendants(result.legend).find(
    (group) => group.id === id(4),
  )!;
  expect(expense.children.map((group) => group.name)).toEqual([
    "A child",
    "Z child",
    "Synthetic flow 3",
  ]);
  expect(expense.amount).toBe(-1200);
});

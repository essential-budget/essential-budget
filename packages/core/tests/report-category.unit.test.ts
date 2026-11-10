import { describe, expect, it } from "vitest";
import {
  prepareCategoryReport,
  type CategoryReportNode,
} from "../src/report-category.js";
import { prepareReportForecast } from "../src/report-forecast.js";
import {
  snapshot,
  history,
  payment,
  metadata,
} from "./budget-occurrences-fixture.js";
import { freeze, id } from "./fixtures.js";

const options = {
  range: { start: "2026-01-01", end: "2026-01-31" },
  locale: "en-US",
};
function prepared(data = snapshot()) {
  return prepareReportForecast(freeze({ data, committed: [], pending: [] }), {
    until: "2026-01-31",
    locale: "en-US",
    dark: false,
  });
}
function all(nodes: readonly CategoryReportNode[]): CategoryReportNode[] {
  return nodes.flatMap((node) => [node, ...all(node.children)]);
}
function archived(number = 90, amount = -75) {
  const row = history();
  return {
    ...row,
    id: id(number),
    accountId: null,
    categoryId: null,
    flowId: null,
    scheduleId: id(number + 1),
    payOnDate: "2026-01-01",
    dueDate: "2026-01-01",
    paidDate: "2026-01-01",
    amount,
    scheduleSnapshot: { ...row.scheduleSnapshot, id: id(number + 1) },
    transactionIds: [],
  };
}
function addFlow(
  data: ReturnType<typeof snapshot>,
  number: number,
  patch: {
    accountId?: string;
    categoryId?: string;
    name?: string;
    amount?: number;
  } = {},
) {
  const template = data.flows[0]!;
  const schedule = template.schedules[0]!;
  if (schedule.kind !== "monthly") throw new Error("Expected monthly fixture");
  data.flows.push({
    ...template,
    id: id(number),
    name: patch.name ?? template.name,
    accountId: patch.accountId ?? template.accountId,
    categoryId: patch.categoryId ?? template.categoryId,
    schedules: [
      {
        ...schedule,
        id: id(number + 1),
        flowId: id(number),
        amount: patch.amount ?? schedule.amount,
      },
    ],
  });
}

describe("coherent category report hierarchy", () => {
  it("groups the complete inclusive expense period without changing prepared balances or input", () => {
    const forecast = prepared();
    const before = JSON.stringify(forecast);
    const result = prepareCategoryReport(forecast, freeze(options));
    expect(result.totalAmount).toBe(200);
    expect(result.events.map((row) => row.payOnDate)).toEqual([
      "2026-01-01",
      "2026-01-15",
    ]);
    expect(all(result.nodes).map((row) => row.kind)).toEqual([
      "account",
      "category",
      "flow",
      "event",
      "event",
    ]);
    expect(all(result.nodes).map((row) => row.amount)).toEqual([
      200, 200, 200, 100, 100,
    ]);
    expect(result.nodes[0]).toMatchObject({
      id: id(3),
      liveId: id(3),
      name: "Synthetic current",
    });
    expect(result.nodes[0]!.children[0]!.liveId).toBe(id(4));
    expect(result.nodes[0]!.children[0]!.children[0]!.liveId).toBe(id(1));
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.range)).toBe(true);
    expect(Object.isFrozen(result.events)).toBe(true);
    expect(Object.isFrozen(result.nodes)).toBe(true);
    for (const node of all(result.nodes)) {
      expect(Object.isFrozen(node)).toBe(true);
      expect(Object.isFrozen(node.events)).toBe(true);
      expect(Object.isFrozen(node.children)).toBe(true);
    }
    expect(result.events[0]).toBe(forecast.rows[0]);
    expect(JSON.stringify(forecast)).toBe(before);
    const first = prepareCategoryReport(forecast, {
      ...options,
      range: { start: "2026-01-01", end: "2026-01-01" },
    });
    const last = prepareCategoryReport(forecast, {
      ...options,
      range: { start: "2026-01-15", end: "2026-01-15" },
    });
    expect([first.totalAmount, last.totalAmount]).toEqual([100, 100]);
    expect(first.nodes[0]!.key).toBe(last.nodes[0]!.key);
  });

  it("keeps current flow names separate from occurrence overrides and uses effective tracking amounts", () => {
    const data = snapshot();
    data.changes.push({
      ...metadata,
      id: id(70),
      flowId: id(1),
      scheduleId: id(2),
      position: 1,
      name: "Specific bill",
    });
    data.openTransactions.push(payment(80, { amount: 150 }));
    const result = prepareCategoryReport(prepared(data), options);
    const nodes = all(result.nodes);
    expect(result.totalAmount).toBe(250);
    expect(nodes.find((row) => row.kind === "flow")!.name).toBe(
      "Synthetic current",
    );
    expect(
      nodes
        .filter((row) => row.kind === "event")
        .map((row) => [row.name, row.amount]),
    ).toEqual([
      ["Specific bill", 150],
      ["Synthetic current", 100],
    ]);
  });

  it.each(["income", "transfer"] as const)(
    "excludes %s without applying a second financial calculation",
    (direction) => {
      const data = snapshot();
      data.categories[0]!.type = direction;
      if (direction === "transfer") {
        data.accounts.push({ ...data.accounts[0]!, id: id(5) });
        data.flows[0]!.transferToAccountId = id(5);
      }
      expect(prepareCategoryReport(prepared(data), options)).toMatchObject({
        totalAmount: 0,
        nodes: [],
        events: [],
      });
    },
  );

  it("excludes deleted history while retaining resolved magnitudes and recorded labels after current renames", () => {
    const data = snapshot();
    const resolved = history();
    resolved.payOnDate = "2026-01-01";
    data.flows[0]!.schedules[0]!.resolvedPositions = [1];
    data.history = [resolved, { ...archived(100, 0), status: "deleted" }];
    data.accounts[0]!.name = "Renamed account";
    data.categories[0]!.name = "Renamed category";
    data.flows[0]!.name = "Renamed flow";
    const result = prepareCategoryReport(prepared(data), options);
    expect(result.totalAmount).toBe(175);
    expect(result.nodes.map((node) => node.name)).toEqual([
      "Renamed account",
      "Synthetic original account",
    ]);
    const old = result.nodes[1]!;
    expect(old).toMatchObject({ id: id(3), liveId: id(3), amount: 75 });
    expect(old.children[0]).toMatchObject({
      id: id(4),
      liveId: id(4),
      name: "Synthetic original category",
    });
    const leaf = all([old]).at(-1)!;
    expect(leaf).toMatchObject({
      name: "Synthetic frozen",
      liveId: null,
      amount: 75,
    });
    expect(leaf.events[0]).toMatchObject({
      kind: "history",
      history: { id: id(90) },
    });
    expect(old.children[0]!.children[0]).toMatchObject({
      id: id(1),
      liveId: id(1),
      name: "Synthetic frozen",
    });
  });

  it("never hides or reconnects orphaned history through a matching recreated live identity or name", () => {
    const data = snapshot();
    const old = archived();
    old.accountSnapshot.name = data.accounts[0]!.name;
    old.categorySnapshot.name = data.categories[0]!.name;
    old.name = data.flows[0]!.name;
    data.history.push(old);
    const forecast = prepared(data);
    const result = prepareCategoryReport(forecast, options);
    expect(result.nodes).toHaveLength(2);
    expect(new Set(result.nodes.map((node) => node.liveId))).toEqual(
      new Set([null, id(3)]),
    );
    const hidden = prepareCategoryReport(forecast, {
      ...options,
      hiddenAccounts: [{ kind: "account", budgetId: id(20), accountId: id(3) }],
    });
    expect(hidden.totalAmount).toBe(75);
    expect(all(hidden.nodes).map((node) => node.liveId)).toEqual([
      null,
      null,
      null,
      null,
    ]);
    expect(hidden.nodes[0]!.children[0]!.children[0]!.id).toBe(id(1));
  });

  it.each([
    { kind: "historical-account", budgetId: id(20), accountId: id(3) },
    { kind: "account", budgetId: id(21), accountId: id(3) },
    { kind: "account", budgetId: id(20), accountId: id(77) },
  ])(
    "ignores inactive, foreign or absent account references: %j",
    (reference) => {
      expect(
        prepareCategoryReport(prepared(), {
          ...options,
          hiddenAccounts: [reference],
        }).totalAmount,
      ).toBe(200);
    },
  );

  it("hides linked archived expenses with their live account and keeps history-only removed accounts inspectable", () => {
    const data = snapshot();
    const old = history();
    old.payOnDate = "2026-01-01";
    data.history.push(old);
    data.flows[0]!.schedules[0]!.resolvedPositions = [1];
    const reference = { kind: "account", budgetId: id(20), accountId: id(3) };
    expect(
      prepareCategoryReport(prepared(data), {
        ...options,
        hiddenAccounts: [reference],
      }).totalAmount,
    ).toBe(0);
    const removed = snapshot();
    removed.accounts = [];
    removed.categories = [];
    removed.flows = [];
    removed.history = [archived()];
    const result = prepareCategoryReport(prepared(removed), {
      ...options,
      hiddenAccounts: [reference],
    });
    expect(result.totalAmount).toBe(75);
    expect(result.nodes[0]).toMatchObject({
      name: "Synthetic original account",
      liveId: null,
    });
  });

  it("preserves frozen parent hierarchy without granting an action on a moved or removed live parent", () => {
    const data = snapshot();
    data.categories.push({
      ...data.categories[0]!,
      id: id(6),
      name: "Child",
      parentId: id(4),
    });
    data.flows[0]!.categoryId = id(6);
    const old = history();
    old.payOnDate = "2026-01-01";
    old.categoryId = id(6);
    old.categorySnapshot.id = id(6);
    old.categorySnapshot.parent = {
      id: id(4),
      name: "Recorded parent",
      iconName: "recorded-icon",
    };
    data.history.push(old);
    data.flows[0]!.schedules[0]!.resolvedPositions = [1];
    const linked = prepareCategoryReport(
      prepared(structuredClone(data)),
      options,
    );
    expect(
      all(linked.nodes)
        .filter((node) => node.kind === "category")
        .map((node) => node.liveId),
    ).toEqual([id(4), id(4)]);
    data.categories[1]!.parentId = null;
    const moved = prepareCategoryReport(
      prepared(structuredClone(data)),
      options,
    );
    expect(
      all(moved.nodes).find((node) => node.name === "Recorded parent"),
    ).toMatchObject({ liveId: null, iconName: "recorded-icon" });
    data.history[0]!.categoryId = null;
    const orphan = prepareCategoryReport(
      prepared(structuredClone(data)),
      options,
    );
    expect(
      all(orphan.nodes).find((node) => node.name === "Recorded parent")!.liveId,
    ).toBeNull();
    data.history[0]!.categoryId = id(55);
    data.history[0]!.categorySnapshot.id = id(55);
    const absent = prepareCategoryReport(prepared(data), options);
    expect(
      all(absent.nodes).find((node) => node.name === "Recorded parent")!.liveId,
    ).toBeNull();
  });

  it("keeps zero expenses and empty ranges distinct without unsafe aggregate overflow", () => {
    const data = snapshot();
    data.flows[0]!.schedules[0]!.amount = 0;
    const result = prepareCategoryReport(prepared(data), options);
    expect(result.totalAmount).toBe(0);
    expect(result.events).toHaveLength(2);
    expect(result.nodes).toHaveLength(1);
    expect(
      prepareCategoryReport(prepared(), {
        ...options,
        range: { start: "2027-01-01", end: "2027-01-01" },
      }),
    ).toMatchObject({ totalAmount: 0, events: [], nodes: [] });
    const large = snapshot();
    large.accounts = [];
    large.categories = [];
    large.flows = [];
    large.history = [archived(90, -Number.MAX_SAFE_INTEGER)];
    expect(
      prepareCategoryReport(prepared(structuredClone(large)), options)
        .totalAmount,
    ).toBe(Number.MAX_SAFE_INTEGER);
    large.history.push(archived(100, -1));
    expect(() => prepareCategoryReport(prepared(large), options)).toThrow(
      "amount_overflow",
    );
  });

  it("orders accounts by localized names, subcategories before direct flows, amounts then labels and stable identities", () => {
    const data = snapshot();
    data.accounts[0]!.name = "Zulu";
    data.accounts.push(
      { ...data.accounts[0]!, id: id(5), name: "Alpha" },
      { ...data.accounts[0]!, id: id(7), name: "Alpha" },
    );
    addFlow(data, 20, { accountId: id(5) });
    addFlow(data, 22, { accountId: id(7) });
    data.categories.push(
      { ...data.categories[0]!, id: id(8), name: "Child A", parentId: id(4) },
      { ...data.categories[0]!, id: id(9), name: "Child A", parentId: id(4) },
    );
    addFlow(data, 24, { categoryId: id(8), amount: 50 });
    addFlow(data, 26, { categoryId: id(9), amount: 50 });
    addFlow(data, 28, { name: "Alpha", amount: 200 });
    addFlow(data, 30, { name: "Alpha", amount: 200 });
    addFlow(data, 32, { name: "Zulu", amount: 200 });
    const result = prepareCategoryReport(prepared(data), {
      ...options,
      locale: "es-MX",
    });
    expect(result.nodes.map((node) => node.name)).toEqual([
      "Alpha",
      "Alpha",
      "Zulu",
    ]);
    const children = result.nodes[2]!.children[0]!.children;
    expect(children.map((node) => [node.kind, node.name, node.amount])).toEqual(
      [
        ["subcategory", "Child A", 100],
        ["subcategory", "Child A", 100],
        ["flow", "Alpha", 400],
        ["flow", "Alpha", 400],
        ["flow", "Zulu", 400],
        ["flow", "Synthetic current", 200],
      ],
    );
    expect(new Set(all(result.nodes).map((node) => node.key)).size).toBe(
      all(result.nodes).length,
    );
  });

  it("keeps coincident events from distinct schedules and sorts them by date then stable key", () => {
    const data = snapshot();
    const schedule = data.flows[0]!.schedules[0]!;
    data.flows[0]!.schedules.push({ ...schedule, id: id(12) });
    const result = prepareCategoryReport(prepared(data), options);
    const events = all(result.nodes).filter((node) => node.kind === "event");
    expect(events.map((node) => node.id)).toEqual(
      [`${id(12)}:1`, `${id(2)}:1`, `${id(12)}:2`, `${id(2)}:2`].toSorted(
        (a, b) =>
          Number(a.split(":")[1]) - Number(b.split(":")[1]) ||
          a.localeCompare(b, "en"),
      ),
    );
    expect(result.totalAmount).toBe(400);
  });

  it("retains thousands of archived events without a display quota or floating-point money", () => {
    const data = snapshot();
    data.accounts = [];
    data.categories = [];
    data.flows = [];
    data.history = Array.from({ length: 2000 }, (_, index) =>
      archived(100 + index * 2, -1),
    );
    const result = prepareCategoryReport(prepared(data), options);
    expect(result.totalAmount).toBe(2000);
    expect(result.events).toHaveLength(2000);
    expect(
      all(result.nodes).filter((node) => node.kind === "event"),
    ).toHaveLength(2000);
  });

  it("rejects malformed ranges, locale choices, duplicate references and extra options", () => {
    const forecast = prepared();
    for (const bad of [
      null,
      {},
      { ...options, extra: true },
      { ...options, locale: "not_a_locale" },
      { ...options, range: { start: "2026-02-02", end: "2026-02-01" } },
      { ...options, range: { start: "bad", end: "2026-02-01" } },
      {
        ...options,
        hiddenAccounts: [
          { kind: "account", accountId: "bad", budgetId: id(20) },
        ],
      },
      {
        ...options,
        hiddenAccounts: Array.from({ length: 2 }, () => ({
          kind: "account",
          accountId: id(3),
          budgetId: id(20),
        })),
      },
    ])
      expect(() => prepareCategoryReport(forecast, bad)).toThrow();
  });
});

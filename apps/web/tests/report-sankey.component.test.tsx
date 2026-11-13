import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SankeyReport } from "@essential-budget/platform";
import { SankeyReportChart } from "../src/reports/SankeyReportChart.js";
import { CashflowReportLegend } from "../src/reports/CashflowReportLegend.js";
import {
  sankeyData,
  sankeyFixture,
  sankeyLevels,
} from "./report-sankey-fixture.js";
import { findCashflowNode } from "../src/reports/cashflow-chart.js";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, string | number>) =>
      key === "reportLabelValue" ? `${values?.label}: ${values?.value}` : key,
  }),
}));
type Group = SankeyReport["legend"][number];
const observers: { notify(): void; disconnect: ReturnType<typeof vi.fn> }[] =
  [];
let width = 800,
  height = 500,
  letterWidth = 8,
  fontsReady: () => void;
beforeEach(() => {
  width = 800;
  height = 500;
  letterWidth = 8;
  observers.length = 0;
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: 1024,
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect = vi.fn();
      observe = vi.fn((element: Element) =>
        expect(element.isConnected).toBe(true),
      );
      constructor(notify: () => void) {
        observers.push({ notify, disconnect: this.disconnect });
      }
    },
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(0, 0, width, height),
  );
  Object.defineProperty(SVGElement.prototype, "getComputedTextLength", {
    configurable: true,
    value: vi.fn(function (this: SVGElement) {
      return (this.textContent ?? "").length * letterWidth;
    }),
  });
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: {
      ready: new Promise<void>((resolve) => {
        fontsReady = resolve;
      }),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    },
  });
  Object.defineProperty(HTMLElement.prototype, "scrollTo", {
    configurable: true,
    value: vi.fn(),
  });
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
});
afterEach(() => vi.restoreAllMocks());
function props(report = sankeyFixture()) {
  return {
    report,
    preferences: {},
    currency: "USD",
    locale: "en-US",
    dark: false,
    fontScale: 1,
    zoom: 1,
    selected: null as Group | null,
    hovered: null as Group | null,
    onSelect: vi.fn(),
    onHover: vi.fn(),
    onOpen: vi.fn(),
    onScrollContainer: vi.fn(),
  };
}
function nodeElement(container: HTMLElement, key: string) {
  return [
    ...container.querySelectorAll<SVGGElement>(".report-sankey-nodes > g"),
  ]
    .find((element) => element.dataset.nodeKey === key)!
    .querySelector<SVGRectElement>("rect")!;
}
function entity(
  report: SankeyReport,
  kind: Group["kind"],
  direction?: "income" | "expense",
) {
  const node = report.nodes.find(
    (value) =>
      value.kind === "entity" &&
      value.group.kind === kind &&
      (!direction || value.events[0]!.direction === direction),
  )!;
  if (node.kind !== "entity") throw new Error("Expected visible entity");
  return node;
}
function pointer(element: Element, type: string, x = 10, y = 10) {
  const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
  Object.defineProperty(event, "pointerType", { value: "touch" });
  fireEvent(element, event);
}

it("measures mounted labels, redraws after fonts and reveal, and cancels late observer/font work", async () => {
  width = 0;
  height = 0;
  const input = props(),
    view = render(<SankeyReportChart {...input} />);
  expect(view.container.querySelector(".report-sankey-node-hit")).toBeNull();
  expect(input.onScrollContainer).toHaveBeenCalledWith(
    expect.any(HTMLDivElement),
  );
  width = 800;
  height = 500;
  act(() => observers[0]!.notify());
  await waitFor(() =>
    expect(
      view.container.querySelectorAll(".report-sankey-node-hit").length,
    ).toBe(input.report.nodes.length),
  );
  const svg = view.getByRole("group"),
    before = Number(svg.getAttribute("width"));
  letterWidth = 12;
  await act(async () => {
    fontsReady();
  });
  await waitFor(() =>
    expect(Number(svg.getAttribute("width"))).toBeGreaterThan(before),
  );
  const replacement = sankeyFixture({ showIndividualExpenseEvents: false });
  view.rerender(<SankeyReportChart {...input} report={replacement} />);
  expect(
    view.container.querySelectorAll(".report-sankey-node-hit"),
  ).toHaveLength(replacement.nodes.length);
  expect(observers[0]!.disconnect).toHaveBeenCalled();
  const canceled = vi.spyOn(globalThis, "cancelAnimationFrame");
  act(() => observers.at(-1)!.notify());
  view.unmount();
  expect(
    observers.every((observer) => observer.disconnect.mock.calls.length > 0),
  ).toBe(true);
  expect(canceled).toHaveBeenCalled();
  expect(document.fonts.removeEventListener).toHaveBeenCalled();
  expect(input.onScrollContainer).toHaveBeenLastCalledWith(null);
  await act(async () => {
    observers.forEach((observer) => observer.notify());
    fontsReady();
  });
});

it("preserves geometry while selection highlights only downstream income and keyboard actions use the original group", () => {
  const input = props(),
    view = render(<SankeyReportChart {...input} />);
  const income = entity(input.report, "flow", "income"),
    account = entity(input.report, "account");
  const element = nodeElement(view.container, income.key),
    before = element.getAttribute("y");
  fireEvent.keyDown(element, { key: "Enter" });
  expect(input.onSelect).toHaveBeenLastCalledWith(income.key);
  expect(input.onOpen).not.toHaveBeenCalled();
  view.rerender(
    <SankeyReportChart
      {...input}
      selected={income.group}
      hovered={account.group}
    />,
  );
  expect(nodeElement(view.container, income.key).getAttribute("y")).toBe(
    before,
  );
  expect(nodeElement(view.container, income.key)).toHaveAttribute(
    "opacity",
    "1",
  );
  expect(nodeElement(view.container, account.key)).toHaveAttribute(
    "opacity",
    "0.3",
  );
  fireEvent.keyDown(element, { key: "End" });
  expect(document.activeElement).toBe(
    view.container
      .querySelectorAll(".report-sankey-node-hit")
      .item(input.report.nodes.length - 1),
  );
  fireEvent.keyDown(document.activeElement!, { key: "Home" });
  expect(document.activeElement).toBe(
    view.container.querySelector(".report-sankey-node-hit"),
  );
  fireEvent.keyDown(element, { key: "Escape" });
  expect(input.onSelect).toHaveBeenLastCalledWith(null);
  fireEvent.doubleClick(element);
  expect(input.onOpen).toHaveBeenLastCalledWith(income.group);
  fireEvent.click(view.getByRole("group"));
  expect(input.onSelect).toHaveBeenLastCalledWith(null);
});

it("preserves visible link-source actions and omits hidden junction controls, labels and bars", () => {
  const input = props(sankeyFixture({ displayLevels: { accounts: false } })),
    view = render(<SankeyReportChart {...input} />);
  expect(view.container.querySelector('[data-node-kind="account"]')).toBeNull();
  const junctions = input.report.nodes.filter(
    (node) => node.kind === "junction",
  );
  expect(
    view.container.querySelectorAll(".report-sankey-node-hit"),
  ).toHaveLength(input.report.nodes.length - junctions.length);
  for (const path of view.container.querySelectorAll<SVGPathElement>(
    ".report-sankey-links path",
  )) {
    const link = input.report.links.find(
      (value) => value.key === path.dataset.linkKey,
    )!;
    const source = input.report.nodes.find((node) => node.key === link.source)!;
    if (source.kind === "junction") expect(path).not.toHaveAttribute("role");
    else {
      fireEvent.doubleClick(path);
      expect(input.onOpen).toHaveBeenLastCalledWith(source.group);
    }
    expect(path).toHaveAttribute("data-link-amount", String(link.amount));
  }
});

it("keeps History stripes and exact original-date labels across amount/detail settings", () => {
  const data = sankeyData();
  data.history[0]!.payOnDate = "2026-01-02";
  const report = sankeyFixture({ includeExpenseEventName: true }, data);
  const input = props(report),
    view = render(
      <SankeyReportChart
        {...input}
        preferences={{ showAmountsInDiagram: true }}
      />,
    );
  expect(
    view.container.querySelectorAll(".report-sankey-history"),
  ).toHaveLength(1);
  expect(
    view.container.querySelector(".report-sankey-labels"),
  ).toHaveTextContent("Synthetic recorded event: Jan 2");
  expect(
    view.container.querySelector(".report-sankey-labels"),
  ).toHaveTextContent("$0.75");
  expect(
    [...view.container.querySelectorAll(".report-sankey-links path")].some(
      (path) => path.getAttribute("opacity") === "0.4",
    ),
  ).toBe(true);
  const count = view.container.querySelectorAll(
    ".report-sankey-labels text",
  ).length;
  view.rerender(
    <SankeyReportChart
      {...input}
      dark
      selected={entity(report, "flow", "income").group}
      preferences={{ showInnerLabels: false }}
    />,
  );
  expect(
    view.container.querySelectorAll(".report-sankey-labels text").length,
  ).toBeLessThan(count);
  expect(view.container.querySelector("pattern rect")).toHaveAttribute(
    "fill",
    "rgba(255,255,255,0.4)",
  );
  const stripe = view.container.querySelector(".report-sankey-history")!;
  expect(stripe).not.toHaveAttribute("opacity");
  expect(stripe.parentElement).not.toHaveAttribute("opacity");
  expect(stripe.previousElementSibling).toHaveAttribute("opacity", "0.3");
});

it("opens a valid double tap once, rejects drag/cancel gestures and clears taps on report replacement", () => {
  let now = 10000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  const input = props(),
    view = render(<SankeyReportChart {...input} />),
    income = entity(input.report, "flow", "income");
  const element = nodeElement(view.container, income.key);
  pointer(element, "pointerdown");
  pointer(element, "pointerup");
  fireEvent.click(element);
  expect(input.onSelect).toHaveBeenLastCalledWith(income.key);
  now += 200;
  pointer(element, "pointerdown");
  pointer(element, "pointerup");
  fireEvent.doubleClick(element);
  expect(input.onOpen).toHaveBeenCalledTimes(1);
  now += 1500;
  pointer(element, "pointerdown");
  pointer(element, "pointerup", 50, 50);
  now += 100;
  pointer(element, "pointerdown");
  pointer(element, "pointercancel");
  pointer(element, "pointerup");
  expect(input.onOpen).toHaveBeenCalledTimes(1);
  now += 100;
  pointer(element, "pointerdown");
  pointer(element, "pointerup");
  view.rerender(<SankeyReportChart {...input} report={sankeyFixture()} />);
  now += 100;
  pointer(nodeElement(view.container, income.key), "pointerdown");
  pointer(nodeElement(view.container, income.key), "pointerup");
  expect(input.onOpen).toHaveBeenCalledTimes(1);
});

it("uses the shared mobile legend with promoted event names, status markers and stable subcategory totals", async () => {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: 390,
  });
  const report = sankeyFixture({ displayLevels: { expenseItems: false } });
  const event = entity(report, "event", "expense").group;
  const chosen = findCashflowNode(report.legend, event.key)!;
  const input = {
    report: { nodes: report.legend, net: report.net },
    variant: "sankey" as const,
    eventNames: { income: false, expense: true },
    currency: "USD",
    locale: "en-US",
    fontScale: 1,
    dark: false,
    selected: null as Group | null,
    hovered: null,
    onSelect: vi.fn(),
    onHover: vi.fn(),
    onOpen: vi.fn(),
  };
  const view = render(<CashflowReportLegend {...input} />);
  expect(
    view.container.querySelectorAll('[data-node-kind="event"]'),
  ).toHaveLength(0);
  view.rerender(<CashflowReportLegend {...input} selected={chosen} />);
  await waitFor(() =>
    expect(
      view.container.querySelectorAll('[data-node-kind="event"]').length,
    ).toBeGreaterThan(0),
  );
  expect(view.container).toHaveTextContent(`${chosen.name}: Jan`);
  expect(view.container).toHaveTextContent("-$4.00");
  const withoutDetail = sankeyFixture({
    displayLevels: { expenseItems: false },
    showIndividualExpenseEvents: false,
  });
  view.rerender(
    <CashflowReportLegend
      {...input}
      report={{ nodes: withoutDetail.legend, net: withoutDetail.net }}
      selected={null}
    />,
  );
  expect(
    view.container.querySelectorAll('[data-node-kind="event"]'),
  ).toHaveLength(0);
  expect(view.container).toHaveTextContent("-$4.00");
});

it("shows translated hidden/zero states and a finite link-free account view", () => {
  const input = props(sankeyFixture({ displayLevels: sankeyLevels }));
  const view = render(<SankeyReportChart {...input} />);
  expect(view.getByText("reportCategoryHidden")).toBeVisible();
  expect(view.container.querySelector(".report-sankey-node-hit")).toBeNull();
  const report = sankeyFixture({
    displayLevels: { ...sankeyLevels, accounts: true },
    showIndividualIncomeEvents: false,
    showIndividualExpenseEvents: false,
  });
  view.rerender(<SankeyReportChart {...input} report={report} />);
  expect(
    view.container.querySelectorAll(".report-sankey-node-hit"),
  ).toHaveLength(1);
  expect(
    view.container.querySelectorAll(".report-sankey-links path"),
  ).toHaveLength(0);
  expect(view.container.innerHTML).not.toMatch(/NaN|Infinity/);
  const zero = sankeyData();
  for (const flow of zero.flows)
    for (const schedule of flow.schedules) schedule.amount = 0;
  view.rerender(
    <SankeyReportChart {...input} report={sankeyFixture({}, zero)} />,
  );
  expect(view.getByText("reportCategoryZero")).toBeVisible();
});

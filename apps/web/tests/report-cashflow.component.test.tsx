import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { prepareCashflowReport } from "@essential-budget/platform";
import { CashflowReportChart } from "../src/reports/CashflowReportChart.js";
import { CashflowReportLegend } from "../src/reports/CashflowReportLegend.js";
import { findCashflowNode } from "../src/reports/cashflow-chart.js";
import { categoryForecast } from "./report-category-fixture.js";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, string | number>) => {
      if (key === "reportBillLabel")
        return `${values?.name}: ${values?.date}, ${values?.amount}`;
      if (key === "reportEventCount") return `${values?.count} events`;
      if (key === "reportLabelValue")
        return `${values?.label}: ${values?.value}`;
      if (key === "reportSeriesPeriod")
        return `${values?.label}, ${values?.period}`;
      return key;
    },
  }),
}));
vi.mock("../src/StandardModalLayout.js", () => ({
  StandardModalLayout: ({
    isOpen,
    title,
    children,
    onClose,
  }: {
    isOpen: boolean;
    title: string;
    children: ReactNode;
    onClose(): void;
  }) =>
    isOpen ? (
      <div role="dialog" aria-label={title}>
        {children}
        <button onClick={onClose}>Close</button>
      </div>
    ) : null,
}));
const observers: { notify(): void; disconnect: ReturnType<typeof vi.fn> }[] =
  [];
let width = 800,
  height = 500,
  fontsReady: () => void;
beforeEach(() => {
  width = 800;
  height = 500;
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
  Object.defineProperty(SVGElement.prototype, "getBBox", {
    configurable: true,
    value: vi.fn(function (this: SVGElement) {
      return {
        x: 0,
        y: 0,
        width: (this.textContent ?? "").length * 8,
        height: 13,
      };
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
function report(period = "monthly", today = "2026-01-12", paid = false) {
  const forecast = categoryForecast();
  if (!paid)
    return prepareCashflowReport(forecast, { period, today, offset: 0 });
  const original = forecast.rows.find((row) => row.kind === "occurrence")!;
  if (original.kind !== "occurrence") throw new Error("Expected occurrence");
  const occurrence = Object.freeze({
    ...original.occurrence,
    status: "pending" as const,
    paidDate: null,
  });
  const row = Object.freeze({
    ...original,
    status: "pending" as const,
    occurrence,
  });
  return prepareCashflowReport(
    {
      ...forecast,
      rows: forecast.rows.map((value) => (value === original ? row : value)),
      openOccurrences: forecast.openOccurrences.map((value) =>
        value.scheduleId === occurrence.scheduleId &&
        value.position === occurrence.position
          ? occurrence
          : value,
      ),
    },
    { period, today, offset: 0 },
  );
}
function props() {
  return {
    report: report(),
    normalize: true,
    showTrend: true,
    currency: "USD",
    locale: "en-US",
    dark: false,
    fontScale: 1,
    zoom: 1,
    selected: null,
    hovered: null,
    onSelect: vi.fn(),
    onHover: vi.fn(),
    onOpen: vi.fn(),
    onScrollContainer: vi.fn(),
  };
}

it("waits for mounted geometry, preserves selection without replaying bars, and cleans late font/observer work", async () => {
  width = 0;
  height = 0;
  const input = props(),
    view = render(<CashflowReportChart {...input} />);
  expect(view.container.querySelectorAll(".report-cashflow-hit")).toHaveLength(
    0,
  );
  width = 800;
  height = 500;
  act(() => observers[0]!.notify());
  await waitFor(() =>
    expect(
      view.container.querySelectorAll(".report-cashflow-hit"),
    ).toHaveLength(3),
  );
  const targets = view.container.querySelectorAll<SVGRectElement>(
    ".report-cashflow-hit",
  );
  const first = targets[0]!;
  fireEvent.click(first);
  expect(input.onSelect).toHaveBeenLastCalledWith(input.report.events[0]!.key);
  const selected = findCashflowNode(
    input.report.nodes,
    input.report.events[0]!.key,
  );
  view.rerender(<CashflowReportChart {...input} selected={selected} />);
  expect(view.container.querySelector(".report-cashflow-hit")).toBe(first);
  expect(first).toHaveAttribute("aria-pressed", "true");
  fireEvent.keyDown(first, { key: "ArrowRight" });
  expect(document.activeElement).toBe(targets[1]);
  fireEvent.keyDown(targets[1]!, { key: "End" });
  expect(document.activeElement).toBe(targets[2]);
  fireEvent.keyDown(targets[2]!, { key: "Home" });
  expect(document.activeElement).toBe(first);
  fireEvent.keyDown(first, { key: "Escape" });
  expect(input.onSelect).toHaveBeenLastCalledWith(null);
  fireEvent.doubleClick(first);
  expect(input.onOpen).toHaveBeenCalledExactlyOnceWith(
    input.report.events[0]!.key,
  );
  view.unmount();
  await act(async () => {
    fontsReady();
    await Promise.resolve();
  });
  expect(
    observers.every((observer) => observer.disconnect.mock.calls.length > 0),
  ).toBe(true);
  expect(input.onScrollContainer).toHaveBeenLastCalledWith(null);
});

it("keeps aggregate totals unselectable as entities and opens only the aggregate explanation", async () => {
  width = 600;
  const input = { ...props(), report: report("yearly") },
    view = render(<CashflowReportChart {...input} />);
  const target = view.container.querySelector<SVGRectElement>(
    ".report-cashflow-hit",
  )!;
  expect(view.container.querySelectorAll(".report-cashflow-hit")).toHaveLength(
    1,
  );
  expect(target.parentElement).toHaveAttribute(
    "data-segment-kind",
    "aggregate",
  );
  fireEvent.focus(target);
  expect(view.getByRole("tooltip")).toHaveTextContent("3 events");
  expect(view.getByRole("tooltip")).not.toHaveClass(
    "report-cashflow-tooltip-mobile",
  );
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: 393,
  });
  fireEvent(window, new Event("resize"));
  expect(view.getByRole("tooltip")).toHaveClass(
    "report-cashflow-tooltip-mobile",
  );
  expect(view.getByRole("tooltip")).toHaveTextContent("$5.00");
  expect(view.getByRole("tooltip")).not.toHaveTextContent("Synthetic flow");
  fireEvent.scroll(view.container.querySelector(".report-cashflow-scroll")!, {
    target: { scrollLeft: 400 },
  });
  expect(view.getByRole("tooltip")).toHaveTextContent("3 events");
  fireEvent.click(target);
  expect(input.onSelect).toHaveBeenLastCalledWith(null);
  expect(view.queryByRole("dialog")).toBeNull();
  fireEvent.doubleClick(target);
  expect(
    view.getByRole("dialog", { name: "reportAggregateView" }),
  ).toHaveTextContent("reportAggregateEdit");
  expect(input.onOpen).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole("button", { name: "Close" }));
  fireEvent.keyDown(target, { key: "Enter" });
  expect(view.getByRole("dialog")).toBeInTheDocument();
  view.rerender(<CashflowReportChart {...input} report={report("monthly")} />);
  await waitFor(() => expect(view.queryByRole("dialog")).toBeNull());
});

it("shows pending status without a paid date and keeps frozen History striped and separately inspectable", () => {
  const paid = report("monthly", "2026-01-12", true),
    input = { ...props(), report: paid };
  const view = render(<CashflowReportChart {...input} />);
  fireEvent.focus(view.container.querySelector(".report-cashflow-hit")!);
  expect(view.getByLabelText("plannerPaid")).toBeInTheDocument();
  const archived = report("weekly", "2026-01-01");
  view.rerender(<CashflowReportChart {...input} report={archived} />);
  expect(
    view.container.querySelectorAll(".report-cashflow-history"),
  ).toHaveLength(1);
  const first = view.container.querySelector(".report-cashflow-hit")!;
  fireEvent.focus(first);
  expect(view.getByRole("tooltip")).toHaveTextContent(
    "Synthetic recorded event",
  );
  expect(view.getByLabelText("historyResolved")).toBeInTheDocument();
  fireEvent.doubleClick(first);
  expect(input.onOpen).toHaveBeenLastCalledWith(archived.events[0]!.key);
});

it("redraws exact axes and optional trends under zoom and shows a zero-period state", () => {
  const input = props(),
    view = render(<CashflowReportChart {...input} />);
  expect(
    view.container.querySelector(".report-cashflow-trend"),
  ).toBeInTheDocument();
  expect(
    view.container.querySelectorAll(".report-cashflow-axis text"),
  ).toHaveLength(0);
  view.rerender(
    <CashflowReportChart
      {...input}
      normalize={false}
      showTrend={false}
      zoom={1.5}
    />,
  );
  expect(view.container.querySelector(".report-cashflow-trend")).toBeNull();
  expect(
    view.container.querySelectorAll(".report-cashflow-axis text").length,
  ).toBeGreaterThan(0);
  expect(
    view.container.querySelector(".report-cashflow-scroll svg"),
  ).toHaveAttribute("height", "750");
  fireEvent.scroll(view.container.querySelector(".report-cashflow-scroll")!, {
    target: { scrollTop: 100 },
  });
  expect(input.onHover).toHaveBeenLastCalledWith(null);
  view.rerender(
    <CashflowReportChart {...input} report={report("monthly", "2026-03-01")} />,
  );
  expect(view.getByText("reportCashflowEmpty")).toBeInTheDocument();
});

it("expands selected mobile ancestry and opens frozen legend events with committed paid status", async () => {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: 393,
  });
  const data = report("monthly", "2026-01-12", true),
    selected = findCashflowNode(data.nodes, data.events[0]!.key)!;
  const input = {
    report: data,
    currency: "USD",
    locale: "en-US",
    fontScale: 1.5,
    dark: false,
    selected: null,
    hovered: null,
    onSelect: vi.fn(),
    onHover: vi.fn(),
    onOpen: vi.fn(),
  };
  const view = render(<CashflowReportLegend {...input} />);
  expect(
    view.container.querySelectorAll('[data-node-kind="event"]'),
  ).toHaveLength(0);
  view.rerender(<CashflowReportLegend {...input} selected={selected} />);
  await waitFor(() =>
    expect(view.getByLabelText("plannerPaid")).toBeInTheDocument(),
  );
  for (const viewport of [1024, 393]) {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: viewport,
    });
    fireEvent(window, new Event("resize"));
    await waitFor(() =>
      expect(view.getByRole("button", { pressed: true })).toBeInTheDocument(),
    );
  }
  expect(view.container.querySelector(".report-category-total")).toHaveStyle({
    fontSize: "24px",
  });
  const button = view.getByRole("button", { pressed: true });
  fireEvent.doubleClick(button);
  expect(input.onOpen).toHaveBeenCalledExactlyOnceWith(selected);
  fireEvent.click(button);
  expect(input.onSelect).toHaveBeenLastCalledWith(null);
  fireEvent.keyDown(button, { key: "Escape" });
  expect(input.onHover).toHaveBeenLastCalledWith(null);
});

it("highlights selected and hovered events together without dimming the independent trend or aggregate totals", () => {
  const input = props();
  const selected = findCashflowNode(
    input.report.nodes,
    input.report.events[0]!.key,
  );
  const hovered = findCashflowNode(
    input.report.nodes,
    input.report.events[1]!.key,
  );
  const view = render(
    <CashflowReportChart {...input} selected={selected} hovered={hovered} />,
  );
  const segments = [
    ...view.container.querySelectorAll(".report-cashflow-segment"),
  ];
  expect(
    segments.map((segment) => segment.getAttribute("opacity")).sort(),
  ).toEqual(["0.3", "1", "1"]);
  expect(
    view.container.querySelector(".report-cashflow-trend"),
  ).not.toHaveAttribute("opacity");
  view.rerender(
    <CashflowReportChart
      {...input}
      selected={selected}
      hovered={hovered}
      report={report("yearly")}
    />,
  );
  expect(
    view.container.querySelector(".report-cashflow-segment"),
  ).toHaveAttribute("opacity", "1");
});

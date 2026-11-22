import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { UnresolvedReportChart } from "../src/reports/UnresolvedReportChart.js";
import { UnresolvedReportLegend } from "../src/reports/UnresolvedReportLegend.js";
import { unresolvedFixture } from "./report-unresolved-fixture.js";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, string>) =>
      key === "reportLabelValue"
        ? `${values?.label}: ${values?.value}`
        : key === "reportBillAmount"
          ? `Amount: ${values?.amount}`
          : key,
  }),
}));
const observers: { notify(): void; disconnect: ReturnType<typeof vi.fn> }[] =
  [];
let width = 0,
  height = 0,
  ready: () => void;
beforeEach(() => {
  width = 0;
  height = 0;
  observers.length = 0;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect = vi.fn();
      observe = vi.fn((node: Element) => expect(node.isConnected).toBe(true));
      constructor(callback: () => void) {
        observers.push({ notify: callback, disconnect: this.disconnect });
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
        ready = resolve;
      }),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    },
  });
  Object.defineProperty(HTMLElement.prototype, "scrollTo", {
    configurable: true,
    value: vi.fn(),
  });
});
afterEach(() => vi.restoreAllMocks());
function props() {
  return {
    report: unresolvedFixture(),
    normalize: true,
    current: true,
    fontScale: 1,
    zoom: 1,
    currency: "USD",
    locale: "en-US",
    selected: null,
    hovered: null,
    onSelect: vi.fn(),
    onHover: vi.fn(),
    onOpen: vi.fn(),
    onScrollContainer: vi.fn(),
  };
}
it("mounts observers before reveal, replaces an animating dataset and cancels measurements and late fonts", async () => {
  const input = props();
  const view = render(<UnresolvedReportChart {...input} />);
  expect(
    view.container.querySelectorAll(".report-unresolved-bar"),
  ).toHaveLength(0);
  width = 800;
  height = 500;
  act(() => observers[0]!.notify());
  await waitFor(() =>
    expect(
      view.container.querySelectorAll(".report-unresolved-bar"),
    ).toHaveLength(3),
  );
  const first = view.container.querySelector(".report-unresolved-bar");
  view.rerender(
    <UnresolvedReportChart {...input} selected={input.report.bills[0]!.key} />,
  );
  expect(view.container.querySelector(".report-unresolved-bar")).toBe(first);
  const replacement = {
    ...input.report,
    bills: input.report.bills.slice(0, 1),
  };
  view.rerender(
    <UnresolvedReportChart {...input} report={replacement} normalize={false} />,
  );
  expect(
    view.container.querySelectorAll(".report-unresolved-bar"),
  ).toHaveLength(1);
  const bar = view.container.querySelector(".report-unresolved-bar")!;
  const committedHeight = bar.getAttribute("height");
  expect(Number(committedHeight)).toBeGreaterThan(0);
  await new Promise((resolve) => setTimeout(resolve, 450));
  expect(bar.getAttribute("height")).toBe(committedHeight);
  expect(
    Number(
      view.container
        .querySelector(".report-unresolved-axis")!
        .getAttribute("width"),
    ),
  ).toBeGreaterThanOrEqual(50);
  view.rerender(
    <UnresolvedReportChart
      {...input}
      report={{ ...input.report, bills: [] }}
    />,
  );
  expect(
    view.container.querySelectorAll(".report-unresolved-bar"),
  ).toHaveLength(0);
  expect(view.getByText("reportCaughtUp")).toBeVisible();
  view.rerender(
    <UnresolvedReportChart
      {...input}
      report={{ ...input.report, bills: [] }}
      current={false}
    />,
  );
  expect(view.getByText("reportNoScheduledExpenses")).toBeVisible();
  const cancel = vi.spyOn(window, "cancelAnimationFrame");
  act(() => observers.at(-1)!.notify());
  view.unmount();
  expect(
    observers.every((observer) => observer.disconnect.mock.calls.length === 1),
  ).toBe(true);
  expect(cancel).toHaveBeenCalled();
  expect(input.onScrollContainer.mock.calls.at(-1)?.[0]).toBeNull();
  const read = vi.mocked(HTMLElement.prototype.getBoundingClientRect);
  read.mockClear();
  await act(async () => {
    ready();
    await Promise.resolve();
  });
  expect(read).not.toHaveBeenCalled();
});
it("selects, clears and opens actual bills without duplicate touch callbacks or selection redraws", () => {
  width = 800;
  height = 500;
  const input = props();
  const view = render(<UnresolvedReportChart {...input} />);
  const hit = view.container.querySelector(".report-unresolved-hit")!;
  fireEvent.keyDown(hit, { key: "Enter" });
  expect(input.onSelect).toHaveBeenLastCalledWith(input.report.bills[0]!.key);
  fireEvent.doubleClick(hit);
  expect(input.onOpen).toHaveBeenCalledOnce();
  fireEvent.keyDown(hit, { key: "Escape" });
  expect(input.onSelect).toHaveBeenLastCalledWith(null);
  input.onOpen.mockClear();
  for (let count = 0; count < 2; count++) {
    for (const kind of ["pointerdown", "pointerup"]) {
      const event = new Event(kind, { bubbles: true });
      Object.defineProperties(event, {
        pointerType: { value: "touch" },
        clientX: { value: 50 },
        clientY: { value: 50 },
      });
      fireEvent(hit, event);
    }
    expect(input.onOpen).toHaveBeenCalledTimes(count);
  }
  fireEvent.doubleClick(hit);
  expect(input.onOpen).toHaveBeenCalledOnce();
  fireEvent.focus(hit);
  expect(view.getByRole("status")).toHaveTextContent(
    input.report.bills[0]!.row.name,
  );
  fireEvent.blur(hit);
  expect(view.queryByRole("status")).toBeNull();
});
it("renders a maximum-safe amount with an actual-value axis and exact tooltip", () => {
  width = 800;
  height = 500;
  const input = props();
  const bill = { ...input.report.bills[0]!, amount: Number.MAX_SAFE_INTEGER };
  const view = render(
    <UnresolvedReportChart
      {...input}
      normalize={false}
      report={{ ...input.report, bills: [bill] }}
    />,
  );
  const ticks = view.container.querySelectorAll(".report-unresolved-axis text");
  expect(ticks.length).toBeGreaterThan(0);
  expect(view.container.textContent).not.toMatch(/NaN|Infinity/);
  fireEvent.focus(view.container.querySelector(".report-unresolved-hit")!);
  expect(view.getByRole("status")).toHaveTextContent("$90,071,992,547,409.91");
});
it("shows the paid marker from committed status even without an optional paid date", () => {
  width = 800;
  height = 500;
  const input = props();
  const original = input.report.bills[0]!;
  const bill = {
    ...original,
    row: {
      ...original.row,
      occurrence: {
        ...original.row.occurrence,
        status: "pending" as const,
        paidDate: null,
      },
    },
  };
  const view = render(
    <UnresolvedReportChart
      {...input}
      report={{ ...input.report, bills: [bill] }}
    />,
  );
  expect(
    view.container.querySelectorAll(".report-unresolved-paid"),
  ).toHaveLength(1);
  fireEvent.focus(view.container.querySelector(".report-unresolved-hit")!);
  expect(view.getByRole("status")).toHaveTextContent("plannerPaid");
  view.unmount();
  const legend = render(
    <UnresolvedReportLegend
      {...input}
      dark={false}
      onOpenAccount={vi.fn()}
      selected={bill.key}
      report={{
        ...input.report,
        bills: [bill],
        accounts: [{ ...input.report.accounts[0]!, bills: [bill] }],
      }}
    />,
  );
  expect(legend.getByRole("button", { name: /plannerPaid/ })).toBeVisible();
});
it("keeps scoped account totals, native legend controls and mobile selection expansion", () => {
  vi.stubGlobal("innerWidth", 393);
  const input = props();
  const propsLegend = { ...input, dark: false, onOpenAccount: vi.fn() };
  const view = render(<UnresolvedReportLegend {...propsLegend} />);
  expect(
    view.container.querySelector(".report-category-total"),
  ).toHaveTextContent("$5.00");
  expect(view.container.querySelectorAll("[data-bill-key]")).toHaveLength(0);
  view.rerender(
    <UnresolvedReportLegend
      {...propsLegend}
      selected={input.report.bills[0]!.key}
    />,
  );
  expect(view.container.querySelectorAll("[data-bill-key]")).toHaveLength(3);
  const bill = view.container.querySelector("[data-bill-key] button")!;
  fireEvent.click(bill);
  expect(input.onSelect).toHaveBeenCalled();
  fireEvent.doubleClick(bill);
  expect(input.onOpen).toHaveBeenCalledOnce();
  const account = view.container.querySelector(
    "[data-account-id] > div > .report-category-select",
  )!;
  fireEvent.doubleClick(account);
  expect(propsLegend.onOpenAccount).toHaveBeenCalledWith(
    input.report.accounts[0]!.id,
  );
  fireEvent.click(view.getByRole("button", { name: "reportCollapseGroup" }));
  expect(view.container.querySelectorAll("[data-bill-key]")).toHaveLength(0);
});

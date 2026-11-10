import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  prepareReportBalances,
  reportBalancePeriod,
} from "@essential-budget/platform";
import { AccountBalanceChart } from "../src/reports/AccountBalanceChart.js";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, string>) =>
      key === "reportLabelValue" ? `${values?.label}: ${values?.value}` : key,
  }),
}));
const accountId = "00000000-0000-4000-8000-000000000030";
const budgetId = "00000000-0000-4000-8000-000000000020";
const colors = new Map([[accountId, "#125678"]]);
const observers: {
  notify(): void;
  disconnect: ReturnType<typeof vi.fn>;
  observe: ReturnType<typeof vi.fn>;
}[] = [];
let width = 0;
let height = 0;
let glyphWidth = 7;
const originalBBox = Object.getOwnPropertyDescriptor(
  SVGElement.prototype,
  "getBBox",
);
let ready: () => void;
beforeEach(() => {
  observers.length = 0;
  width = 0;
  height = 0;
  glyphWidth = 7;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect = vi.fn();
      observe = vi.fn((element: Element) =>
        expect(element.isConnected).toBe(true),
      );
      constructor(callback: () => void) {
        observers.push({
          notify: callback,
          observe: this.observe,
          disconnect: this.disconnect,
        });
      }
    },
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(0, 0, width, height),
  );
  Object.defineProperty(SVGElement.prototype, "getBBox", {
    configurable: true,
    value: function (this: SVGElement) {
      return new DOMRect(
        0,
        0,
        (this.textContent?.length ?? 0) * glyphWidth,
        13,
      );
    },
  });
  vi.spyOn(window, "matchMedia").mockReturnValue({
    matches: true,
  } as MediaQueryList);
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: {
      ready: new Promise<void>((resolve) => {
        ready = resolve;
      }),
    },
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  if (originalBBox)
    Object.defineProperty(SVGElement.prototype, "getBBox", originalBBox);
  else Reflect.deleteProperty(SVGElement.prototype, "getBBox");
});
function balances(hidden = false, amount = 12345) {
  return reportBalancePeriod(
    prepareReportBalances({
      budgetId,
      accounts: [
        {
          id: accountId,
          budgetId,
          name: "Synthetic account",
          description: null,
          iconName: null,
          type: "checking",
          sortOrder: "1",
          balance: amount,
          bankAccountId: null,
          lastModifiedBy: null,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
          version: 1,
        },
      ],
      openOccurrences: [],
    }),
    {
      range: { start: "2026-11-07", end: "2026-11-07" },
      locale: "en-US",
      hiddenAccounts: hidden ? [{ kind: "account", budgetId, accountId }] : [],
    },
  );
}
const props = () => ({
  period: balances(),
  hasAccounts: true,
  currency: "USD",
  locale: "en-US",
  colors,
  zoom: 1,
  focus: null,
  onFocus: vi.fn(),
  onInspect: vi.fn(),
  onScrollContainer: vi.fn(),
});

it("observes a mounted zero-size chart, draws after reveal and cancels queued measurement after unmount", async () => {
  const input = props();
  const view = render(<AccountBalanceChart {...input} />);
  expect(observers).toHaveLength(1);
  expect(observers[0]!.observe).toHaveBeenCalledOnce();
  expect(
    view.container.querySelectorAll(".report-balance-series"),
  ).toHaveLength(0);
  width = 800;
  height = 400;
  act(() => observers[0]!.notify());
  await waitFor(() =>
    expect(
      view.container.querySelectorAll(".report-balance-point"),
    ).toHaveLength(2),
  );
  const cancel = vi.spyOn(window, "cancelAnimationFrame");
  act(() => observers[0]!.notify());
  view.unmount();
  expect(observers[0]!.disconnect).toHaveBeenCalledOnce();
  expect(cancel).toHaveBeenCalled();
  expect(input.onScrollContainer).toHaveBeenLastCalledWith(null);
  const schedule = vi.spyOn(window, "requestAnimationFrame");
  await act(async () => {
    ready();
    await Promise.resolve();
  });
  expect(schedule).not.toHaveBeenCalled();
});

it("does not relabel a hidden focused account as the total and redraws new committed balances", async () => {
  width = 800;
  height = 400;
  const input = { ...props(), focus: { date: "2026-11-07", accountId } };
  const view = render(<AccountBalanceChart {...input} />);
  expect(view.getByRole("status")).toHaveTextContent(
    "Synthetic account: $123.45",
  );
  view.rerender(<AccountBalanceChart {...input} period={balances(true)} />);
  expect(view.queryByRole("status")).toBeNull();
  expect(view.container.querySelectorAll(".report-balance-point")).toHaveLength(
    0,
  );
  view.rerender(
    <AccountBalanceChart {...input} period={balances(false, -2000)} />,
  );
  expect(view.getByRole("status")).toHaveTextContent(
    "Synthetic account: -$20.00",
  );
  expect(view.container.querySelectorAll(".report-balance-point")).toHaveLength(
    2,
  );
  for (const circle of view.container.querySelectorAll(
    ".report-balance-point",
  )) {
    expect(Number(circle.getAttribute("cx"))).toBeGreaterThan(0);
    expect(Number(circle.getAttribute("cy"))).toBeGreaterThanOrEqual(0);
  }
  view.unmount();
});

it("remeasures late fonts without a container resize and keeps long currency ticks inside the fixed axis", async () => {
  width = 800;
  height = 400;
  const view = render(
    <AccountBalanceChart
      {...props()}
      period={balances(false, 9000000000000000)}
    />,
  );
  const axis = view.container.querySelector(".report-balance-chart-axis")!;
  await waitFor(() =>
    expect(Number(axis.getAttribute("width"))).toBeGreaterThan(70),
  );
  const before = Number(axis.getAttribute("width"));
  glyphWidth = 12;
  await act(async () => {
    ready();
    await Promise.resolve();
  });
  await waitFor(() =>
    expect(Number(axis.getAttribute("width"))).toBeGreaterThan(before),
  );
  expect(
    view.container.querySelectorAll(".report-balance-series"),
  ).toHaveLength(2);
  view.unmount();
});

import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { projectCategoryReport } from "@essential-budget/platform";
import { CategoryReportChart } from "../src/reports/CategoryReportChart.js";
import { CategoryReportLegend } from "../src/reports/CategoryReportLegend.js";
import {
  categoryChartColors,
  categorySunburst,
} from "../src/reports/category-chart.js";
import { categoryFixture } from "./report-category-fixture.js";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, string>) =>
      key === "reportLabelValue" ? `${values?.label}: ${values?.value}` : key,
  }),
}));
const observers: { notify(): void; disconnect: ReturnType<typeof vi.fn> }[] =
  [];
let width = 0,
  height = 0,
  ready: () => void;
beforeEach(() => {
  observers.length = 0;
  width = 0;
  height = 0;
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
});
function props() {
  const source = categoryFixture();
  return {
    report: projectCategoryReport(source, {}),
    colors: categoryChartColors(source, false),
    currency: "USD",
    locale: "en-US",
    dark: false,
    zoom: 1,
    selected: null,
    hovered: null,
    onSelect: vi.fn(),
    onHover: vi.fn(),
    onOpen: vi.fn(),
    onClear: vi.fn(),
    onScrollContainer: vi.fn(),
  };
}
it("observes its mounted target, draws after reveal, updates committed data and cancels late fonts and measurements", async () => {
  const input = props();
  const view = render(<CategoryReportChart {...input} />);
  expect(
    view.container.querySelectorAll(".report-category-segment"),
  ).toHaveLength(0);
  width = 800;
  height = 600;
  act(() => observers[0]!.notify());
  await waitFor(() =>
    expect(
      view.container.querySelectorAll(".report-category-segment").length,
    ).toBeGreaterThan(0),
  );
  const before = view.container.querySelector(".report-category-segment");
  const selected = categorySunburst(input.report, width, height).nodes.find(
    ({ node }) => node.kind === "event" && node.events[0]!.kind === "history",
  )!.node;
  view.rerender(<CategoryReportChart {...input} selected={selected} />);
  expect(view.container.querySelector(".report-category-segment")).toBe(before);
  expect(view.getByRole("status")).toHaveTextContent(
    "Synthetic recorded event",
  );
  expect(view.getByRole("status")).toHaveTextContent("historyResolved");
  expect(view.getByRole("status")).toHaveTextContent("$0.75");
  view.rerender(
    <CategoryReportChart
      {...input}
      report={projectCategoryReport(categoryFixture(), {
        displayLevels: {
          accounts: false,
          categories: false,
          subcategories: false,
          items: false,
        },
      })}
    />,
  );
  expect(
    view.container.querySelectorAll(".report-category-segment"),
  ).toHaveLength(0);
  expect(view.getByText("reportCategoryHidden")).toBeVisible();
  view.rerender(<CategoryReportChart {...input} zoom={1.5} />);
  expect(view.container.querySelector("svg")?.getAttribute("width")).toBe(
    "1200",
  );
  const cancel = vi.spyOn(window, "cancelAnimationFrame");
  act(() => observers[0]!.notify());
  view.unmount();
  expect(observers[0]!.disconnect).toHaveBeenCalledOnce();
  expect(cancel).toHaveBeenCalled();
  expect(input.onScrollContainer.mock.calls.at(-1)?.[0]).toBeNull();
  const schedule = vi.spyOn(window, "requestAnimationFrame");
  await act(async () => {
    ready();
    await Promise.resolve();
  });
  expect(schedule).not.toHaveBeenCalled();
});

it("selects and opens actual nodes using keyboard and pointer input and gives each chart its own History pattern", () => {
  width = 800;
  height = 600;
  const input = props();
  const view = render(
    <>
      <CategoryReportChart {...input} />
      <CategoryReportChart {...input} />
    </>,
  );
  const patterns = [...view.container.querySelectorAll("pattern")].map(
    (node) => node.id,
  );
  expect(new Set(patterns).size).toBe(2);
  const segment = view.container.querySelector(".report-category-hit")!;
  fireEvent.keyDown(segment, { key: "Enter" });
  expect(input.onSelect).toHaveBeenCalledOnce();
  const selected = input.onSelect.mock.calls[0]![0];
  fireEvent.doubleClick(segment);
  expect(input.onOpen).toHaveBeenCalledWith(selected);
  fireEvent.keyDown(segment, { key: "Escape" });
  expect(input.onClear).toHaveBeenCalledOnce();
  fireEvent.focus(segment);
  expect(input.onHover).toHaveBeenCalledWith(selected.key);
  fireEvent.blur(segment);
  expect(input.onHover).toHaveBeenLastCalledWith(null);
  view.unmount();
});

it("reveals selected descendants through the displayed hierarchy and preserves distinct archive and current labels", async () => {
  vi.stubGlobal("innerWidth", 393);
  const input = props();
  const view = render(<CategoryReportLegend {...input} />);
  const target = categorySunburst(input.report, 800, 600).nodes.find(
    ({ node }) => node.kind === "event" && node.events[0]!.kind === "history",
  )!.node;
  expect(
    view.container.querySelectorAll('[data-node-kind="event"]'),
  ).toHaveLength(0);
  view.rerender(<CategoryReportLegend {...input} selected={target} />);
  const chosen = await view.findByRole("button", { pressed: true });
  expect(chosen).toHaveTextContent("$0.75");
  expect(view.getByText("Recorded account")).toBeVisible();
  fireEvent.click(chosen);
  expect(input.onSelect).toHaveBeenCalledWith(target);
  fireEvent.doubleClick(chosen);
  expect(input.onOpen).toHaveBeenCalledWith(target);
  view.rerender(
    <CategoryReportLegend
      {...input}
      report={projectCategoryReport(categoryFixture(), {
        displayLevels: { items: false },
        includeEventName: true,
      })}
      selected={target}
    />,
  );
  await waitFor(() =>
    expect(view.getByRole("button", { pressed: true })).toHaveTextContent(
      "Synthetic recorded event",
    ),
  );
  view.unmount();
});

it.each(["chart", "legend"] as const)(
  "%s opens once for a double tap followed by the browser's compatibility double-click",
  (kind) => {
    width = 800;
    height = 600;
    const input = props();
    const view = render(
      kind === "chart" ? (
        <CategoryReportChart {...input} />
      ) : (
        <CategoryReportLegend {...input} />
      ),
    );
    const target = view.container.querySelector(
      kind === "chart" ? ".report-category-hit" : ".report-category-select",
    )!;
    function touch() {
      const event = new Event("pointerup", { bubbles: true });
      Object.defineProperty(event, "pointerType", { value: "touch" });
      fireEvent(target, event);
    }
    touch();
    expect(input.onOpen).not.toHaveBeenCalled();
    touch();
    expect(input.onOpen).toHaveBeenCalledOnce();
    fireEvent.doubleClick(target);
    expect(input.onOpen).toHaveBeenCalledOnce();
    view.unmount();
  },
);

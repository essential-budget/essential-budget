import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { createLocaleSession } from "../src/localization.js";
import { LocaleProvider } from "../src/LocaleProvider.js";
import { BudgetClickSettingsModal } from "../src/home/BudgetClickSettingsModal.js";
vi.mock("../src/StandardModalLayout.js", () => ({
  StandardModalLayout: ({
    title,
    children,
  }: {
    title: string;
    children: ReactNode;
  }) => (
    <div role="dialog" aria-label={title}>
      {children}
    </div>
  ),
}));
const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((close) => close()));
async function setup(stored: unknown = undefined) {
  const write = vi.fn();
  const session = await createLocaleSession({
    store: { read: () => stored, write },
    browserLanguage: "en-US",
    timeZone: "UTC",
    development: false,
    reportMissing: vi.fn(),
  });
  cleanups.push(session.dispose);
  const view = render(
    <LocaleProvider session={session}>
      <BudgetClickSettingsModal onClose={() => {}} />
    </LocaleProvider>,
  );
  return { session, write, ...view };
}
function change(element: HTMLIonRadioGroupElement | null, value: string) {
  if (!element) throw new Error("Expected destination choices");
  fireEvent(
    element,
    new CustomEvent("ionChange", { bubbles: true, detail: { value } }),
  );
}
it("saves each immediate choice once and uses the same Cash Flow labels as Reports", async () => {
  const f = await setup();
  expect(
    screen.getByRole("dialog", { name: "Budget Click Destination" }),
  ).toBeInTheDocument();
  act(() => change(f.container.querySelector("ion-radio-group"), "calendar"));
  expect(f.session.getPreferences().budgetDestination).toEqual({
    kind: "calendar",
  });
  expect(f.write).toHaveBeenCalledTimes(1);
  act(() => change(f.container.querySelector("ion-radio-group"), "calendar"));
  expect(f.write).toHaveBeenCalledTimes(1);
  act(() => change(f.container.querySelector("ion-radio-group"), "report"));
  expect(await screen.findByText("Cash Flow Bar Chart")).toBeInTheDocument();
  expect(await screen.findByText("Cash Flow Diagram")).toBeInTheDocument();
  act(() =>
    change(
      f.container.querySelectorAll("ion-radio-group")[1] ?? null,
      "cashflow-sankey",
    ),
  );
  expect(f.session.getPreferences().budgetDestination).toEqual({
    kind: "report",
    report: "cashflow-sankey",
  });
  expect(f.write).toHaveBeenCalledTimes(3);
});
it("restores the committed radio value after storage failure and allows another explicit choice", async () => {
  const f = await setup(),
    original = f.session.getPreferences();
  f.write.mockImplementationOnce(() => {
    throw new Error("Synthetic private storage detail");
  });
  const group =
    f.container.querySelector<HTMLIonRadioGroupElement>("ion-radio-group")!;
  group.value = "calendar";
  act(() => change(group, "calendar"));
  expect(f.session.getPreferences()).toBe(original);
  expect(group.value).toBe("planner");
  expect(screen.getByRole("alert").textContent).not.toContain(
    "Synthetic private storage detail",
  );
  expect(f.write).toHaveBeenCalledTimes(1);
  act(() => change(group, "calendar"));
  expect(f.session.getPreferences().budgetDestination).toEqual({
    kind: "calendar",
  });
  expect(screen.queryByRole("alert")).toBeNull();
});
it("preserves an unsupported archived report until a supported destination is chosen", async () => {
  const f = await setup({
    language: "en",
    formatLocale: "en-US",
    theme: "system",
    budgetDestination: { kind: "report", report: "receipt-recap" },
  });
  expect(screen.getByRole("status")).toHaveTextContent(
    "saved destination is not available yet",
  );
  expect(f.write).not.toHaveBeenCalled();
  act(() =>
    change(
      f.container.querySelectorAll("ion-radio-group")[1] ?? null,
      "category",
    ),
  );
  expect(f.session.getPreferences().budgetDestination).toEqual({
    kind: "report",
    report: "category",
  });
  expect(screen.queryByRole("status")).toBeNull();
});
it("translates the immediate destination controls and keeps unrelated preferences", async () => {
  const f = await setup({
    language: "es",
    formatLocale: "es-MX",
    theme: "dark",
    fontScale: 1.5,
  });
  expect(
    screen.getByRole("dialog", { name: "Destino al pulsar un presupuesto" }),
  ).toBeInTheDocument();
  expect(
    await screen.findByText("Calendario del Planificador"),
  ).toBeInTheDocument();
  act(() => change(f.container.querySelector("ion-radio-group"), "calendar"));
  expect(f.session.getPreferences()).toMatchObject({
    language: "es",
    formatLocale: "es-MX",
    theme: "dark",
    fontScale: 1.5,
    budgetDestination: { kind: "calendar" },
  });
});

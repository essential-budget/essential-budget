import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type * as Ionic from "@ionic/react";
import {
  createBudgetOccurrenceCollection,
  createBrowserSession,
  prepareReportForecast,
  platformError,
  type SessionContext,
  type AccountCollection,
  type CategoryCollection,
  type FlowCollection,
} from "@essential-budget/platform";
import { useReportEditors } from "../src/reports/useReportEditors.js";
import { categoryData } from "./report-category-fixture.js";

const callbacks = vi.hoisted(() => ({
  closes: [] as (() => void)[],
  t: (key: string) => key,
  present: vi.fn(async () => {}),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: callbacks.t }),
}));
vi.mock("@ionic/react", async (importOriginal) => ({
  ...(await importOriginal<typeof Ionic>()),
  useIonToast: () => [callbacks.present],
}));
vi.mock("../src/LocaleProvider.js", () => ({
  useLocaleSession: () => ({
    preferences: { formatLocale: "en-US" },
    session: { timeZone: "UTC" },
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
  }) => {
    if (!isOpen) return null;
    callbacks.closes.push(onClose);
    return (
      <div role="dialog" aria-label={title}>
        {children}
      </div>
    );
  },
}));
const cleanups: (() => void)[] = [];
beforeEach(() => {
  callbacks.closes.length = 0;
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
});
afterEach(() => {
  act(() => {
    for (const dispose of cleanups.splice(0)) dispose();
  });
});

async function fixture() {
  let data = categoryData();
  const id = (n: number) =>
    `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const context: SessionContext = {
    connectionId: id(101),
    instanceId: id(102),
    userId: id(103),
    generation: 1,
    mode: "hosted",
  };
  const lifetime = new AbortController();
  cleanups.push(() => lifetime.abort());
  const scope = {
    budgetId: data.budgetId,
    permission: data.permission,
    scopeRevision: data.scopeRevision,
  };
  const shared = {
    context,
    lifetime: lifetime.signal,
    journal: { read: () => [], put: () => {}, remove: () => {} },
  };
  const read = vi.fn(async () => data);
  const unavailable = async () => {
    throw platformError("capability_unavailable");
  };
  const store = createBudgetOccurrenceCollection({
    ...shared,
    initial: scope,
    data: { readBudgetOccurrences: read },
  });
  const unused = () => {
    throw new Error("Unrelated collection used by resolution");
  };
  const unrelated = {
    getSnapshot: unused,
    getPendingIntent: unused,
    subscribe: unused,
    subscribeCommitted: unused,
    refresh: unused,
    settled: unused,
    recover: unused,
    mutate: unused,
    retry: unused,
    dispose: unused,
  } satisfies AccountCollection & CategoryCollection & FlowCollection;
  const accountStore = unrelated,
    categoryStore = unrelated,
    flowStore = unrelated;
  const controller = createBrowserSession({
    storage: localStorage,
    fetch: unavailable,
  });
  cleanups.push(controller.dispose, store.dispose);
  await store.refresh();
  const forecast = prepareReportForecast(
    { data, committed: [], pending: [] },
    { until: "2026-01-31", locale: "en-US", dark: false },
  );
  const rows = forecast.rows.filter((row) => row.kind === "occurrence");
  const first = rows.find(
      (row) => row.occurrence.flowId === data.flows[1]!.id,
    )!,
    second = rows.find((row) => row.occurrence.flowId === data.flows[0]!.id)!;
  function Harness() {
    const editors = useReportEditors({
      controller,
      store,
      accountStore,
      categoryStore,
      flowStore,
      currency: "USD",
      dark: false,
      forecast,
    });
    return (
      <>
        <button onClick={() => editors.openResolution(first, "skip")}>
          First
        </button>
        <button onClick={() => editors.openResolution(second, "skip")}>
          Second
        </button>
        <button
          onClick={() =>
            editors.openReportEvent(
              forecast.rows.find((row) => row.kind === "history")!.key,
            )
          }
        >
          History
        </button>
        {editors.dialogs}
      </>
    );
  }
  const view = render(<Harness />);
  return {
    view,
    read,
    async open(name: "First" | "Second") {
      await act(async () => {
        fireEvent.click(view.getByRole("button", { name }));
      });
      expect(
        view.getByRole("dialog", { name: "deleteOccurrence" }),
      ).toBeInTheDocument();
    },
    async finishFirst() {
      data = {
        ...data,
        scopeRevision: data.scopeRevision + 1,
        flows: data.flows.filter((flow) => flow.id !== first.occurrence.flowId),
      };
      await act(async () => {
        await store.refresh();
      });
    },
  };
}

it("replaces the pinned resolution target before the prior occurrence finishes", async () => {
  const value = await fixture();
  await value.open("First");
  await value.open("Second");
  await value.finishFirst();
  expect(
    value.view.getByRole("dialog", { name: "deleteOccurrence" }),
  ).toBeInTheDocument();
});

it("ignores an older overlay dismissal after a newer report action opens", async () => {
  const value = await fixture();
  await value.open("First");
  const oldClose = callbacks.closes.at(-1)!;
  await value.open("Second");
  await act(async () => {
    oldClose();
  });
  expect(
    value.view.getByRole("dialog", { name: "deleteOccurrence" }),
  ).toBeInTheDocument();
  await act(async () => {
    callbacks.closes.at(-1)!();
  });
  expect(value.view.queryByRole("dialog")).not.toBeInTheDocument();
});

it("ignores an older History dismissal after replacement report inspection opens", async () => {
  const value = await fixture();
  await act(async () => {
    fireEvent.click(value.view.getByRole("button", { name: "History" }));
  });
  expect(
    value.view.getByRole("dialog", { name: "historyTitle" }),
  ).toBeInTheDocument();
  const oldClose = callbacks.closes.at(-1)!;
  await act(async () => {
    fireEvent.click(value.view.getByRole("button", { name: "History" }));
  });
  await act(async () => {
    oldClose();
  });
  expect(
    value.view.getByRole("dialog", { name: "historyTitle" }),
  ).toBeInTheDocument();
  await act(async () => {
    callbacks.closes.at(-1)!();
  });
  expect(value.view.queryByRole("dialog")).not.toBeInTheDocument();
});

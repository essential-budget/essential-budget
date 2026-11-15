import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import {
  createHomeDashboardSession,
  platformError,
  type BudgetCollection,
  type HomeDashboardResult,
  type SessionContext,
} from "@essential-budget/platform";
import { createLocaleSession } from "../src/localization.js";
import { LocaleProvider } from "../src/LocaleProvider.js";
import { ReadyHome } from "../src/home/ReadyHome.js";
import HomeCard from "../src/home/HomeCard.js";
const navigation = vi.hoisted(() => ({ navigate: vi.fn() }));
vi.mock("../src/useNavigation.js", () => ({ useNavigation: () => navigation }));
const cleanups: Array<() => void> = [];
afterEach(() => {
  act(() => cleanups.splice(0).forEach((close) => close()));
  navigation.navigate.mockReset();
});
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const context: SessionContext = {
  connectionId: id(1),
  instanceId: id(2),
  userId: id(3),
  mode: "hosted",
  generation: 1,
};
function summary(): HomeDashboardResult {
  return {
    recentReceipts: [
      {
        id: id(10),
        budgetId: id(20),
        budgetName: "Old budget name",
        label: "Known merchant",
      },
      {
        id: id(11),
        budgetId: id(20),
        budgetName: "Old budget name",
        label: null,
      },
      {
        id: id(12),
        budgetId: id(21),
        budgetName: "Other budget",
        label: "Hidden merchant",
      },
    ],
    recentShoppingLists: [],
    recentRecipes: [],
    themes: [{ id: id(13), name: "Synthetic theme" }],
    iconSets: [],
  };
}
async function setup() {
  const session = await createLocaleSession({
    store: { read: () => undefined, write: () => {} },
    browserLanguage: "en-US",
    timeZone: "UTC",
    development: false,
    reportMissing: vi.fn(),
  });
  const lifetime = new AbortController();
  const readHomeDashboard = vi.fn(async () => summary());
  const home = createHomeDashboardSession({
    context,
    lifetime: lifetime.signal,
    data: { readHomeDashboard },
  });
  const listeners = new Set<() => void>();
  let state: ReturnType<BudgetCollection["getSnapshot"]> = {
    rows: [
      {
        id: id(20),
        name: "Synthetic budget",
        currency: "USD",
        permission: "owner",
        version: 1,
        pending: null,
      },
    ],
    details: {},
    pending: [],
    scopeRevision: 0,
    readGeneration: 0,
    refreshing: false,
    error: null,
    recoveryError: false,
  };
  const budgets = {
    getSnapshot: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    refresh: vi.fn(async () => {}),
  };
  cleanups.push(() => {
    lifetime.abort();
    session.dispose();
  });
  const mount = () =>
    render(
      <MemoryRouter>
        <LocaleProvider session={session}>
          <ReadyHome ready={{ budgets, home }} />
        </LocaleProvider>
      </MemoryRouter>,
    );
  return {
    session,
    home,
    budgets,
    readHomeDashboard,
    mount,
    revoke() {
      state = { ...state, rows: [], readGeneration: state.readGeneration + 1 };
      for (const listener of listeners) listener();
    },
  };
}
it("mounts seven retained cards with one aggregate read, current budget labels and disabled later features", async () => {
  const f = await setup(),
    view = f.mount();
  await screen.findByText("Known merchant");
  expect(view.container.querySelectorAll(".home-card")).toHaveLength(7);
  expect(f.readHomeDashboard).toHaveBeenCalledTimes(1);
  expect(f.budgets.refresh).not.toHaveBeenCalled();
  expect(screen.getByText("Receipt")).toBeInTheDocument();
  expect(screen.queryByText("Old budget name")).toBeNull();
  expect(screen.queryByText("Hidden merchant")).toBeNull();
  const merchant = screen
    .getByText("Known merchant")
    .closest<HTMLIonItemElement>("ion-item")!;
  expect(merchant.disabled).toBe(true);
  const receipts = screen.getByRole("button", { name: "Recent Receipts" });
  expect(receipts).toBeDisabled();
  expect(
    screen.getAllByText("This feature will be available in a future update."),
  ).toHaveLength(5);
  const notifications = screen.getByRole("button", {
    name: "Notifications",
  });
  expect(notifications).toBeDisabled();
  expect(notifications.closest(".home-card")).toHaveTextContent(
    "Notifications are not available in this group.",
  );
});
it("opens the saved supported destination and falls back without overwriting a later-feature preference", async () => {
  const f = await setup();
  f.mount();
  await screen.findByText("Known merchant");
  const budget = screen
    .getAllByText("Synthetic budget")[0]!
    .closest("ion-item")!;
  fireEvent.click(budget);
  expect(navigation.navigate).toHaveBeenLastCalledWith(
    `/budgets/${id(20)}/planner/grid`,
  );
  act(() => f.session.saveBudgetDestination({ kind: "calendar" }));
  fireEvent.click(budget);
  expect(navigation.navigate).toHaveBeenLastCalledWith(
    `/budgets/${id(20)}/planner/calendar`,
  );
  act(() =>
    f.session.saveBudgetDestination({
      kind: "report",
      report: "receipt-recap",
    }),
  );
  fireEvent.click(budget);
  expect(navigation.navigate).toHaveBeenLastCalledWith(
    `/budgets/${id(20)}/planner/grid`,
  );
  expect(f.session.getPreferences().budgetDestination).toEqual({
    kind: "report",
    report: "receipt-recap",
  });
  expect(screen.getByRole("status")).toHaveTextContent(
    "saved destination is not available yet",
  );
});
it("shows aggregate failure separately from empty cards and retries one shared read", async () => {
  const f = await setup();
  f.readHomeDashboard.mockRejectedValueOnce(platformError("retry_later"));
  const view = f.mount();
  await waitFor(() =>
    expect(screen.getAllByTestId("home-card-error")).toHaveLength(5),
  );
  const retry = view.container.querySelector<HTMLIonButtonElement>(
    '[data-testid="home-card-error"] ion-button',
  );
  if (!retry) throw new Error("Expected retry control");
  fireEvent.click(retry);
  await screen.findByText("Known merchant");
  expect(f.readHomeDashboard).toHaveBeenCalledTimes(2);
  expect(screen.queryByTestId("home-card-error")).toBeNull();
});
it("removes revoked budget recents immediately and refreshes without losing personal assets", async () => {
  const f = await setup();
  f.mount();
  await screen.findByText("Known merchant");
  act(() => f.revoke());
  expect(screen.queryByText("Known merchant")).toBeNull();
  await waitFor(() => expect(f.readHomeDashboard).toHaveBeenCalledTimes(2));
  await screen.findByText("Synthetic theme");
  expect(screen.queryByText("Known merchant")).toBeNull();
  expect(screen.queryByText("Hidden merchant")).toBeNull();
});

it("focuses the destination trigger before opening its modal", async () => {
  const f = await setup();
  const opened = vi.fn(() => document.activeElement);
  render(
    <LocaleProvider session={f.session}>
      <HomeCard
        title="Budgets"
        icon=""
        count={0}
        items={[]}
        emptyTitle="Empty"
        emptyMessage="Empty"
        ariaLabel="Budgets"
        onItemClick={() => {}}
        onHeaderClick={() => {}}
        onSettingsClick={opened}
        settingsLabel="Destination"
      />
    </LocaleProvider>,
  );
  const button = await screen.findByRole("button", { name: "Destination" });
  expect(button).not.toHaveFocus();
  fireEvent.click(button);
  expect(opened).toHaveBeenCalledTimes(1);
  expect(opened.mock.results[0]?.value).toBe(button);
});

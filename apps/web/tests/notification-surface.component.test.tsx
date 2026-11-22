import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/platform";
import { NotificationSurface } from "../src/NotificationSurface.js";
import { NotificationBell } from "../src/NotificationBell.js";
import { NotificationHomeCard } from "../src/home/NotificationHomeCard.js";
import {
  NotificationContext,
  NotificationPwaContext,
  type NotificationCenterValue,
} from "../src/NotificationContext.js";
import { createLocaleSession } from "../src/localization.js";
import { LocaleProvider } from "../src/LocaleProvider.js";
import { createPwaSession, type PwaSession } from "../src/pwa-session.js";
import { budgetSharingFixture } from "./budget-sharing-fixture.js";
import { notificationOwnerFixture } from "./notification-owner-fixture.js";
import {
  notificationId as id,
  notificationItem,
} from "./notification-fixture.js";

const stops: (() => void)[] = [];
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  vi.restoreAllMocks();
});
async function setup(language: "en" | "es" = "en", count = 1) {
  const f = notificationOwnerFixture(count),
    budgets = budgetSharingFixture();
  stops.push(f.dispose, budgets.dispose);
  await budgets.start();
  const locale = await createLocaleSession({
    store: {
      read: () => ({
        language,
        formatLocale: language === "en" ? "en-US" : "es-ES",
        theme: "light",
      }),
      write: vi.fn(),
    },
    browserLanguage: language,
    timeZone: "UTC",
    development: true,
    reportMissing: vi.fn(),
  });
  stops.push(locale.dispose);
  await f.owner.refresh();
  const open = vi.fn(),
    navigate = vi.fn();
  function View({ pwa }: { pwa?: PwaSession }) {
    const [selectedId, select] = useState<string | null>(null);
    const center: NotificationCenterValue = {
      owner: f.owner,
      invitations: null,
      budgets: budgets.controller.ready().budgets,
      selectedId,
      select,
      open,
      close: vi.fn(),
      navigate,
    };
    return (
      <LocaleProvider session={locale}>
        <NotificationPwaContext.Provider value={pwa}>
          <NotificationContext.Provider value={center}>
            <div data-testid="bell">
              <NotificationBell />
            </div>
            <div data-testid="home">
              <NotificationHomeCard />
            </div>
            <div data-testid="surface">
              <NotificationSurface center={center} compact />
            </div>
          </NotificationContext.Provider>
        </NotificationPwaContext.Provider>
      </LocaleProvider>
    );
  }
  return {
    ...f,
    budgets,
    open,
    navigate,
    locale,
    render: (pwa?: PwaSession) => render(<View {...(pwa ? { pwa } : {})} />),
  };
}
const surface = () => within(screen.getByTestId("surface"));
for (const language of ["en", "es"] as const) {
  it(`${language} distinguishes authorized empty history from a failed read with explicit recovery`, async () => {
    const f = await setup(language, 0);
    f.render();
    expect(
      surface().getByText(
        language === "en"
          ? "No notifications yet."
          : "Aún no hay notificaciones.",
      ),
    ).toBeVisible();
    await waitFor(() =>
      expect(
        surface().getByText(
          language === "en" ? "Mark all read" : "Marcar todas como leídas",
        ),
      ).toBeDisabled(),
    );
    f.data.readNotificationInbox.mockRejectedValueOnce(
      platformError("retry_later"),
    );
    await act(async () => {
      await f.owner.refresh().catch(() => {});
    });
    expect(
      surface().queryByText(
        language === "en"
          ? "No notifications yet."
          : "Aún no hay notificaciones.",
      ),
    ).toBeNull();
    expect(surface().getAllByRole("alert").length).toBeGreaterThan(0);
    await act(() => f.owner.refresh());
    expect(
      surface().getByText(
        language === "en"
          ? "No notifications yet."
          : "Aún no hay notificaciones.",
      ),
    ).toBeVisible();
  });
  it(`${language} shares count and selection with Home and marks only a user-selected notice`, async () => {
    const f = await setup(language, 2);
    f.render();
    expect(f.data.markNotificationsRead).not.toHaveBeenCalled();
    const bell = within(screen.getByTestId("bell")).getByRole("button");
    expect(bell).toHaveTextContent("2");
    fireEvent.click(bell);
    expect(f.open).toHaveBeenCalledOnce();
    fireEvent.click(
      surface().getByRole("button", { name: /^Synthetic notice 2/ }),
    );
    await waitFor(() => expect(f.owner.getSnapshot().unreadCount).toBe(1));
    expect(f.data.markNotificationsRead.mock.calls[0]![1].targets).toEqual([
      { notificationId: id(502), expectedVersion: 1 },
    ]);
    expect(bell).toHaveTextContent("1");
    expect(
      screen.getByTestId("home").querySelector(".card-title-badge"),
    ).toHaveTextContent("2");
    expect(
      surface().getByRole("button", { name: /^Synthetic notice 2/ }),
    ).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(
      within(screen.getByTestId("home")).getByText("Synthetic notice 1"),
    );
    expect(f.navigate).toHaveBeenCalledWith("/notifications");
    expect(
      surface().getByRole("button", { name: /^Synthetic notice 1/ }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(f.data.markNotificationsRead).toHaveBeenCalledTimes(1);
  });
}

it("offers budget navigation only from the current authorized budget list", async () => {
  const f = await setup();
  f.setRows([{ ...notificationItem(), historicalBudgetId: id(20) }]);
  await f.owner.refresh();
  f.render();
  fireEvent.click(surface().getByRole("button", { name: /^Synthetic notice/ }));
  await waitFor(() => expect(f.owner.getSnapshot().unreadCount).toBe(0));
  expect(surface().queryByText("Open budget")).toBeNull();
  f.setRows([
    { ...f.getRows()[0]!, budgetId: id(20), historicalBudgetId: null },
  ]);
  await act(() => f.owner.refresh());
  fireEvent.click(surface().getByText("Open budget"));
  expect(f.navigate).toHaveBeenCalledWith(`/budgets/${id(20)}/open`);
  f.budgets.state.members = [];
  await act(() => f.budgets.controller.ready().budgets.refresh());
  expect(surface().queryByText("Open budget")).toBeNull();
});

it("shows uncertain recovery and sends only the original command on explicit check", async () => {
  const f = await setup();
  f.data.markNotificationsRead.mockImplementationOnce(
    async (_context, command) => {
      f.commit(command);
      throw platformError("transport_outcome_unknown");
    },
  );
  f.render();
  fireEvent.click(surface().getByText("Mark all read"));
  await waitFor(() =>
    expect(surface().getByText("Check original result")).toBeVisible(),
  );
  const command = f.data.markNotificationsRead.mock.calls[0]![1];
  expect(f.data.markNotificationsRead).toHaveBeenCalledTimes(1);
  fireEvent.click(surface().getByText("Check original result"));
  await waitFor(() => expect(f.owner.getSnapshot().pending).toEqual([]));
  expect(f.data.markNotificationsRead.mock.calls[1]![1]).toEqual(command);
  expect(surface().queryByText("Check original result")).toBeNull();
});

it("keeps the synthesized update unread and uses the existing worker only after explicit application", async () => {
  const f = await setup();
  const first = new EventTarget(),
    next = Object.assign(new EventTarget(), {
      state: "installed" as const,
      postMessage: vi.fn(),
    });
  const active = Object.assign(first, {
    state: "activated" as const,
    postMessage: vi.fn(),
  });
  const registration = Object.assign(new EventTarget(), {
    waiting: next,
    active,
    installing: null,
  });
  const workers = Object.assign(new EventTarget(), {
    controller: active,
    register: vi.fn(async () => registration),
  });
  const reload = vi.fn();
  const pwa = createPwaSession({
    workers,
    base: new URL("https://example.test/"),
    reload,
  });
  stops.push(pwa.dispose);
  await waitFor(() => expect(pwa.read().update).toBe(true));
  f.render(pwa);
  fireEvent.click(surface().getByText("Mark all read"));
  await waitFor(() => expect(f.owner.getSnapshot().unreadCount).toBe(0));
  expect(pwa.read().update).toBe(true);
  expect(surface().getByText("Application update ready")).toBeVisible();
  expect(
    within(screen.getByTestId("bell")).getByRole("button"),
  ).toHaveTextContent("1");
  expect(f.data.markNotificationsRead.mock.calls[0]![1].targets).toHaveLength(
    1,
  );
  expect(next.postMessage).not.toHaveBeenCalled();
  expect(reload).not.toHaveBeenCalled();
  fireEvent.click(surface().getByText("Apply update"));
  expect(next.postMessage).toHaveBeenCalledExactlyOnceWith({
    type: "SKIP_WAITING",
  });
  await waitFor(() =>
    expect(surface().getByText("Applying update…")).toBeDisabled(),
  );
});

it("animates only an observed unread increase and cancels the animation on unmount", async () => {
  const f = await setup();
  const animate = vi.fn(),
    cancel = vi.fn();
  Object.defineProperty(HTMLElement.prototype, "animate", {
    configurable: true,
    value: animate,
  });
  animate.mockReturnValue({ cancel });
  try {
    const rendered = f.render();
    expect(animate).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByTestId("bell")).getByRole("button"));
    expect(animate).not.toHaveBeenCalled();
    f.setRows([...f.getRows(), { ...notificationItem(), id: id(502) }]);
    await act(() => f.owner.refresh());
    expect(animate).toHaveBeenCalledOnce();
    rendered.unmount();
    expect(cancel).toHaveBeenCalledOnce();
  } finally {
    Reflect.deleteProperty(HTMLElement.prototype, "animate");
  }
});

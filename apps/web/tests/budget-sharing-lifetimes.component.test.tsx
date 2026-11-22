import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useState, useSyncExternalStore, type ComponentProps } from "react";
import { MemoryRouter } from "react-router-dom";
import type { BrowserSession } from "@essential-budget/platform";
import { budgetSharingFixture, id } from "./budget-sharing-fixture.js";
import { BudgetSharingBoundary } from "../src/BudgetSharingBoundary.js";
import { BudgetSharingView } from "../src/BudgetSharingPage.js";
import { createLocaleSession } from "../src/localization.js";
import { LocaleProvider } from "../src/LocaleProvider.js";
import type { StandardModalLayout } from "../src/StandardModalLayout.js";
vi.mock("../src/useNavigation.js", () => ({
  useNavigation: () => ({ navigate: vi.fn() }),
}));
let controller: BrowserSession;
vi.mock("../src/BrowserSessionProvider.js", () => ({
  useBrowserSession: () => ({ controller }),
  useBrowserSnapshot: (value: BrowserSession) =>
    useSyncExternalStore(value.subscribe, value.getSnapshot),
}));
vi.mock("../src/SessionHome.js", () => ({
  SessionHome: () => <p>Session unavailable</p>,
}));
vi.mock("../src/StandardModalLayout.js", () => ({
  StandardModalLayout: function Modal({
    isOpen,
    title,
    children,
    onSave,
    onClose,
    saveDisabled,
    busy,
  }: ComponentProps<typeof StandardModalLayout>) {
    const [failed, setFailed] = useState(false);
    return isOpen ? (
      <div role="dialog" aria-label={title}>
        {children}
        {onSave && (
          <button
            disabled={saveDisabled || busy}
            onClick={() => {
              void onSave(new AbortController().signal).then(onClose, () =>
                setFailed(true),
              );
            }}
          >
            Confirm test dialog
          </button>
        )}
        {failed && <p>Save refused</p>}
      </div>
    ) : null;
  },
}));

const stops: (() => void)[] = [];
afterEach(() => stops.splice(0).forEach((stop) => stop()));
async function setup(options: { missingStorage?: boolean } = {}) {
  const f = budgetSharingFixture(options);
  controller = f.controller;
  const locale = await createLocaleSession({
    store: { read: () => undefined, write: vi.fn() },
    browserLanguage: "en",
    timeZone: "UTC",
    development: false,
    reportMissing: vi.fn(),
  });
  stops.push(f.dispose, locale.dispose);
  await f.start();
  const view = (key: string) => (
    <MemoryRouter initialEntries={[`/budgets/${id(20)}/sharing`]}>
      <LocaleProvider session={locale}>
        <BudgetSharingBoundary key={key}>
          {(ready) => (
            <BudgetSharingView
              sharing={ready.sharing}
              budgets={ready.budgets}
              actorId={ready.context.userId}
              budgetId={id(20)}
            />
          )}
        </BudgetSharingBoundary>
      </LocaleProvider>
    </MemoryRouter>
  );
  const rendered = render(view("first"));
  return { ...f, ...rendered, view };
}
it("requires durable browser storage before exposing sharing controls", async () => {
  const f = await setup({ missingStorage: true });
  expect(
    await screen.findByText(/Sharing requires an online group/),
  ).toBeVisible();
  expect(screen.queryByText("Remove my access")).toBeNull();
  expect(f.commands).toHaveLength(0);
});
it("retires drafts on actual sign-out and restores original uncertainty without automatic replay", async () => {
  const f = await setup();
  fireEvent.change(await screen.findByRole("textbox"), {
    target: { value: "draft@example.invalid" },
  });
  fireEvent.submit(screen.getByRole("form"));
  expect(screen.getByRole("dialog")).toBeVisible();
  await act(() => f.controller.signOut());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByText("draft@example.invalid")).toBeNull();
  expect(screen.queryByText("owner@example.invalid")).toBeNull();
  await act(() => f.signIn());
  await waitFor(() =>
    expect(
      within(screen.getByRole("region", { name: "Members" })).getAllByRole(
        "article",
      ),
    ).toHaveLength(3),
  );
  f.state.lost = true;
  fireEvent.change(
    within(
      screen.getByRole("article", { name: "viewer@example.invalid" }),
    ).getByRole("combobox"),
    { target: { value: "owner" } },
  );
  fireEvent.click(screen.getByRole("button", { name: "Confirm test dialog" }));
  await screen.findByText("Retry original request");
  const original = f.commands[0];
  await act(() => f.controller.signOut());
  expect(screen.queryByText("Retry original request")).toBeNull();
  await act(() => f.signIn());
  await screen.findByText("Retry original request");
  expect(f.commands).toHaveLength(1);
  fireEvent.click(screen.getByText("Retry original request"));
  await screen.findByText("Sharing change confirmed.");
  expect(f.commands).toEqual([original, original]);
  expect(f.receipts.size).toBe(1);
});
it("route remount discards private drafts while preserving the session-owned sharing object", async () => {
  const f = await setup();
  const owner = f.controller.ready().budgetSharing!.forBudget(id(20));
  fireEvent.change(await screen.findByRole("textbox"), {
    target: { value: "draft@example.invalid" },
  });
  f.rerender(f.view("replacement"));
  expect(await screen.findByRole("textbox")).toHaveValue("");
  expect(owner.members.getSnapshot().closed).toBe(false);
  expect(f.controller.ready().budgetSharing!.forBudget(id(20))).toBe(owner);
});

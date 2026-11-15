import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useState, useSyncExternalStore, type ComponentProps } from "react";
import type { BrowserSession } from "@essential-budget/platform";
import { browserPersonalSharingFixture } from "./sharing-fixture.js";
import { PersonalSharingBoundary } from "../src/PersonalSharingBoundary.js";
import { InvitationsPanel } from "../src/InvitationsPage.js";
import { createLocaleSession } from "../src/localization.js";
import { LocaleProvider } from "../src/LocaleProvider.js";
import type { StandardModalLayout } from "../src/StandardModalLayout.js";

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
  const f = browserPersonalSharingFixture(options);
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
  render(
    <LocaleProvider session={locale}>
      <PersonalSharingBoundary>
        {(owner) => <InvitationsPanel owner={owner.invitations} />}
      </PersonalSharingBoundary>
    </LocaleProvider>,
  );
  return f;
}
it("exposes unavailable durability without offering volatile invitation writes", async () => {
  const f = await setup({ missingStorage: true });
  expect(
    await screen.findByText(/Sharing requires an online group/),
  ).toBeVisible();
  expect(screen.queryByText("Accept")).toBeNull();
  expect(f.server.responseCalls).toBe(0);
});
it("retires private forms on sign-out and exposes the same original unknown request after signing in", async () => {
  const f = await setup();
  fireEvent.click(await screen.findByText("Accept"));
  expect(screen.getByRole("dialog")).toBeVisible();
  await act(() => f.controller.signOut());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByText("Synthetic response offer")).toBeNull();
  await act(() => f.signIn());
  fireEvent.click(await screen.findByText("Accept"));
  f.server.lostResponse = true;
  fireEvent.click(screen.getByRole("button", { name: "Confirm test dialog" }));
  await screen.findByText("Retry original request");
  const pending = f.controller
    .ready()
    .personalSharing!.invitations.getSnapshot().pending[0]!.command;
  await act(() => f.controller.signOut());
  expect(screen.queryByText("Retry original request")).toBeNull();
  await act(() => f.signIn());
  await screen.findByText("Retry original request");
  expect(
    f.controller.ready().personalSharing!.invitations.getSnapshot().pending[0]!
      .command,
  ).toEqual(pending);
  fireEvent.click(screen.getByText("Retry original request"));
  await waitFor(() =>
    expect(
      f.controller.ready().personalSharing!.invitations.getSnapshot().pending,
    ).toHaveLength(0),
  );
  expect(f.server.responseCalls).toBe(2);
});

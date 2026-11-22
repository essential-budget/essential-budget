import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useState, type ComponentProps } from "react";
import {
  platformError,
  timezoneCommandSchema,
  type TimezoneSession,
} from "@essential-budget/platform";
import type { StandardModalLayout } from "../src/StandardModalLayout.js";
import { TimezoneSettingsCard } from "../src/TimezoneSettingsCard.js";
import {
  createLocaleSession,
  type LocaleSession,
} from "../src/localization.js";
import { LocaleProvider } from "../src/LocaleProvider.js";

vi.mock("../src/StandardModalLayout.js", () => ({
  StandardModalLayout: function Modal({
    isOpen,
    title,
    children,
    onSave,
    onClose,
    dirty,
    saveDisabled,
    busy,
  }: ComponentProps<typeof StandardModalLayout>) {
    const [failed, setFailed] = useState(false);
    return isOpen ? (
      <div role="dialog" aria-label={title} data-dirty={String(dirty)}>
        {children}
        <button
          disabled={saveDisabled || busy}
          onClick={() => {
            void onSave?.(new AbortController().signal).then(onClose, () =>
              setFailed(true),
            );
          }}
        >
          Save test dialog
        </button>
        <button disabled={busy} onClick={onClose}>
          Close test dialog
        </button>
        {failed && <p role="alert">Save refused</p>}
      </div>
    ) : null;
  },
}));
const stops: (() => void)[] = [];
afterEach(() => stops.splice(0).forEach((stop) => stop()));
async function setup(language: "en" | "es" = "en", zone = "UTC") {
  const session = await createLocaleSession({
    store: {
      read: () => ({
        language,
        formatLocale: language === "en" ? "en-US" : "es-ES",
        theme: "light",
      }),
      write: vi.fn(),
    },
    browserLanguage: language,
    timeZone: zone,
    development: false,
    reportMissing: vi.fn(),
  });
  await session.loadSettings();
  stops.push(session.dispose);
  let snapshot: ReturnType<TimezoneSession["getSnapshot"]> = Object.freeze({
    timezone: zone,
    settingsVersion: 1,
    available: true,
    pending: [],
    refreshing: false,
    refreshRequired: false,
    recoveryError: false,
    error: null,
    refreshError: null,
    closed: false,
  });
  const listeners = new Set<() => void>();
  const update = (value: Partial<typeof snapshot>) => {
    snapshot = Object.freeze({ ...snapshot, ...value });
    for (const listener of listeners) listener();
  };
  const receipt = (requestId: string, timezone: "UTC" | "Asia/Tokyo") => ({
    requestId,
    timezone,
    userId: "00000000-0000-4000-8000-000000000001",
    settingsVersion: 2,
    scopeRevision: 2,
  });
  const owner: TimezoneSession = {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    mutate: vi.fn(async (raw) => {
      const command = timezoneCommandSchema.parse(raw);
      update({ timezone: command.timezone, settingsVersion: 2 });
      return {
        ...receipt(command.requestId, "Asia/Tokyo"),
        timezone: command.timezone,
      };
    }),
    retry: vi.fn(async (requestId) => {
      update({
        timezone: "Asia/Tokyo",
        settingsVersion: 2,
        pending: [],
        error: null,
      });
      return receipt(requestId, "Asia/Tokyo");
    }),
    refresh: vi.fn(async () => {
      update({ refreshRequired: false, refreshError: null });
    }),
    recover: vi.fn(() => update({ recoveryError: false })),
    dispose: vi.fn(),
  };
  function view(locale: LocaleSession) {
    return (
      <LocaleProvider session={locale}>
        <TimezoneSettingsCard owner={owner} />
      </LocaleProvider>
    );
  }
  const rendered = render(view(session));
  const row = rendered.container.querySelector("#timezone ion-item")!;
  return {
    ...rendered,
    session,
    owner,
    update,
    row,
    view,
    title: language === "en" ? "Timezone" : "Zona horaria",
  };
}
it.each(["en", "es"] as const)(
  "%s stages all retained choices and commits only after Save",
  async (language) => {
    const f = await setup(language);
    fireEvent.click(f.row);
    const dialog = screen.getByRole("dialog", { name: f.title });
    expect(dialog.querySelectorAll(".selection-modal-item")).toHaveLength(12);
    expect(dialog).toHaveAttribute("data-dirty", "false");
    fireEvent.click(
      within(dialog).getByText(
        language === "en" ? "Tokyo (JST)" : "Tokio (JST)",
      ),
    );
    expect(dialog).toHaveAttribute("data-dirty", "true");
    expect(f.owner.mutate).not.toHaveBeenCalled();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save test dialog" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(f.owner.mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        command: "timezone.set",
        timezone: "Asia/Tokyo",
        expectedVersion: 1,
      }),
    );
    expect(f.row.textContent).toContain(
      language === "en" ? "Tokyo (JST)" : "Tokio (JST)",
    );
  },
);
it("preserves an imported zone until an explicit retained selection is saved", async () => {
  const f = await setup("en", "Asia/Kolkata");
  expect(f.row.textContent).toContain("Asia/Kolkata");
  fireEvent.click(f.row);
  const dialog = screen.getByRole("dialog", { name: f.title });
  expect(
    within(dialog).getByRole("button", { name: "Save test dialog" }),
  ).toBeDisabled();
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Close test dialog" }),
  );
  expect(f.owner.mutate).not.toHaveBeenCalled();
  expect(f.owner.getSnapshot().timezone).toBe("Asia/Kolkata");
});
it("retains the chosen draft across a timezone-only locale view and requires explicit conflict review", async () => {
  const f = await setup();
  fireEvent.click(f.row);
  let dialog = screen.getByRole("dialog", { name: f.title });
  fireEvent.click(within(dialog).getByText("Tokyo (JST)"));
  act(() => f.update({ timezone: "America/New_York", settingsVersion: 2 }));
  f.rerender(
    f.view(Object.freeze({ ...f.session, timeZone: "America/New_York" })),
  );
  dialog = screen.getByRole("dialog", { name: f.title });
  expect(
    within(dialog).getByText("Tokyo (JST)").closest("ion-item"),
  ).toHaveClass("selection-modal-item-selected");
  expect(
    within(dialog).getByRole("button", { name: "Save test dialog" }),
  ).toBeDisabled();
  fireEvent.click(
    within(dialog).getByText("Keep my selection and review current settings"),
  );
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Save test dialog" }),
  );
  await waitFor(() =>
    expect(f.owner.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ timezone: "Asia/Tokyo", expectedVersion: 2 }),
    ),
  );
});
it("uses the recovered exact request instead of opening a replacement selection", async () => {
  const f = await setup();
  const command = timezoneCommandSchema.parse({
    command: "timezone.set",
    requestId: "00000000-0000-4000-8000-000000000002",
    expectedVersion: 1,
    timezone: "Asia/Tokyo",
  });
  act(() =>
    f.update({
      pending: [{ command, status: "uncertain" }],
      error: platformError("transport_outcome_unknown"),
    }),
  );
  fireEvent.click(f.row);
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByText("Retry timezone change"));
  await waitFor(() =>
    expect(f.owner.retry).toHaveBeenCalledExactlyOnceWith(command.requestId),
  );
  expect(f.owner.mutate).not.toHaveBeenCalled();
  await screen.findByText("Timezone saved.");
});
it("offers separate journal and read recovery without dispatching a write", async () => {
  const f = await setup();
  act(() =>
    f.update({
      recoveryError: true,
      refreshRequired: true,
      refreshError: platformError("retry_later"),
    }),
  );
  fireEvent.click(screen.getByText("Check pending changes"));
  expect(f.owner.recover).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText("Refresh account settings"));
  await waitFor(() => expect(f.owner.refresh).toHaveBeenCalledOnce());
  expect(f.owner.mutate).not.toHaveBeenCalled();
  expect(f.owner.retry).not.toHaveBeenCalled();
});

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
import { errorTranslationKey } from "@essential-budget/platform";
import type { StandardModalLayout } from "../src/StandardModalLayout.js";
import { DevicePreferencesResetCard } from "../src/DevicePreferencesResetCard.js";
import {
  createLocaleSession,
  type LocaleSession,
} from "../src/localization.js";
import { LocaleProvider } from "../src/LocaleProvider.js";

// Native dismissal/focus and modal cancellation are covered by the built browser journey.
vi.mock("../src/StandardModalLayout.js", () => ({
  StandardModalLayout: function Modal({
    isOpen,
    title,
    children,
    onSave,
    onClose,
    saveLabel,
    busy,
  }: ComponentProps<typeof StandardModalLayout>) {
    const [failure, setFailure] = useState<string>();
    return isOpen ? (
      <div role="dialog" aria-label={title}>
        {children}
        <button
          disabled={busy}
          onClick={() => {
            void onSave?.(new AbortController().signal).then(onClose, (error) =>
              setFailure(errorTranslationKey(error)),
            );
          }}
        >
          {saveLabel}
        </button>
        <button disabled={busy} onClick={onClose}>
          Cancel test dialog
        </button>
        {failure && <p role="alert">{failure}</p>}
      </div>
    ) : null;
  },
}));
const stops: (() => void)[] = [];
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  vi.restoreAllMocks();
});
async function setup(language: "en" | "es" = "en") {
  const write = vi.fn();
  const defaults = {
    language,
    formatLocale: language === "en" ? "en-US" : "es-ES",
    theme: "system" as const,
  };
  const session = await createLocaleSession({
    store: {
      read: () => ({
        ...defaults,
        theme: "dark",
        dateFormat: "long",
        fontScale: 1.5,
        budgetDestination: { kind: "calendar" },
      }),
      write,
    },
    defaultPreferences: defaults,
    browserLanguage: "fr-FR",
    timeZone: "Asia/Tokyo",
    development: false,
    reportMissing: vi.fn(),
  });
  await session.loadSettings();
  stops.push(session.dispose);
  const view = (locale: LocaleSession) => (
    <LocaleProvider session={locale}>
      <DevicePreferencesResetCard />
    </LocaleProvider>
  );
  const rendered = render(view(session));
  return {
    ...rendered,
    view,
    session,
    write,
    defaults,
    trigger: rendered.container.querySelector("#clear-data ion-button")!,
    save: language === "en" ? "Reset preferences" : "Restablecer preferencias",
  };
}
it.each(["en", "es"] as const)(
  "%s confirms and cancels without changes, then resets offline",
  async (language) => {
    const f = await setup(language),
      before = f.session.getPreferences();
    fireEvent.click(f.trigger);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent(
      language === "en"
        ? "backups, recovery information"
        : "copias de seguridad, la información de recuperación",
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Cancel test dialog" }),
    );
    expect(f.write).not.toHaveBeenCalled();
    expect(f.session.getPreferences()).toBe(before);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    fireEvent.click(f.trigger);
    fireEvent.click(screen.getByRole("button", { name: f.save }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(f.write).toHaveBeenCalledExactlyOnceWith(f.defaults);
    expect(f.session.getPreferences()).toEqual(f.defaults);
    expect(f.session.timeZone).toBe("Asia/Tokyo");
    expect(screen.getByRole("status")).toHaveTextContent(
      language === "en"
        ? "Device preferences reset."
        : "Preferencias del dispositivo restablecidas.",
    );
  },
);
it("retains the confirmation and committed value after storage failure, then explicitly retries", async () => {
  const f = await setup(),
    before = f.session.getPreferences();
  f.write.mockImplementationOnce(() => {
    throw Error("Synthetic private failure");
  });
  fireEvent.click(f.trigger);
  fireEvent.click(screen.getByRole("button", { name: f.save }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "preferences_save",
  );
  expect(f.session.getPreferences()).toBe(before);
  expect(screen.queryByRole("status")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: f.save }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(f.write).toHaveBeenCalledTimes(2);
  expect(f.session.getPreferences()).toEqual(f.defaults);
});
it.each([false, true])(
  "keeps a reset scoped when its owner retires: %s",
  async (retire) => {
    const f = await setup();
    let finish!: () => void;
    const held = new Promise<void>((resolve) => {
      finish = resolve;
    });
    vi.spyOn(f.session.i18n, "changeLanguage").mockImplementationOnce(
      async () => {
        await held;
        return f.session.i18n.t;
      },
    );
    fireEvent.click(f.trigger);
    fireEvent.click(screen.getByRole("button", { name: f.save }));
    expect(screen.getByRole("button", { name: f.save })).toBeDisabled();
    expect(f.trigger).toHaveProperty("disabled", true);
    fireEvent.click(f.trigger);
    expect(f.write).not.toHaveBeenCalled();
    if (retire) f.unmount();
    else f.rerender(f.view(Object.freeze({ ...f.session, timeZone: "UTC" })));
    await act(async () => {
      finish();
      await held;
    });
    if (retire) expect(f.write).not.toHaveBeenCalled();
    else {
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(f.write).toHaveBeenCalledExactlyOnceWith(f.defaults);
    }
  },
);

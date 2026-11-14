import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useLayoutEffect, useState, type ComponentProps } from "react";
import type * as SettingsCatalog from "@essential-budget/platform/settings-catalog";
import type { StandardModalLayout } from "../src/StandardModalLayout.js";
import { PreferencesPage } from "../src/PreferencesPage.js";
import {
  createLocaleSession,
  type LocaleSession,
} from "../src/localization.js";
import { LocaleProvider } from "../src/LocaleProvider.js";

vi.mock("../src/components/AppHeader.js", () => ({
  AppHeader: ({ featureName }: { featureName: string }) => (
    <h1>{featureName}</h1>
  ),
}));
vi.mock("../src/StandardModalLayout.js", () => ({
  StandardModalLayout: function Modal({
    isOpen,
    title,
    children,
    dirty,
    onSave,
    onClose,
  }: ComponentProps<typeof StandardModalLayout>) {
    const [failed, setFailed] = useState(false);
    return isOpen ? (
      <div role="dialog" aria-label={title} data-dirty={String(dirty)}>
        {children}
        <button
          onClick={() => {
            void onSave?.(new AbortController().signal).then(onClose, () =>
              setFailed(true),
            );
          }}
        >
          Save test dialog
        </button>
        <button onClick={onClose}>Close test dialog</button>
        {failed && <p role="alert">Save refused</p>}
      </div>
    ) : null;
  },
}));
const stops: (() => void)[] = [];
afterEach(() => stops.splice(0).forEach((stop) => stop()));
function ObservedPage({
  session,
  onCommit,
}: {
  session: LocaleSession;
  onCommit?: () => void;
}) {
  useLayoutEffect(() => {
    onCommit?.();
  });
  return (
    <LocaleProvider session={session}>
      <PreferencesPage />
    </LocaleProvider>
  );
}
async function setup(language: "en" | "es" = "en") {
  const write = vi.fn();
  const session = await createLocaleSession({
    store: {
      read: () => ({
        language,
        formatLocale: language === "en" ? "en-US" : "es-ES",
        theme: "system",
      }),
      write,
    },
    browserLanguage: language,
    timeZone: "UTC",
    development: false,
    reportMissing: vi.fn(),
  });
  stops.push(session.dispose);
  const view = render(<ObservedPage session={session} />);
  const title = language === "en" ? "Date Format" : "Formato de fecha";
  const row = await waitFor(() => {
    const control = view.container.querySelector("#date-format ion-item");
    if (!control) throw Error("Expected date format control");
    return control;
  });
  return { ...view, session, write, row, title };
}
it.each(["en", "es"] as const)(
  "%s preserves card order, commits the selected style and formats its examples",
  async (language) => {
    const f = await setup(language);
    const ids = (selector: string, attribute: string) =>
      [...f.container.querySelectorAll(selector)].map((node) =>
        node.getAttribute(attribute),
      );
    expect(ids(".settings-toc button", "data-section-id")).toEqual(
      ids(".app-settings-page ion-card", "id"),
    );
    expect(f.row.textContent).toContain(
      language === "en" ? "Short (1/15/25)" : "Corto (15/1/25)",
    );
    fireEvent.click(f.row);
    const dialog = screen.getByRole("dialog", { name: f.title });
    expect(dialog).toHaveAttribute("data-dirty", "false");
    fireEvent.click(
      within(dialog).getByText(
        language === "en"
          ? "Long (January 15, 2025)"
          : "Largo (15 de enero de 2025)",
      ),
    );
    expect(f.session.getPreferences()).not.toHaveProperty("dateFormat");
    expect(dialog).toHaveAttribute("data-dirty", "true");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save test dialog" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(f.write).toHaveBeenCalledExactlyOnceWith({
      language,
      formatLocale: language === "en" ? "en-US" : "es-ES",
      theme: "system",
      dateFormat: "long",
    });
    expect(f.row.textContent).toContain(
      language === "en" ? "January 15, 2025" : "15 de enero de 2025",
    );
    await act(() =>
      f.session.save(
        { ...f.session.getPreferences(), formatLocale: "en-US" },
        new AbortController().signal,
      ),
    );
    expect(f.row.textContent).toContain("January 15, 2025");
  },
);
it("keeps the committed preference after storage refusal and permits the same explicit save to retry", async () => {
  const f = await setup();
  fireEvent.click(f.row);
  const dialog = screen.getByRole("dialog", { name: f.title });
  fireEvent.click(within(dialog).getByText("Medium (Jan 15, 2025)"));
  f.write.mockImplementationOnce(() => {
    throw Error("Synthetic private storage detail");
  });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Save test dialog" }),
  );
  await screen.findByRole("alert");
  expect(f.session.getPreferences()).not.toHaveProperty("dateFormat");
  expect(f.row.textContent).toContain("Short (1/15/25)");
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Save test dialog" }),
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(f.write).toHaveBeenCalledTimes(2);
  expect(f.session.getPreferences().dateFormat).toBe("medium");
});

it("loads the current session's settings catalog after a locale-provider replacement", async () => {
  const f = await setup();
  let finish!: (catalog: typeof SettingsCatalog) => void;
  const pending = new Promise<typeof SettingsCatalog>((resolve) => {
    finish = resolve;
  });
  const next = await createLocaleSession({
    store: {
      read: () => ({ language: "es", formatLocale: "es-ES", theme: "system" }),
      write: vi.fn(),
    },
    browserLanguage: "es",
    timeZone: "UTC",
    development: false,
    reportMissing: vi.fn(),
    loadSettings: () => pending,
  });
  stops.push(next.dispose);
  const transitions: string[] = [];
  f.rerender(
    <ObservedPage
      session={next}
      onCommit={() => transitions.push(f.container.textContent ?? "")}
    />,
  );
  expect(
    transitions.some((text) => text.includes("dateFormatDescription")),
  ).toBe(false);
  await waitFor(() =>
    expect(f.container.querySelector("#date-format")).toBeNull(),
  );
  await act(async () =>
    finish(await import("@essential-budget/platform/settings-catalog")),
  );
  await waitFor(() =>
    expect(f.container.querySelector("#date-format")?.textContent).toContain(
      "Corto (15/1/25)",
    ),
  );
  expect(f.container.querySelector("#date-format")?.textContent).toContain(
    "Formato de fecha",
  );
  expect(f.container.textContent).not.toContain("dateFormatDescription");
});

it("keeps an open preference draft and loaded namespace across a timezone-only session view", async () => {
  const f = await setup();
  fireEvent.click(f.row);
  const dialog = screen.getByRole("dialog", { name: f.title });
  fireEvent.click(within(dialog).getByText("Long (January 15, 2025)"));
  const transitions: boolean[] = [];
  f.rerender(
    <ObservedPage
      session={Object.freeze({ ...f.session, timeZone: "Asia/Tokyo" })}
      onCommit={() =>
        transitions.push(!!f.container.querySelector("#date-format"))
      }
    />,
  );
  expect(screen.getByRole("dialog", { name: f.title })).toBe(dialog);
  expect(dialog).toHaveAttribute("data-dirty", "true");
  expect(transitions.every(Boolean)).toBe(true);
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Save test dialog" }),
  );
  await waitFor(() =>
    expect(f.session.getPreferences().dateFormat).toBe("long"),
  );
});

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import type * as Ionic from "@ionic/react";
import { MemoryRouter } from "react-router-dom";
import type { RestoreSetup } from "@essential-budget/platform";
import { RestoreDialog } from "../src/RestoreDialog.js";
import { AppHeader } from "../src/components/AppHeader.js";
import type { StandardModalLayout } from "../src/StandardModalLayout.js";
import {
  createLocaleSession,
  type LocaleSession,
} from "../src/localization.js";
import { LocaleProvider } from "../src/LocaleProvider.js";

vi.mock("@ionic/react", async (original) => ({
  ...(await original<typeof Ionic>()),
  IonInput: ({ label }: ComponentProps<typeof Ionic.IonInput>) => (
    <label>{label}</label>
  ),
}));
vi.mock("../src/StandardModalLayout.js", () => ({
  StandardModalLayout: ({
    isOpen,
    title,
    children,
  }: ComponentProps<typeof StandardModalLayout>) =>
    isOpen ? (
      <div role="dialog" aria-label={title}>
        {children}
      </div>
    ) : null,
}));
const stops: (() => void)[] = [];
afterEach(() => {
  cleanup();
  stops.splice(0).forEach((stop) => stop());
  vi.restoreAllMocks();
});
async function locale() {
  const session = await createLocaleSession({
    store: { read: () => undefined, write: () => {} },
    browserLanguage: "en",
    timeZone: "UTC",
    development: false,
    reportMissing: vi.fn(),
  });
  stops.push(session.dispose);
  return session;
}
function restoreOwner() {
  const snapshot: ReturnType<RestoreSetup["getSnapshot"]> = Object.freeze({
    phase: "input",
    progress: null,
    review: null,
    pending: [],
    result: null,
    error: null,
    cleanupPending: false,
  });
  const dispose = vi.fn();
  const owner: RestoreSetup = {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    start: async () => {},
    confirm: () => {},
    check: async () => {},
    finish: async () => {},
    reset: () => {},
    cancel: () => {},
    dispose,
  };
  return { owner, dispose };
}
it("preserves the restore owner and selected file across timezone views, then retires on locale replacement", async () => {
  const session = await locale(),
    replacement = await locale();
  const first = restoreOwner(),
    second = restoreOwner();
  const create = vi
    .fn<ComponentProps<typeof RestoreDialog>["create"]>()
    .mockReturnValueOnce(first.owner)
    .mockReturnValue(second.owner);
  const content = (value: LocaleSession) => (
    <LocaleProvider session={value}>
      <RestoreDialog create={create} onClose={() => {}} />
    </LocaleProvider>
  );
  const view = render(content(session));
  const file = screen.getByLabelText("Backup ZIP files");
  fireEvent.change(file, {
    target: {
      files: [
        new File(["synthetic"], "synthetic.zip", { type: "application/zip" }),
      ],
    },
  });
  expect(screen.getByText("Passphrase for synthetic.zip")).toBeVisible();
  view.rerender(content(Object.freeze({ ...session, timeZone: "Asia/Tokyo" })));
  expect(create).toHaveBeenCalledTimes(1);
  expect(first.dispose).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Backup ZIP files")).toBe(file);
  expect(screen.getByText("Passphrase for synthetic.zip")).toBeVisible();
  view.rerender(content(replacement));
  expect(first.dispose).toHaveBeenCalledTimes(1);
  expect(create).toHaveBeenCalledTimes(2);
  view.unmount();
  expect(second.dispose).toHaveBeenCalledTimes(1);
});
it("keeps a pending header theme save across a timezone view and cancels it on unmount", async () => {
  const base = await locale();
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.classList.contains("header-buttons") ? 1200 : 100;
    },
  );
  let finish = () => {};
  const signals: AbortSignal[] = [];
  const save: LocaleSession["save"] = (_preferences, signal) => {
    if (!signal) throw new Error("Expected scoped operation signal");
    signals.push(signal);
    return new Promise<void>((resolve) => {
      finish = resolve;
    });
  };
  const session = { ...base, save };
  const content = (value: LocaleSession) => (
    <MemoryRouter>
      <LocaleProvider session={value}>
        <AppHeader />
      </LocaleProvider>
    </MemoryRouter>
  );
  const view = render(content(session));
  const button = screen.getByRole("button", {
    name: base.i18n.t("switchDark"),
  });
  fireEvent.click(button);
  expect(signals).toHaveLength(1);
  expect(button).toBeDisabled();
  view.rerender(content(Object.freeze({ ...session, timeZone: "Asia/Tokyo" })));
  expect(signals[0]?.aborted).toBe(false);
  await act(async () => finish());
  expect(button).toBeEnabled();
  fireEvent.click(button);
  expect(signals).toHaveLength(2);
  view.unmount();
  expect(signals[1]?.aborted).toBe(true);
  await act(async () => finish());
});

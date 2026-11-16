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
  commonEn,
  commonEs,
  parseInstanceMemberResetCode,
} from "@essential-budget/platform";
import { GroupMemberResetPanel } from "../src/GroupMemberResetPanel.js";
import { LocaleProvider } from "../src/LocaleProvider.js";
import { createLocaleSession } from "../src/localization.js";
import type { StandardModalLayout } from "../src/StandardModalLayout.js";
import {
  groupMemberResetFixture,
  resetConnection,
  resetId as id,
} from "./group-member-reset-fixture.js";
vi.mock("../src/StandardModalLayout.js", () => ({
  StandardModalLayout: function Modal({
    title,
    children,
    onSave,
    onClose,
    onBeforeClose,
  }: ComponentProps<typeof StandardModalLayout>) {
    const [failed, setFailed] = useState(false);
    return (
      <div role="dialog" aria-label={title}>
        {children}
        {onSave && (
          <button
            onClick={() => {
              void onSave(new AbortController().signal).then(onClose, () =>
                setFailed(true),
              );
            }}
          >
            Confirm test dialog
          </button>
        )}
        <button
          onClick={() => {
            void Promise.resolve(
              onBeforeClose?.(new AbortController().signal),
            ).then(onClose);
          }}
        >
          Close test dialog
        </button>
        {failed && <p role="alert">Save refused</p>}
      </div>
    );
  },
}));
const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
async function setup(language: "en" | "es" = "en") {
  vi.spyOn(crypto, "randomUUID").mockReturnValue(id(70));
  const f = groupMemberResetFixture();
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
    development: false,
    reportMissing: vi.fn(),
  });
  const view = (shown = true) => (
    <LocaleProvider session={locale}>
      {shown && (
        <GroupMemberResetPanel owner={f.owner} connection={resetConnection} />
      )}
    </LocaleProvider>
  );
  const rendered = render(view()),
    labels = language === "en" ? commonEn : commonEs;
  stops.push(f.dispose, locale.dispose);
  async function find() {
    fireEvent.change(screen.getByLabelText(labels.email), {
      target: { value: "member@example.test" },
    });
    const form = screen.getByLabelText(labels.email).closest("form");
    if (!form) throw new Error("Synthetic member lookup form required");
    fireEvent.submit(form);
    await waitFor(() =>
      expect(f.owner.memberLookup.getSnapshot().status).toBe("ready"),
    );
  }
  async function issue() {
    await find();
    fireEvent.click(screen.getByText(labels.memberResetAdminCreate));
    fireEvent.click(screen.getByText("Confirm test dialog"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  }
  return { ...f, ...rendered, labels, view, find, createCode: issue };
}
it("associates an invalid email with its localized focused error", async () => {
  const f = await setup(),
    input = screen.getByLabelText(f.labels.email);
  fireEvent.invalid(input);
  expect(input).toHaveAttribute("aria-invalid", "true");
  await waitFor(() => expect(screen.getByRole("alert")).toHaveFocus());
  expect(input).toHaveAttribute(
    "aria-describedby",
    screen.getByRole("alert").id,
  );
  expect(f.issue).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: "member@example.test" } });
  expect(input).toHaveAttribute("aria-invalid", "false");
  expect(screen.queryByRole("alert")).toBeNull();
});
it("removed receipt storage shows a local repair action and clears its warning after saving", async () => {
  const f = await setup();
  await f.createCode();
  f.storage.clear();
  fireEvent.click(screen.getByText(f.labels.memberResetReloadHistory));
  await waitFor(() =>
    expect(screen.getByText(f.labels.memberResetUnsaved)).toBeInTheDocument(),
  );
  expect(
    screen.getByText(f.labels.memberResetStorageError),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByText(f.labels.memberResetRepairStorage));
  await waitFor(() =>
    expect(screen.queryByText(f.labels.memberResetUnsaved)).toBeNull(),
  );
  expect(screen.queryByText(f.labels.memberResetStorageError)).toBeNull();
  expect(f.issue).toHaveBeenCalledOnce();
  expect(f.read).not.toHaveBeenCalled();
});
it.each(["en", "es"] as const)(
  "confirms selected-member issuance and displays a transient project-bound code in %s",
  async (language) => {
    const f = await setup(language);
    await f.find();
    expect(f.generate).not.toHaveBeenCalled();
    expect(f.issue).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText(f.labels.memberResetAdminCreate));
    expect(f.generate).not.toHaveBeenCalled();
    expect(
      within(screen.getByRole("dialog")).getByText(
        f.labels.memberResetAdminReplaceWarning,
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByText("Confirm test dialog"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(f.issue).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByText(f.labels.memberResetAdminViewCode));
    const input = screen.getByLabelText(f.labels.memberResetCode);
    expect(input).toHaveAttribute("readonly");
    expect(input).toBeInstanceOf(HTMLTextAreaElement);
    if (!(input instanceof HTMLTextAreaElement))
      throw new Error("Synthetic code textarea required");
    expect(
      parseInstanceMemberResetCode(
        input.value,
        resetConnection.projectReference,
      ),
    ).toEqual({
      projectReference: resetConnection.projectReference,
      resetId: id(50),
      token: f.raw,
    });
    expect(JSON.stringify([...f.values.values()])).not.toContain(f.raw);
  },
);
it.each(["not-found", "ambiguous", "self", "administrator", "inactive"])(
  "offers no reset issuance for %s lookup",
  async (kind) => {
    const f = await setup();
    f.server.result =
      kind === "not-found" || kind === "ambiguous"
        ? {
            actorId: f.context.userId,
            instanceId: f.context.instanceId,
            email: f.target.email,
            status: kind,
          }
        : {
            actorId: f.context.userId,
            instanceId: f.context.instanceId,
            email: f.target.email,
            status: "found",
            target: {
              ...f.target,
              role: kind === "administrator" ? kind : "member",
              userId: kind === "self" ? f.context.userId : f.target.userId,
              active: kind !== "inactive",
            },
          };
    await f.find();
    expect(screen.queryByText(f.labels.memberResetAdminCreate)).toBeNull();
    expect(f.generate).not.toHaveBeenCalled();
    expect(f.issue).not.toHaveBeenCalled();
  },
);
it("withdraws raw material on route close and restores only historical receipts", async () => {
  const f = await setup();
  await f.createCode();
  f.rerender(f.view(false));
  f.rerender(f.view());
  await waitFor(() =>
    expect(
      screen.getByText(f.labels.memberResetAdminNoMaterial),
    ).toBeInTheDocument(),
  );
  expect(screen.queryByText(f.labels.memberResetAdminViewCode)).toBeNull();
  fireEvent.click(screen.getByText(f.labels.memberResetAdminCheckGrant));
  await waitFor(() => expect(f.read).toHaveBeenCalledOnce());
  expect(f.issue).toHaveBeenCalledOnce();
  expect(f.generate).toHaveBeenCalledOnce();
});
it("recovers a lost issuance reply through its exact original without another grant", async () => {
  const f = await setup();
  f.server.lost = true;
  await f.find();
  fireEvent.click(screen.getByText(f.labels.memberResetAdminCreate));
  fireEvent.click(screen.getByText("Confirm test dialog"));
  await waitFor(() =>
    expect(screen.getByText("Save refused")).toBeInTheDocument(),
  );
  fireEvent.click(screen.getByText("Close test dialog"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.queryByText(f.labels.memberResetAdminViewCode)).toBeNull();
  fireEvent.click(screen.getByText(f.labels.memberResetAdminCheckGrant));
  await waitFor(() =>
    expect(
      screen.getByText(f.labels.memberResetAdminViewCode),
    ).toBeInTheDocument(),
  );
  expect(f.read).toHaveBeenCalledOnce();
  expect(f.issue).toHaveBeenCalledOnce();
  expect(f.generate).toHaveBeenCalledOnce();
});
it("removes an open raw code when administrator ownership is retired", async () => {
  const f = await setup();
  await f.createCode();
  fireEvent.click(screen.getByText(f.labels.memberResetAdminViewCode));
  act(() => f.lifetime.abort());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByLabelText(f.labels.memberResetCode)).toBeNull();
});
it("clears the displayed code at its expiry", async () => {
  const f = await setup();
  await f.createCode();
  vi.useFakeTimers();
  fireEvent.click(screen.getByText(f.labels.memberResetAdminViewCode));
  expect(screen.getByLabelText(f.labels.memberResetCode)).toBeInTheDocument();
  act(() => vi.advanceTimersByTime(1800000));
  expect(screen.queryByLabelText(f.labels.memberResetCode)).toBeNull();
});
it("blocks grant dispatch if the exact original cannot be saved", async () => {
  const f = await setup();
  await f.find();
  vi.mocked(f.storage.setItem).mockImplementation(() => {
    throw new Error("Synthetic storage failure");
  });
  fireEvent.click(screen.getByText(f.labels.memberResetAdminCreate));
  fireEvent.click(screen.getByText("Confirm test dialog"));
  await waitFor(() =>
    expect(screen.getByText("Save refused")).toBeInTheDocument(),
  );
  expect(f.issue).not.toHaveBeenCalled();
});

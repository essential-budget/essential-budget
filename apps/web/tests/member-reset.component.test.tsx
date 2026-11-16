import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import {
  commonEn,
  commonEs,
  createBrowserInstanceMemberResetJournal,
  createInstanceMemberResetSession,
  instanceInvitationTokenDigest,
  instanceMemberResetCode,
  platformError,
  type InstanceMemberResetTransport,
} from "@essential-budget/platform";
import { MemberResetPanel } from "../src/MemberResetPanel.js";
import { LocaleProvider } from "../src/LocaleProvider.js";
import { createLocaleSession } from "../src/localization.js";
import type { StandardModalLayout } from "../src/StandardModalLayout.js";
import { joinMemoryStorage, joinConnection } from "./group-join-fixture.js";

vi.mock("../src/StandardModalLayout.js", () => ({
  StandardModalLayout: function Modal({
    title,
    children,
    onClose,
    onBeforeClose,
  }: ComponentProps<typeof StandardModalLayout>) {
    return (
      <div role="dialog" aria-label={title}>
        {children}
        <button
          onClick={() => {
            void Promise.resolve(
              onBeforeClose?.(new AbortController().signal),
            ).then(onClose);
          }}
        >
          Close test dialog
        </button>
      </div>
    );
  },
}));
const id = (n: number): ReturnType<Crypto["randomUUID"]> =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const original = {
  resetId: id(2),
  requestId: id(3),
  tokenDigest: instanceInvitationTokenDigest("ab".repeat(32)),
};
const code = instanceMemberResetCode({
  projectReference: joinConnection.projectReference,
  resetId: id(2),
  token: "ab".repeat(32),
});
const committed = {
  command: "instance-member-reset.result",
  requestId: id(3),
  resetId: id(2),
  instanceId: id(4),
  state: "committed",
  attemptedAt: "2026-11-16T12:00:00.000Z",
  committedAt: "2026-11-16T12:00:01.000Z",
} satisfies Awaited<ReturnType<InstanceMemberResetTransport["redeem"]>>;
const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  vi.restoreAllMocks();
});
async function setup(
  language: "en" | "es" = "en",
  prepare?: (value: {
    journal: ReturnType<typeof createBrowserInstanceMemberResetJournal>;
    redeem: ReturnType<typeof vi.fn<InstanceMemberResetTransport["redeem"]>>;
    read: ReturnType<typeof vi.fn<InstanceMemberResetTransport["recover"]>>;
    storage: Storage;
  }) => void,
) {
  vi.spyOn(crypto, "randomUUID").mockReturnValue(id(3));
  const memory = joinMemoryStorage(),
    lifetime = new AbortController();
  const journal = createBrowserInstanceMemberResetJournal(memory.storage, {
    projectReference: joinConnection.projectReference,
    connectionId: joinConnection.id,
    userId: null,
  });
  const redeem = vi.fn<InstanceMemberResetTransport["redeem"]>(
    async (_request, options) => {
      options.dispatched();
      return committed;
    },
  );
  const read = vi.fn<InstanceMemberResetTransport["recover"]>(
    async () => committed,
  );
  prepare?.({ journal, redeem, read, storage: memory.storage });
  const owner = createInstanceMemberResetSession({
    scope: {
      projectReference: joinConnection.projectReference,
      connectionId: joinConnection.id,
      userId: null,
    },
    lifetime: lifetime.signal,
    journal,
    transport: { redeem, recover: read },
  });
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
  const signIn = vi.fn(async () => {});
  const rendered = render(
    <LocaleProvider session={locale}>
      <MemberResetPanel
        owner={owner}
        connection={joinConnection}
        onSignIn={signIn}
      />
    </LocaleProvider>,
  );
  stops.push(owner.dispose, locale.dispose);
  await waitFor(() => expect(owner.getSnapshot().status).toBe("ready"));
  const labels = language === "en" ? commonEn : commonEs;
  function start() {
    fireEvent.click(screen.getByText(labels.memberResetUseCode));
  }
  function fill(value = code, password = "  chosen password  ") {
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText(labels.memberResetCode), {
      target: { value },
    });
    const input = dialog.queryByLabelText(labels.memberResetNewPassword);
    if (input) fireEvent.change(input, { target: { value: password } });
  }
  function submit() {
    const form = screen.getByRole("dialog").querySelector("form");
    if (!form) throw new Error("Synthetic reset form required");
    fireEvent.submit(form);
  }
  return {
    ...memory,
    ...rendered,
    owner,
    journal,
    redeem,
    read,
    labels,
    signIn,
    start,
    fill,
    submit,
    lifetime,
  };
}
it.each(["en", "es"] as const)(
  "submits one transient reset and offers fresh sign-in in %s",
  async (language) => {
    const f = await setup(language);
    f.start();
    f.fill();
    expect(
      screen.getByLabelText(f.labels.memberResetNewPassword),
    ).toHaveAttribute("autocomplete", "new-password");
    f.submit();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(f.redeem).toHaveBeenCalledOnce();
    expect(f.redeem.mock.calls[0]![0]).toEqual({
      command: "instance-member-reset.redeem",
      resetId: id(2),
      requestId: id(3),
      token: "ab".repeat(32),
      password: "  chosen password  ",
    });
    expect(screen.getByText(f.labels.memberResetCommitted)).toBeInTheDocument();
    expect(JSON.stringify([...f.values.values()])).not.toContain(
      "chosen password",
    );
    expect(JSON.stringify([...f.values.values()])).not.toContain(
      "ab".repeat(32),
    );
    fireEvent.click(screen.getByText(f.labels.memberResetSignInAgain));
    await waitFor(() => expect(f.signIn).toHaveBeenCalledOnce());
  },
);
it("validates the selected project before any transport call and focuses its error", async () => {
  const f = await setup();
  f.start();
  f.fill(code.replace(joinConnection.projectReference, "b".repeat(20)));
  f.submit();
  expect(f.redeem).not.toHaveBeenCalled();
  expect(f.read).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.getByRole("alert")).toHaveFocus());
});
it("keeps both required fields invalid until each is edited", async () => {
  const f = await setup();
  f.start();
  const codeField = screen.getByLabelText(f.labels.memberResetCode),
    passwordField = screen.getByLabelText(f.labels.memberResetNewPassword);
  fireEvent.invalid(codeField);
  fireEvent.invalid(passwordField);
  expect(codeField).toHaveAttribute("aria-invalid", "true");
  expect(passwordField).toHaveAttribute("aria-invalid", "true");
  await waitFor(() => expect(screen.getByRole("alert")).toHaveFocus());
  fireEvent.change(codeField, { target: { value: code } });
  expect(codeField).toHaveAttribute("aria-invalid", "false");
  expect(passwordField).toHaveAttribute("aria-invalid", "true");
  expect(passwordField).toHaveAttribute(
    "aria-describedby",
    expect.stringContaining(screen.getByRole("alert").id),
  );
  fireEvent.change(passwordField, { target: { value: "chosen password" } });
  expect(passwordField).toHaveAttribute("aria-invalid", "false");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(f.redeem).not.toHaveBeenCalled();
});
it("never redeems a saved original and recovers it with no password field", async () => {
  const f = await setup("en", ({ journal }) => journal.put(original));
  expect(screen.getByText(f.labels.memberResetUnknown)).toBeInTheDocument();
  fireEvent.click(screen.getByText(f.labels.memberResetCheckOriginal));
  expect(screen.queryByLabelText(f.labels.memberResetNewPassword)).toBeNull();
  f.fill();
  f.submit();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(f.read.mock.calls[0]![0]).toEqual({
    command: "instance-member-reset.recover",
    resetId: id(2),
    requestId: id(3),
    token: "ab".repeat(32),
  });
  expect(f.redeem).not.toHaveBeenCalled();
});
it("withdraws inputs after a lost reply and prevents a second submission", async () => {
  const f = await setup("en", ({ redeem }) =>
    redeem.mockImplementation(async (_value, options) => {
      options.dispatched();
      throw platformError("transport_outcome_unknown");
    }),
  );
  f.start();
  f.fill();
  f.submit();
  await waitFor(() =>
    expect(screen.getByLabelText(f.labels.memberResetNewPassword)).toHaveValue(
      "",
    ),
  );
  await waitFor(() =>
    expect(
      within(screen.getByRole("dialog")).getByText(
        f.labels.memberResetSetPassword,
      ),
    ).toHaveAttribute("disabled"),
  );
  f.submit();
  expect(f.redeem).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText("Close test dialog"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByText(f.labels.memberResetUnknown)).toBeInTheDocument();
});
it("rejects a new form for a grant with saved history without claiming the entered password succeeded", async () => {
  const f = await setup("en", ({ journal }) => {
    journal.put(original);
    journal.observe(original, committed);
  });
  f.start();
  f.fill(code, "different password");
  f.submit();
  expect(
    within(screen.getByRole("dialog")).getByText(
      f.labels.memberResetUseOriginal,
    ),
  ).toBeInTheDocument();
  expect(f.redeem).not.toHaveBeenCalled();
  expect(f.read).not.toHaveBeenCalled();
  expect(screen.getByLabelText(f.labels.memberResetNewPassword)).toHaveValue(
    "",
  );
});
it("repairs an unsaved result locally without another network call", async () => {
  const f = await setup("en", ({ journal }) =>
    vi.spyOn(journal, "observe").mockImplementationOnce(() => {
      throw new Error("Synthetic storage failure");
    }),
  );
  f.start();
  f.fill();
  f.submit();
  await waitFor(() =>
    expect(screen.getByText(f.labels.memberResetUnsaved)).toBeInTheDocument(),
  );
  fireEvent.click(screen.getByText(f.labels.memberResetRepairStorage));
  await waitFor(() =>
    expect(screen.queryByText(f.labels.memberResetUnsaved)).toBeNull(),
  );
  expect(f.redeem).toHaveBeenCalledOnce();
  expect(f.read).not.toHaveBeenCalled();
  expect(f.journal.read()[0]?.outcome).toEqual(committed);
});
it("clears an open password form when its ownership retires", async () => {
  const f = await setup();
  f.start();
  f.fill();
  act(() => f.lifetime.abort());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByDisplayValue("  chosen password  ")).toBeNull();
  expect(f.redeem).not.toHaveBeenCalled();
});
it("closes an in-flight form and leaves an uncertain original without late success", async () => {
  let release!: (value: typeof committed) => void;
  const gate = new Promise<typeof committed>((resolve) => {
    release = resolve;
  });
  const f = await setup("en", ({ redeem }) =>
    redeem.mockImplementation((_value, options) => {
      options.dispatched();
      return gate;
    }),
  );
  f.start();
  f.fill();
  f.submit();
  await waitFor(() => expect(f.redeem).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByText("Close test dialog"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await act(async () => {
    release(committed);
    await gate;
  });
  expect(f.journal.read()[0]?.outcome).toBeNull();
  expect(screen.queryByText(f.labels.memberResetCommitted)).toBeNull();
  expect(screen.getByText(f.labels.memberResetUnknown)).toBeInTheDocument();
});

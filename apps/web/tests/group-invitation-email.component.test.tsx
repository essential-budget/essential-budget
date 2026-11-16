import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useEffect, useRef, useState, type ComponentProps } from "react";
import {
  commonEn,
  commonEs,
  instanceInvitationEmailReceiptSchema,
} from "@essential-budget/platform";
import { GroupInvitationsPanel } from "../src/GroupInvitationsPanel.js";
import { LocaleProvider } from "../src/LocaleProvider.js";
import { createLocaleSession } from "../src/localization.js";
import type { StandardModalLayout } from "../src/StandardModalLayout.js";
import {
  groupInvitationsFixture,
  invitationConnection,
} from "./group-invitations-fixture.js";
vi.mock("../src/StandardModalLayout.js", () => ({
  StandardModalLayout: function Modal({
    isOpen,
    title,
    children,
    onSave,
    onClose,
    saveDisabled,
    busy,
    saveLabel,
    timeoutMs,
  }: ComponentProps<typeof StandardModalLayout>) {
    const [failed, setFailed] = useState(false),
      live = useRef(false);
    useEffect(() => {
      live.current = true;
      return () => {
        live.current = false;
      };
    }, []);
    return isOpen ? (
      <div role="dialog" aria-label={title} data-timeout={timeoutMs}>
        {children}
        {onSave && (
          <button
            disabled={saveDisabled || busy}
            onClick={() => {
              void onSave(new AbortController().signal).then(
                () => {
                  if (live.current) onClose();
                },
                () => {
                  if (live.current) setFailed(true);
                },
              );
            }}
          >
            {saveLabel}
          </button>
        )}
        <button disabled={busy} onClick={onClose}>
          Close test dialog
        </button>
        {failed && <p role="alert">Save refused</p>}
      </div>
    ) : null;
  },
}));
const stops: (() => void)[] = [];
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  vi.useRealTimers();
});
async function setup(language: "en" | "es" = "en") {
  const f = groupInvitationsFixture({ email: true }),
    labels = language === "en" ? commonEn : commonEs;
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
  const view = (owner = f.owner, shown = true) => (
    <LocaleProvider session={locale}>
      {shown && (
        <GroupInvitationsPanel
          owner={owner}
          connection={invitationConnection}
          appOrigin="https://budget.example.test"
        />
      )}
    </LocaleProvider>
  );
  const rendered = render(view());
  stops.push(f.dispose, locale.dispose);
  await waitFor(() => expect(f.owner.getSnapshot().status).toBe("ready"));
  fireEvent.click(screen.getByText(labels.groupInvitationCreate));
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: labels.groupInvitationCreate,
    }),
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const open = () => {
    fireEvent.click(screen.getByText(labels.groupInvitationSendEmail));
    return screen.getByRole("dialog", {
      name: labels.groupInvitationSendEmail,
    });
  };
  const enter = (
    recipient = "member@example.test",
    emailLanguage?: "en" | "es",
  ) => {
    const dialog = screen.getByRole("dialog"),
      input = dialog.querySelector("ion-input");
    if (!input) throw new Error("Synthetic email input missing");
    fireEvent(
      input,
      new CustomEvent("ionInput", {
        bubbles: true,
        detail: { value: recipient },
      }),
    );
    if (emailLanguage) {
      const select = dialog.querySelector("ion-select");
      if (!select) throw new Error("Synthetic language input missing");
      fireEvent(
        select,
        new CustomEvent("ionChange", {
          bubbles: true,
          detail: { value: emailLanguage },
        }),
      );
    }
  };
  const confirm = () =>
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: labels.groupInvitationSendEmail,
      }),
    );
  const close = () =>
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Close test dialog",
      }),
    );
  const check = () =>
    fireEvent.click(
      within(
        screen.getByRole("region", {
          name: labels.groupInvitationEmailHistory,
        }),
      ).getByText(labels.groupInvitationRetryOriginal),
    );
  return {
    ...f,
    ...rendered,
    view,
    labels,
    open,
    enter,
    confirm,
    close,
    check,
  };
}
it.each(["en", "es"] as const)(
  "requires explicit valid email consent and preserves recipient language in %s",
  async (language) => {
    const f = await setup(language),
      dialog = f.open();
    expect(dialog).toHaveAttribute("data-timeout", "45000");
    expect(
      within(dialog).getByText(f.labels.groupInvitationEmailConsent),
    ).toBeInTheDocument();
    expect(f.emailRequests).toHaveLength(0);
    const save = within(dialog).getByRole("button", {
      name: f.labels.groupInvitationSendEmail,
    });
    expect(save).toBeDisabled();
    f.enter("bad");
    expect(save).toBeDisabled();
    expect(
      within(dialog).getByText(f.labels.groupInvitationEmailInvalidRecipient),
    ).toBeInTheDocument();
    f.enter(" MEMBER@EXAMPLE.TEST ", "es");
    expect(save).toBeEnabled();
    f.confirm();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(f.emailRequests).toHaveLength(1);
    expect(f.emailRequests[0]).toMatchObject({
      recipient: "member@example.test",
      language: "es",
      token: f.raw,
    });
    expect(
      screen.getByText(f.labels.groupInvitationEmailAccepted),
    ).toBeInTheDocument();
    expect(f.emailReads).toHaveLength(0);
    for (const value of f.values.values()) expect(value).not.toContain(f.raw);
    expect(
      screen.getByRole("region", {
        name: f.labels.groupInvitationEmailHistory,
      }),
    ).not.toHaveTextContent(f.raw);
  },
);
it("closing a prepared form sends nothing and a new explicit form gets a fresh request", async () => {
  const f = await setup();
  f.open();
  f.enter();
  f.close();
  expect(f.emailRequests).toHaveLength(0);
  f.open();
  f.enter();
  f.confirm();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const first = f.emailRequests[0]!.requestId;
  f.open();
  f.enter();
  f.confirm();
  await waitFor(() => expect(f.emailRequests).toHaveLength(2));
  expect(f.emailRequests[1]!.requestId).not.toBe(first);
  expect(f.generate).toHaveBeenCalledOnce();
});
it.each(["attempting", "rejected", "unknown"] as const)(
  "shows %s as its own outcome and reads without sending again",
  async (outcome) => {
    const f = await setup();
    f.emailServer.outcome = outcome;
    f.open();
    f.enter();
    f.confirm();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const labels = {
      attempting: f.labels.groupInvitationEmailAttempting,
      rejected: f.labels.groupInvitationEmailRejected,
      unknown: f.labels.groupInvitationEmailUnknown,
    };
    expect(screen.getByText(labels[outcome])).toBeInTheDocument();
    f.check();
    await waitFor(() => expect(f.emailReads).toHaveLength(1));
    expect(f.emailRequests).toHaveLength(1);
  },
);
it("lost delivery survives route close and reads the original after reopening without raw material", async () => {
  const f = await setup();
  f.emailServer.lost = true;
  f.open();
  f.enter();
  f.confirm();
  await screen.findByText("Save refused");
  f.close();
  expect(
    screen.getByText(f.labels.groupInvitationEmailUnknown),
  ).toBeInTheDocument();
  f.rerender(f.view(f.owner, false));
  f.rerender(f.view());
  await waitFor(() => expect(f.owner.getSnapshot().status).toBe("ready"));
  expect(screen.queryByText(f.labels.groupInvitationSendEmail)).toBeNull();
  f.check();
  await screen.findByText(f.labels.groupInvitationEmailAccepted);
  expect(f.emailRequests).toHaveLength(1);
  expect(f.emailReads).toHaveLength(1);
  expect(f.generate).toHaveBeenCalledOnce();
});
it("an absent original stays distinct from rejection and never causes a resend", async () => {
  const f = await setup();
  f.emailServer.lost = true;
  f.emailServer.absent = true;
  f.open();
  f.enter();
  f.confirm();
  await screen.findByText("Save refused");
  f.close();
  f.check();
  await screen.findByText(f.labels.groupInvitationEmailAbsent);
  expect(screen.queryByText(f.labels.groupInvitationEmailRejected)).toBeNull();
  expect(f.emailRequests).toHaveLength(1);
  expect(f.emailReads).toHaveLength(1);
});
it("reload recovers a later known original without generating replacement material", async () => {
  const f = await setup();
  f.emailServer.outcome = "unknown";
  f.open();
  f.enter();
  f.confirm();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const requestId = f.emailRequests[0]!.requestId,
    original = f.emailReceipts.get(requestId)!;
  f.emailReceipts.set(
    requestId,
    instanceInvitationEmailReceiptSchema.parse({
      ...original,
      state: "accepted",
    }),
  );
  await act(async () => f.owner.dispose());
  const replacement = f.create();
  f.rerender(f.view(replacement));
  await waitFor(() => expect(replacement.getSnapshot().status).toBe("ready"));
  f.check();
  await screen.findByText(f.labels.groupInvitationEmailAccepted);
  expect(f.emailRequests).toHaveLength(1);
  expect(f.generate).toHaveBeenCalledOnce();
});
it("keeps provider success when receipt saving fails and retries only local persistence", async () => {
  const f = await setup(),
    set = vi.mocked(f.storage.setItem).getMockImplementation()!;
  let failing = true;
  vi.mocked(f.storage.setItem).mockImplementation((key, value) => {
    if (failing && key.includes(":accepted:"))
      throw new Error("Synthetic storage full");
    set(key, value);
  });
  f.open();
  f.enter();
  f.confirm();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(
    screen.getByText(f.labels.groupInvitationEmailAccepted),
  ).toBeInTheDocument();
  expect(
    screen.getByText(f.labels.groupInvitationEmailSaveError),
  ).toBeInTheDocument();
  failing = false;
  f.check();
  await waitFor(() =>
    expect(
      screen.queryByText(f.labels.groupInvitationEmailSaveError),
    ).toBeNull(),
  );
  expect(f.emailRequests).toHaveLength(1);
  expect(f.emailReads).toHaveLength(0);
});
it("a changed invitation closes the staged email before any delivery", async () => {
  const f = await setup();
  f.open();
  f.enter();
  await act(async () => {
    f.rows[0]!.revokedAt = new Date().toISOString();
    f.rows[0]!.version++;
    f.bump();
    await f.owner.refresh();
  });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(f.emailRequests).toHaveLength(0);
});
it("authority loss removes the private form and history", async () => {
  const f = await setup();
  f.open();
  f.enter();
  f.confirm();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  f.open();
  f.enter("another@example.test");
  await act(async () => {
    f.server.denied = true;
    await f.owner.refresh().catch(() => {});
  });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(
    screen.queryByRole("region", {
      name: f.labels.groupInvitationEmailHistory,
    }),
  ).toBeNull();
  expect(f.owner.email?.getSnapshot().status).toBe("closed");
});
it("closing the route ignores a late provider reply and keeps only digest recovery", async () => {
  const f = await setup(),
    base = f.emailFetch.getMockImplementation()!;
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  f.emailFetch.mockImplementationOnce(async (url, init) => {
    const response = await base(url, init);
    await hold;
    return response;
  });
  f.open();
  f.enter();
  f.confirm();
  await waitFor(() => expect(f.emailRequests).toHaveLength(1));
  f.rerender(f.view(f.owner, false));
  await act(async () => {
    release();
    await hold;
  });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(f.owner.email?.getSnapshot()).toMatchObject({
    entries: [],
    busy: false,
  });
  for (const value of f.values.values()) expect(value).not.toContain(f.raw);
});

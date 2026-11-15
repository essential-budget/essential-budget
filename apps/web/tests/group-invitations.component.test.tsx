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
  parseHostedInvitationLink,
  commonEn,
  commonEs,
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
      <div role="dialog" aria-label={title}>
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
            Confirm test dialog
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
async function setup(
  language: "en" | "es" = "en",
  prepare?: (f: ReturnType<typeof groupInvitationsFixture>) => void,
  clipboardAvailable = true,
) {
  const f = groupInvitationsFixture();
  prepare?.(f);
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
  const clipboard = {
    writeText: vi.fn<(value: string) => Promise<void>>(async () => {}),
  };
  const view = (owner = f.owner, shown = true) => (
    <LocaleProvider session={locale}>
      {shown && (
        <GroupInvitationsPanel
          owner={owner}
          connection={invitationConnection}
          appOrigin="https://budget.example.test"
          clipboard={clipboardAvailable ? clipboard : undefined}
        />
      )}
    </LocaleProvider>
  );
  const rendered = render(view());
  stops.push(f.dispose, locale.dispose);
  await waitFor(() =>
    expect(["ready", "error"]).toContain(f.owner.getSnapshot().status),
  );
  const labels = language === "en" ? commonEn : commonEs;
  async function issue() {
    fireEvent.click(screen.getByText(labels.groupInvitationCreate));
    confirm();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(
        screen.getByText(labels.groupInvitationViewLink),
      ).toBeInTheDocument(),
    );
  }
  return { ...f, ...rendered, view, labels, clipboard, issue };
}
function confirm() {
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Confirm test dialog",
    }),
  );
}
function close() {
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Close test dialog",
    }),
  );
}
it.each(["en", "es"] as const)(
  "confirms before generating and exposes a strictly valid transient link in %s",
  async (language) => {
    const f = await setup(language);
    fireEvent.click(screen.getByText(f.labels.groupInvitationCreate));
    expect(f.generate).not.toHaveBeenCalled();
    expect(f.writes).toHaveLength(0);
    confirm();
    await waitFor(() => expect(f.writes).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByText(f.labels.groupInvitationViewLink));
    const link = screen.getByRole("textbox", {
      name: f.labels.groupInvitationLinkLabel,
    });
    expect(
      parseHostedInvitationLink((link as HTMLTextAreaElement).value),
    ).toMatchObject({
      connection: invitationConnection,
      token: f.raw,
      invitationId: f.rows[0]!.id,
    });
    expect(f.clipboard.writeText).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText(f.labels.groupInvitationCopy));
    await waitFor(() =>
      expect(
        screen.getByText(f.labels.groupInvitationCopied),
      ).toBeInTheDocument(),
    );
    expect(f.clipboard.writeText).toHaveBeenCalledTimes(1);
    expect(JSON.stringify([...f.values.values()])).not.toContain(f.raw);
    close();
    expect(screen.queryByRole("textbox")).toBeNull();
  },
);
it("cancels confirmation without creating a token or server invitation", async () => {
  const f = await setup();
  fireEvent.click(screen.getByText(f.labels.groupInvitationCreate));
  close();
  expect(f.generate).not.toHaveBeenCalled();
  expect(f.writes).toHaveLength(0);
});
it("supports manual copying without a clipboard capability", async () => {
  const f = await setup("en", undefined, false);
  await f.issue();
  fireEvent.click(screen.getByText(f.labels.groupInvitationViewLink));
  expect(screen.getByRole("textbox")).toHaveAttribute("readonly");
  expect(screen.queryByText(f.labels.groupInvitationCopy)).toBeNull();
});
it("retires link material on route departure and never regenerates it on return", async () => {
  const f = await setup();
  await f.issue();
  fireEvent.click(screen.getByText(f.labels.groupInvitationViewLink));
  f.rerender(f.view(f.owner, false));
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(f.owner.getSnapshot().outcomes[0]?.hasToken).toBe(false);
  f.rerender(f.view());
  await waitFor(() =>
    expect(
      screen.getByText(f.labels.groupInvitationLinkUnavailable),
    ).toBeInTheDocument(),
  );
  expect(screen.queryByText(f.labels.groupInvitationViewLink)).toBeNull();
  expect(f.generate).toHaveBeenCalledTimes(1);
});
it("binds revocation to the reviewed current version", async () => {
  const f = await setup();
  await f.issue();
  fireEvent.click(screen.getByText(f.labels.groupInvitationRevoke));
  const row = f.rows[0]!;
  row.version += 1;
  row.acceptedAt = new Date().toISOString();
  f.bump();
  await act(() => f.owner.refresh());
  expect(screen.getByText(f.labels.groupInvitationChanged)).toBeInTheDocument();
  expect(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Confirm test dialog",
    }),
  ).toBeDisabled();
  confirm();
  expect(f.writes).toHaveLength(1);
});
it("shows committed revocation and retires copy access", async () => {
  const f = await setup();
  await f.issue();
  fireEvent.click(screen.getByText(f.labels.groupInvitationRevoke));
  confirm();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByText(f.labels.groupInvitationRevoked)).toBeInTheDocument();
  expect(screen.queryByText(f.labels.groupInvitationViewLink)).toBeNull();
  expect(f.writes[1]).toMatchObject({
    command: "instance-invitation.revoke",
    invitationId: f.rows[0]!.id,
    expectedVersion: 1,
  });
});
it("recovers a lost committed result with the original digest and request", async () => {
  const f = await setup("en", (f) => {
    f.server.lost = true;
  });
  fireEvent.click(screen.getByText(f.labels.groupInvitationCreate));
  confirm();
  await waitFor(() =>
    expect(screen.getByText("Save refused")).toBeInTheDocument(),
  );
  close();
  expect(f.owner.getSnapshot().pending).toHaveLength(1);
  fireEvent.click(screen.getByText(f.labels.groupInvitationRetryOriginal));
  await waitFor(() => expect(f.owner.getSnapshot().pending).toHaveLength(0));
  expect(f.writes).toHaveLength(2);
  expect(f.writes[1]).toEqual(f.writes[0]);
  expect(f.generate).toHaveBeenCalledTimes(1);
  expect(f.rows).toHaveLength(1);
  expect(
    screen.getByText(f.labels.groupInvitationViewLink),
  ).toBeInTheDocument();
});
it("recovers after reload without recovering a raw token or blocking distinct invitations", async () => {
  const f = await setup("en", (f) => {
    f.server.lost = true;
  });
  fireEvent.click(screen.getByText(f.labels.groupInvitationCreate));
  confirm();
  await waitFor(() =>
    expect(screen.getByText("Save refused")).toBeInTheDocument(),
  );
  close();
  f.rerender(f.view(f.owner, false));
  const replacement = f.create();
  f.rerender(f.view(replacement));
  await waitFor(() => expect(replacement.getSnapshot().status).toBe("ready"));
  await waitFor(() =>
    expect(
      screen.getByText(f.labels.groupInvitationCreate),
    ).not.toHaveAttribute("disabled"),
  );
  fireEvent.click(screen.getByText(f.labels.groupInvitationRetryOriginal));
  await waitFor(() =>
    expect(replacement.getSnapshot().pending).toHaveLength(0),
  );
  expect(
    screen.getByText(f.labels.groupInvitationLinkUnavailable),
  ).toBeInTheDocument();
  expect(screen.queryByText(f.labels.groupInvitationViewLink)).toBeNull();
  expect(f.generate).toHaveBeenCalledTimes(1);
});
it("removes a displayed link when access is lost during clipboard completion", async () => {
  const f = await setup();
  await f.issue();
  fireEvent.click(screen.getByText(f.labels.groupInvitationViewLink));
  let finish = () => {};
  f.clipboard.writeText.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  fireEvent.click(screen.getByText(f.labels.groupInvitationCopy));
  f.server.denied = true;
  await act(async () => {
    await f.owner.refresh().catch(() => {});
  });
  expect(screen.queryByRole("textbox")).toBeNull();
  await act(async () => {
    finish();
  });
  expect(screen.queryByText(f.labels.groupInvitationCopied)).toBeNull();
  expect(f.invalidated).toHaveBeenCalledTimes(1);
});
it("keeps failed reads distinct and permits an explicit refresh", async () => {
  const f = await setup("en", (f) => {
    f.server.readFailure = true;
  });
  expect(screen.getByRole("alert")).toBeInTheDocument();
  expect(screen.queryByText(f.labels.groupInvitationsEmpty)).toBeNull();
  f.server.readFailure = false;
  fireEvent.click(screen.getByText(f.labels.groupInvitationsRefresh));
  await waitFor(() =>
    expect(
      screen.getByText(f.labels.groupInvitationsEmpty),
    ).toBeInTheDocument(),
  );
});
it("allows a separately confirmed invitation while an older result remains uncertain", async () => {
  const f = await setup("en", (f) => {
    f.server.lost = true;
  });
  fireEvent.click(screen.getByText(f.labels.groupInvitationCreate));
  confirm();
  await waitFor(() =>
    expect(screen.getByText("Save refused")).toBeInTheDocument(),
  );
  close();
  f.rerender(f.view(f.owner, false));
  const replacement = f.create();
  f.rerender(f.view(replacement));
  await waitFor(() => expect(replacement.getSnapshot().status).toBe("ready"));
  f.server.lost = false;
  await f.issue();
  expect(replacement.getSnapshot().pending).toHaveLength(1);
  expect(f.rows).toHaveLength(2);
  expect(f.generate).toHaveBeenCalledTimes(2);
  expect(f.writes[0]?.requestId).not.toBe(f.writes[1]?.requestId);
  fireEvent.click(screen.getByText(f.labels.groupInvitationRetryOriginal));
  await waitFor(() =>
    expect(replacement.getSnapshot().pending).toHaveLength(0),
  );
  expect(f.writes[2]).toEqual(f.writes[0]);
  expect(f.rows).toHaveLength(2);
});
it("clears a displayed link at its expiry boundary", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const f = await setup();
  await f.issue();
  fireEvent.click(screen.getByText(f.labels.groupInvitationViewLink));
  expect(screen.getByRole("textbox")).toBeInTheDocument();
  vi.setSystemTime(new Date(f.rows[0]!.expiresAt));
  await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull(), {
    timeout: 2500,
  });
  expect(screen.getByText(f.labels.groupInvitationExpired)).toBeInTheDocument();
  expect(f.clipboard.writeText).not.toHaveBeenCalled();
});
it("blocks new changes until inaccessible saved actions can be checked", async () => {
  let restore = () => {};
  const f = await setup("en", (f) => {
    const read = vi.spyOn(f.storage, "getItem").mockImplementation(() => {
      throw new Error("Synthetic storage unavailable");
    });
    // Recovery scans keys; seed an original command before making its value unreadable.
    f.storage.setItem(
      "essential-budget:instance-invitation:synthetic",
      "invalid",
    );
    restore = () => read.mockRestore();
    vi.spyOn(f.storage, "key").mockImplementation(() => {
      throw new Error("Synthetic storage unavailable");
    });
  });
  expect(
    screen.getByText(f.labels.groupInvitationRecoveryError),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByText(f.labels.groupInvitationCreate));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(f.generate).not.toHaveBeenCalled();
  restore();
  vi.mocked(f.storage.key).mockRestore();
  f.storage.clear();
  fireEvent.click(screen.getByText(f.labels.groupInvitationCheckSaved));
  await waitFor(() =>
    expect(
      screen.queryByText(f.labels.groupInvitationRecoveryError),
    ).toBeNull(),
  );
  await f.issue();
  expect(f.writes).toHaveLength(1);
});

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
import { commonEn, commonEs } from "@essential-budget/platform";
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
    onBack,
    saveDisabled,
    busy,
    saveLabel,
    dismissOnSave = true,
    formId,
  }: ComponentProps<typeof StandardModalLayout>) {
    const live = useRef(false);
    const [pending, setPending] = useState(false),
      [failed, setFailed] = useState(false);
    useEffect(() => {
      live.current = true;
      return () => {
        live.current = false;
      };
    }, []);
    const save = () => {
      if (!onSave || pending || busy || saveDisabled) return;
      setPending(true);
      void onSave(new AbortController().signal)
        .then(
          () => {
            if (live.current && dismissOnSave) onClose();
          },
          () => {
            if (live.current) setFailed(true);
          },
        )
        .finally(() => {
          if (live.current) setPending(false);
        });
    };
    return isOpen ? (
      <div
        role="dialog"
        aria-label={title}
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <fieldset disabled={pending || busy}>{children}</fieldset>
        {onSave && (
          <button
            type={formId ? "submit" : "button"}
            form={formId}
            disabled={saveDisabled || pending || busy}
            onClick={formId ? undefined : save}
          >
            {saveLabel}
          </button>
        )}
        {onBack && (
          <button disabled={pending || busy} onClick={onBack}>
            Back test dialog
          </button>
        )}
        <button disabled={pending || busy} onClick={onClose}>
          Close test dialog
        </button>
        {failed && <p role="alert">Save refused</p>}
      </div>
    ) : null;
  },
}));
const stops: (() => void)[] = [];
afterEach(() => stops.splice(0).forEach((stop) => stop()));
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
  const dialog = () =>
    screen.getByRole("dialog", { name: labels.groupEmailSettingsTitle });
  const click = (text: string) =>
    fireEvent.click(within(dialog()).getByText(text));
  const open = async () => {
    fireEvent.click(screen.getByText(labels.groupEmailSettingsTitle));
    await waitFor(() =>
      expect(f.owner.emailConfiguration!.getSnapshot().refreshing).toBe(false),
    );
    return dialog();
  };
  const input = (name: string) => {
    const element = dialog().querySelector<HTMLIonInputElement>(
      `ion-input[name="${name}"]`,
    );
    if (!element) throw new Error("Synthetic settings field missing: " + name);
    return element;
  };
  const fill = (name: string, value: string) =>
    fireEvent(
      input(name),
      new CustomEvent("ionInput", { bubbles: true, detail: { value } }),
    );
  const provider = (value: "smtp" | "resend") =>
    fireEvent(
      dialog().querySelector('ion-radio-group[name="provider"]')!,
      new CustomEvent("ionChange", { bubbles: true, detail: { value } }),
    );
  const submit = () => fireEvent.submit(dialog().querySelector("form")!);
  const writes = () =>
    f.configurationOperations.filter(
      (value) =>
        value.command === "instance-email.configure" ||
        value.command === "instance-email.disable",
    );
  const enter = () => {
    fill("sender", "sender@example.test");
    fill("apiKey", "re_synthetic_settings");
  };
  const edit = () => click(labels.groupEmailSettingsConfigure);
  const close = () =>
    fireEvent.click(
      within(dialog()).getByRole("button", { name: "Close test dialog" }),
    );
  const saved = () =>
    waitFor(() =>
      expect(
        within(dialog()).getByText(labels.groupEmailSettingsActive),
      ).toBeInTheDocument(),
    );
  return {
    ...f,
    ...rendered,
    view,
    labels,
    dialog,
    click,
    open,
    input,
    fill,
    provider,
    submit,
    writes,
    enter,
    edit,
    close,
    saved,
  };
}
it.each(["en", "es"] as const)(
  "configures and disables with explicit review in %s without sending email",
  async (language) => {
    const f = await setup(language);
    expect(f.configurationOperations).toEqual([]);
    await f.open();
    expect(
      within(f.dialog()).getByText(f.labels.groupEmailSettingsNone),
    ).toBeInTheDocument();
    f.edit();
    f.enter();
    expect(f.input("apiKey")).toHaveAttribute("type", "password");
    expect(f.writes()).toEqual([]);
    f.submit();
    await f.saved();
    expect(f.writes()).toHaveLength(1);
    expect(f.writes()[0]).toMatchObject({
      expectedVersion: 0,
      configuration: {
        connectionId: invitationConnection.id,
        groupName: invitationConnection.name,
        appOrigin: "https://budget.example.test",
        provider: { apiKey: "re_synthetic_settings" },
      },
    });
    expect(f.emailRequests).toEqual([]);
    expect(f.dialog().querySelector('ion-input[type="password"]')).toBeNull();
    f.click(f.labels.groupEmailSettingsDisable);
    expect(
      within(f.dialog()).getByText(f.labels.groupEmailSettingsDisableConfirm),
    ).toBeInTheDocument();
    expect(f.writes()).toHaveLength(1);
    f.submit();
    await waitFor(() =>
      expect(
        within(f.dialog()).getByText(f.labels.groupEmailSettingsDisabled),
      ).toBeInTheDocument(),
    );
    expect(f.writes()).toHaveLength(2);
    expect(f.writes()[1]).toMatchObject({
      command: "instance-email.disable",
      expectedVersion: 1,
    });
    expect(f.writes()[1]!.requestId).not.toBe(f.writes()[0]!.requestId);
    for (const value of f.values.values())
      expect(value).not.toContain("re_synthetic_settings");
  },
);
it("validates on blur or submit and never truncates overlong credentials", async () => {
  const f = await setup();
  await f.open();
  f.edit();
  expect(f.dialog().querySelector('ion-input[aria-invalid="true"]')).toBeNull();
  f.fill("sender", "BAD");
  fireEvent(f.input("sender"), new CustomEvent("ionBlur", { bubbles: true }));
  const nativeSender = await f.input("sender").getInputElement();
  await waitFor(() =>
    expect(nativeSender).toHaveAttribute("aria-invalid", "true"),
  );
  f.fill("sender", "sender@example.test");
  await waitFor(() =>
    expect(nativeSender).not.toHaveAttribute("aria-invalid", "true"),
  );
  const oversized = "re_" + "a".repeat(260);
  f.fill("apiKey", oversized);
  f.submit();
  await screen.findByText("Save refused");
  expect(f.writes()).toEqual([]);
  expect(f.input("apiKey").value).toBe(oversized);
  expect(f.input("apiKey")).not.toHaveAttribute("maxlength");
  f.fill("apiKey", "re_synthetic_settings");
  f.submit();
  await f.saved();
});
it("retains exact SMTP credentials and refuses unsupported ports", async () => {
  const f = await setup();
  await f.open();
  f.edit();
  f.provider("smtp");
  f.fill("sender", "sender@example.test");
  f.fill("host", "smtp.example.test");
  f.fill("username", "  synthetic-user  ");
  f.fill("password", "  synthetic-password  ");
  f.fill("port", "587");
  f.submit();
  await screen.findByText("Save refused");
  expect(f.writes()).toEqual([]);
  f.fill("port", "465");
  f.submit();
  await f.saved();
  expect(f.writes()[0]).toMatchObject({
    configuration: {
      provider: {
        provider: "smtp",
        port: 465,
        security: "tls",
        username: "  synthetic-user  ",
        password: "  synthetic-password  ",
      },
    },
  });
  f.click(f.labels.groupEmailSettingsReplace);
  expect(f.input("username").value).toBe("");
  expect(f.input("password").value).toBe("");
  expect(f.input("host").value).toBe("smtp.example.test");
  for (const value of f.values.values())
    expect(value).not.toMatch(/synthetic-user|synthetic-password/);
});
it("clears private provider fields when switching provider or closing and reopening", async () => {
  const f = await setup();
  await f.open();
  f.edit();
  f.enter();
  f.provider("smtp");
  f.fill("username", "synthetic-user");
  f.fill("password", "synthetic-password");
  f.provider("resend");
  expect(f.input("apiKey").value).toBe("");
  f.fill("apiKey", "re_synthetic_settings");
  f.close();
  await f.open();
  f.edit();
  expect(f.input("apiKey").value).toBe("");
  expect(f.writes()).toEqual([]);
});
it("recovers a lost committed original after reload without another credential write", async () => {
  const f = await setup();
  await f.open();
  f.edit();
  f.enter();
  f.configurationServer.lost = true;
  f.submit();
  await screen.findByText(f.labels.groupEmailSettingsUnknown);
  expect(f.dialog().querySelector("form")).toBeNull();
  expect(f.writes()).toHaveLength(1);
  f.close();
  await act(async () => f.owner.dispose());
  const owner = f.create();
  f.rerender(f.view(owner));
  await waitFor(() => expect(owner.getSnapshot().status).toBe("ready"));
  fireEvent.click(screen.getByText(f.labels.groupEmailSettingsTitle));
  await screen.findByText(f.labels.groupEmailSettingsActive);
  f.click(f.labels.groupEmailSettingsCheckOriginal);
  await screen.findByText(f.labels.groupEmailSettingsRecorded);
  expect(f.writes()).toHaveLength(1);
  expect(
    f.configurationOperations.filter(
      (value) => value.command === "instance-email.read",
    ),
  ).toHaveLength(1);
  expect(f.emailRequests).toEqual([]);
});
it("keeps an absent original uncertain and requires a newly reviewed request for replacement", async () => {
  const f = await setup();
  await f.open();
  f.edit();
  f.enter();
  f.configurationServer.lost = true;
  f.configurationServer.absent = true;
  f.submit();
  await screen.findByText(f.labels.groupEmailSettingsUnknown);
  f.click(f.labels.groupEmailSettingsCheckOriginal);
  await screen.findByText(f.labels.groupEmailSettingsAbsent);
  expect(f.writes()).toHaveLength(1);
  f.click(f.labels.groupEmailSettingsRefresh);
  await f.saved();
  f.click(f.labels.groupEmailSettingsReplace);
  expect(f.input("apiKey").value).toBe("");
  f.enter();
  f.submit();
  await f.saved();
  expect(f.writes()).toHaveLength(2);
  expect(f.writes()[1]!.requestId).not.toBe(f.writes()[0]!.requestId);
  expect(f.writes()[1]!.expectedVersion).toBe(1);
});
it("preserves confirmed success when local receipt saving fails and repairs only storage", async () => {
  const f = await setup(),
    set = vi.mocked(f.storage.setItem).getMockImplementation()!;
  let failing = true;
  vi.mocked(f.storage.setItem).mockImplementation((key, value) => {
    if (
      failing &&
      key.includes("instance-email-configuration") &&
      key.endsWith(":receipt")
    )
      throw new Error("Synthetic storage full");
    set(key, value);
  });
  await f.open();
  f.edit();
  f.enter();
  f.submit();
  await f.saved();
  await screen.findByText(f.labels.groupEmailSettingsUnsaved);
  failing = false;
  f.click(f.labels.groupEmailSettingsSaveReceipt);
  await waitFor(() =>
    expect(screen.queryByText(f.labels.groupEmailSettingsUnsaved)).toBeNull(),
  );
  expect(f.writes()).toHaveLength(1);
  expect(
    f.configurationOperations.filter(
      (value) => value.command === "instance-email.read",
    ),
  ).toHaveLength(0);
});
it("refuses dispatch when durable public intent cannot be saved", async () => {
  const f = await setup();
  await f.open();
  f.edit();
  f.enter();
  vi.mocked(f.storage.setItem).mockImplementation(() => {
    throw new Error("Synthetic storage full");
  });
  f.submit();
  await screen.findByText(f.labels.groupEmailSettingsRecoveryError);
  expect(f.writes()).toEqual([]);
  expect(f.dialog().querySelector("form")).toBeNull();
});
it("clears stale current data on read failure while preserving a confirmed original", async () => {
  const f = await setup();
  await f.open();
  f.edit();
  f.enter();
  f.configurationServer.readFailure = true;
  f.submit();
  await screen.findByText(f.labels.groupEmailSettingsReadError);
  expect(
    screen.getByText(f.labels.groupEmailSettingsRecorded),
  ).toBeInTheDocument();
  expect(screen.queryByText(f.labels.groupEmailSettingsActive)).toBeNull();
  f.configurationServer.readFailure = false;
  f.click(f.labels.groupEmailSettingsRefresh);
  await f.saved();
  expect(f.writes()).toHaveLength(1);
});
it("retires a reviewed form when newer current settings arrive", async () => {
  const f = await setup();
  await f.open();
  f.edit();
  f.enter();
  f.configurationServer.status = {
    ...f.configurationServer.status,
    version: 1,
    source: "instance",
    updatedAt: new Date().toISOString(),
  };
  await act(async () => f.owner.emailConfiguration!.refresh());
  await screen.findByText(f.labels.groupEmailSettingsChanged);
  f.submit();
  expect(f.writes()).toEqual([]);
});
it("removes credentials and shared administration after configuration authority loss", async () => {
  const f = await setup();
  await f.open();
  f.edit();
  f.enter();
  f.configurationServer.denied = true;
  f.submit();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(f.owner.emailConfiguration!.getSnapshot()).toMatchObject({
    status: "closed",
    entries: [],
    configuration: null,
  });
  expect(f.invalidated).toHaveBeenCalledOnce();
  for (const value of f.values.values())
    expect(value).not.toContain("re_synthetic_settings");
});
it("closing settings keeps the copied invitation owner available", async () => {
  const f = await setup();
  await act(async () => {
    await f.owner.issue(crypto.randomUUID());
  });
  await f.open();
  f.edit();
  f.enter();
  f.close();
  expect(f.owner.getSnapshot().outcomes[0]!.hasToken).toBe(true);
  expect(
    screen.getByText(f.labels.groupInvitationViewLink),
  ).toBeInTheDocument();
  expect(f.writes()).toEqual([]);
});
it("route close retires late configuration completion without restoring private form state", async () => {
  const f = await setup();
  await f.open();
  f.edit();
  f.enter();
  const base = f.emailFetch.getMockImplementation()!;
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  f.emailFetch.mockImplementationOnce(async (url, init) => {
    const result = await base(url, init);
    await held;
    return result;
  });
  f.submit();
  await waitFor(() => expect(f.writes()).toHaveLength(1));
  f.rerender(f.view(f.owner, false));
  await act(async () => {
    release();
    await held;
  });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(f.owner.emailConfiguration!.getSnapshot()).toMatchObject({
    configuration: null,
    entries: [],
    busy: false,
  });
});

it("retains a staged settings form across an independent invitation refresh", async () => {
  const f = await setup();
  await f.open();
  f.edit();
  f.enter();
  const base = f.transport.execute.getMockImplementation()!;
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  f.transport.execute.mockImplementationOnce(async (call) => {
    await held;
    return base(call);
  });
  let refresh!: ReturnType<typeof f.owner.refresh>;
  try {
    await act(async () => {
      refresh = f.owner.refresh();
    });
    expect(f.owner.getSnapshot().status).toBe("loading");
    expect(f.dialog()).toBeInTheDocument();
    expect(f.input("apiKey").value).toBe("re_synthetic_settings");
  } finally {
    await act(async () => {
      release();
      await refresh;
    });
  }
  expect(f.input("apiKey").value).toBe("re_synthetic_settings");
  expect(f.writes()).toEqual([]);
});

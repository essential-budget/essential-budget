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
  budgetInvitationResponseCommandSchema,
  platformError,
} from "@essential-budget/platform";
import {
  personalSharingFixture,
  responseInboxFixture,
  memberId as id,
  blockFixture,
} from "./sharing-fixture.js";
import { createLocaleSession } from "../src/localization.js";
import { LocaleProvider } from "../src/LocaleProvider.js";
import { InvitationsPanel } from "../src/InvitationsPage.js";
import { InvitationBlockList } from "../src/InvitationBlockSettings.js";
import type { StandardModalLayout } from "../src/StandardModalLayout.js";

const completedModal = vi.fn();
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
    const live = useRef(true);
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
                async () => {
                  await new Promise<void>((resolve) => setTimeout(resolve, 0));
                  if (!live.current) return;
                  completedModal(
                    document.querySelector('[role="dialog"]') !== null,
                  );
                  onClose();
                },
                () => setFailed(true),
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
afterEach(() => stops.splice(0).forEach((stop) => stop()));
async function setup(
  language: "en" | "es" = "en",
  mode: "invitations" | "blocks" = "invitations",
  prepare?: (f: ReturnType<typeof personalSharingFixture>) => void,
  targeted?: Pick<
    ComponentProps<typeof InvitationsPanel>,
    "invitationId" | "afterResponse" | "renderPanel"
  >,
) {
  const f = personalSharingFixture();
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
  stops.push(f.dispose, locale.dispose);
  const view = (key: string) => (
    <LocaleProvider session={locale}>
      {mode === "invitations" ? (
        <InvitationsPanel key={key} owner={f.owner.invitations} {...targeted} />
      ) : (
        <InvitationBlockList key={key} owner={f.owner.blocks} />
      )}
    </LocaleProvider>
  );
  const rendered = render(view("first"));
  await waitFor(() => expect(f.owner[mode].getSnapshot().status).toBe("ready"));
  const writes = () =>
    f.transport.execute.mock.calls
      .map(([call]) => call)
      .filter((call) => call.operation.endsWith(".mutate"));
  return { ...f, ...rendered, locale, view, writes };
}
function confirm() {
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Confirm test dialog",
    }),
  );
}
it("scopes notification consent to the current linked offer and isolates refresh callback failures", async () => {
  const afterResponse = vi.fn(async () => {
    throw new Error("Synthetic observation failure");
  });
  const f = await setup("en", "invitations", undefined, {
    invitationId: id(30),
    afterResponse,
  });
  expect(screen.getAllByText("Synthetic response offer")).toHaveLength(1);
  expect(screen.queryByText("Accept all")).toBeNull();
  fireEvent.click(screen.getByText("Accept"));
  confirm();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(f.writes()).toHaveLength(1);
  expect(afterResponse).toHaveBeenCalledOnce();
  expect(f.owner.invitations.getSnapshot().pending).toEqual([]);
  expect(screen.queryByText("Save refused")).toBeNull();
});
it("never grants invitation actions from a historical ID absent from current offers", async () => {
  const f = await setup("en", "invitations", undefined, {
    invitationId: id(999),
  });
  expect(screen.queryByText("Accept")).toBeNull();
  expect(screen.queryByText("Decline")).toBeNull();
  expect(f.writes()).toHaveLength(0);
});

it("keeps the same current consent when notification presentation is removed or regrouped", async () => {
  let visible = true;
  const f = await setup("en", "invitations", undefined, {
    invitationId: id(30),
    renderPanel: (panel) => (visible ? <aside>{panel}</aside> : null),
  });
  fireEvent.click(screen.getByText("Accept"));
  expect(screen.getByRole("dialog")).toHaveTextContent(
    "Synthetic response offer",
  );
  visible = false;
  f.rerender(f.view("first"));
  expect(screen.queryByText("Accept")).toBeNull();
  expect(screen.getByRole("dialog")).toHaveTextContent(
    "Synthetic response offer",
  );
  visible = true;
  f.rerender(f.view("first"));
  confirm();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(f.writes()).toHaveLength(1);
  expect(f.writes()[0]?.request).toMatchObject({
    invitationId: id(30),
    expectedRole: "view",
    expectedVersion: 1,
  });
});
for (const language of ["en", "es"] as const) {
  it(`${language} confirms exactly the role displayed and prevents duplicate dispatch`, async () => {
    const f = await setup(language);
    expect(
      screen.getByText(
        language === "en"
          ? "Offered permission: View"
          : "Permiso ofrecido: Ver",
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        language === "en"
          ? "Invited by Account details unavailable"
          : "Invitación de Datos de la cuenta no disponibles",
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByText(language === "en" ? "Accept" : "Aceptar"));
    expect(f.writes()).toHaveLength(0);
    confirm();
    confirm();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(f.writes()).toHaveLength(1);
    expect(f.writes()[0]?.request).toMatchObject({
      action: "accept",
      expectedRole: "view",
      expectedVersion: 1,
      invitationId: id(30),
      blockInviter: false,
    });
    expect(f.refreshAccess).toHaveBeenCalledOnce();
  });
}
it("decline with private blocking is explicit and separate from bulk consent", async () => {
  const f = await setup();
  fireEvent.click(screen.getByText("Decline and block inviter"));
  expect(
    within(screen.getByRole("dialog")).getByText(/Blocking is private/),
  ).toBeVisible();
  confirm();
  await waitFor(() => expect(f.writes()).toHaveLength(1));
  expect(f.writes()[0]?.request).toMatchObject({
    action: "decline",
    blockInviter: true,
  });
});
it("requires closing and reviewing when the role changes after consent was staged", async () => {
  const f = await setup();
  fireEvent.click(screen.getByText("Accept"));
  f.transport.execute.mockImplementation(async (call) => {
    if (call.operation === "pending-budget-invitations.read")
      return {
        ...responseInboxFixture(),
        scopeRevision: 1,
        invitations: responseInboxFixture().invitations.map((row) => ({
          ...row,
          version: 2,
          role: "owner",
        })),
      };
    return f.execute(call);
  });
  await act(() => f.owner.invitations.refresh());
  expect(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Confirm test dialog",
    }),
  ).toBeDisabled();
  expect(
    within(screen.getByRole("dialog")).getByText(/This offer changed/),
  ).toBeVisible();
  expect(f.writes()).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "Close test dialog" }));
  fireEvent.click(screen.getByText("Accept"));
  confirm();
  await waitFor(() => expect(f.writes()).toHaveLength(1));
  expect(f.writes()[0]?.request).toMatchObject({
    expectedRole: "owner",
    expectedVersion: 2,
  });
});
it("recovers an unknown response without its old offer using the original durable command", async () => {
  const f = await setup("en", "invitations", (f) => {
    let lost = false;
    f.transport.execute.mockImplementation(async (call) => {
      const value = await f.execute(call);
      if (call.operation === "budget-invitation-response.mutate" && !lost) {
        lost = true;
        throw platformError("transport_outcome_unknown");
      }
      return value;
    });
  });
  fireEvent.click(screen.getByText("Accept"));
  confirm();
  await screen.findByText("Retry original request");
  const original = f.writes()[0]?.request;
  expect(screen.queryByRole("article")).toBeNull();
  f.rerender(f.view("replacement"));
  fireEvent.click(await screen.findByText("Retry original request"));
  await screen.findByText(
    "Your response was confirmed. Current access comes from the refreshed budget list.",
  );
  expect(f.writes()).toHaveLength(2);
  expect(f.writes()[1]?.request).toEqual(original);
  expect(f.receipts.size).toBe(1);
});
it("confirms bulk decline without blocking and reports ordered partial results", async () => {
  const f = await setup("en", "invitations", (f) => {
    const base = responseInboxFixture();
    const offers = [0, 1, 2].map((n) => ({
      ...base.invitations[0]!,
      id: id(30 + n),
      budgetId: id(20 + n),
      budgetName: `Synthetic offer ${n}`,
    }));
    let lost = false;
    f.transport.execute.mockImplementation(async (call) => {
      if (call.operation === "pending-budget-invitations.read")
        return {
          ...base,
          scopeRevision: f.getRevision(),
          invitations: offers.filter(
            (row) =>
              row.id === id(31) ||
              ![...f.receipts.values()].some(
                (receipt) =>
                  typeof receipt === "object" &&
                  receipt !== null &&
                  Reflect.get(receipt, "invitationId") === row.id,
              ),
          ),
        };
      if (call.operation === "budget-invitation-response.mutate") {
        const command = budgetInvitationResponseCommandSchema.parse(
          call.request,
        );
        if (command.invitationId === id(31))
          throw platformError("version_conflict");
        const value = await f.execute(call);
        if (command.invitationId === id(32) && !lost) {
          lost = true;
          throw platformError("transport_outcome_unknown");
        }
        return value;
      }
      return f.execute(call);
    });
  });
  fireEvent.click(screen.getByText("Decline all"));
  expect(f.writes()).toHaveLength(0);
  expect(
    within(screen.getByRole("dialog")).queryByText("Decline and block inviter"),
  ).toBeNull();
  confirm();
  await screen.findByText("Confirmed: 1. Unsuccessful: 1. Unknown: 1.");
  const results = within(
    screen.getByRole("region", { name: "Response results" }),
  ).getAllByRole("listitem");
  expect(results.map((row) => row.textContent)).toEqual([
    expect.stringContaining("Synthetic offer 0: Confirmed"),
    expect.stringContaining("Synthetic offer 1: Not completed"),
    expect.stringContaining("Synthetic offer 2: Unknown outcome"),
  ]);
  expect(
    f
      .writes()
      .every(
        (call) =>
          budgetInvitationResponseCommandSchema.parse(call.request)
            .blockInviter === false,
      ),
  ).toBe(true);
  fireEvent.click(screen.getByText("Retry original request"));
  await screen.findByText("Confirmed: 2. Unsuccessful: 1. Unknown: 0.");
  expect(f.writes()).toHaveLength(4);
});
it("keeps a confirmed response successful while journal cleanup and refresh need recovery", async () => {
  const f = await setup();
  f.storage.removeItem = vi.fn(() => {
    throw new Error("Synthetic storage unavailable");
  });
  f.transport.execute.mockImplementation(async (call) => {
    if (call.operation === "pending-budget-invitations.read")
      throw platformError("retry_later");
    return f.execute(call);
  });
  fireEvent.click(screen.getByText("Accept"));
  confirm();
  await screen.findByText(
    "Your response was confirmed. Current access comes from the refreshed budget list.",
  );
  expect(screen.getByText("Check pending requests")).toBeVisible();
  expect(
    screen.getByText(/Current information could not be refreshed/),
  ).toBeVisible();
  expect(screen.queryByText("Retry original request")).toBeNull();
  expect(f.writes()).toHaveLength(1);
});
it("does not dispatch a financial response when intent cannot be persisted", async () => {
  const f = await setup();
  f.storage.setItem = vi.fn(() => {
    throw new Error("Synthetic storage unavailable");
  });
  fireEvent.click(screen.getByText("Accept"));
  confirm();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(f.writes()).toHaveLength(0);
  expect(
    screen.queryByText(
      "Your response was confirmed. Current access comes from the refreshed budget list.",
    ),
  ).toBeNull();
});
it("shows a conflict without silently dismissing it or retrying the new offer", async () => {
  const f = await setup();
  f.transport.execute.mockImplementation(async (call) => {
    if (call.operation === "budget-invitation-response.mutate")
      throw platformError("version_conflict");
    return f.execute(call);
  });
  fireEvent.click(screen.getByText("Accept"));
  confirm();
  await waitFor(() =>
    expect(
      screen.queryByRole("dialog", { name: "Confirm invitation response" }),
    ).toBeNull(),
  );
  fireEvent.click(await screen.findByText("Review unsuccessful response"));
  expect(f.owner.invitations.getSnapshot().conflicts).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Close test dialog" }));
  expect(f.owner.invitations.getSnapshot().conflicts).toHaveLength(1);
  fireEvent.click(screen.getByText("Review unsuccessful response"));
  fireEvent.click(screen.getByText("Dismiss reviewed notice"));
  expect(f.owner.invitations.getSnapshot().conflicts).toHaveLength(0);
  expect(f.writes()).toHaveLength(1);
});
for (const language of ["en", "es"] as const) {
  it(`${language} confirms exact private unblock consent and nullable account labels`, async () => {
    const f = await setup(language, "blocks", (f) => {
      f.transport.execute.mockImplementation(async (call) => {
        if (
          call.operation === "invitation-blocks.read" &&
          f.getRevision() === 0
        )
          return {
            ...blockFixture(),
            scopeRevision: 0,
            blocks: blockFixture().blocks.map((row) => ({
              ...row,
              blockedEmail: null,
            })),
          };
        return f.execute(call);
      });
    });
    fireEvent.click(
      screen.getByText(language === "en" ? "Unblock" : "Desbloquear"),
    );
    expect(screen.getByRole("dialog").textContent).toContain(
      language === "en"
        ? "Account details unavailable"
        : "Datos de la cuenta no disponibles",
    );
    expect(f.writes()).toHaveLength(0);
    confirm();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(f.writes()[0]?.request).toMatchObject({
      command: "invitation-block.remove",
      blockId: id(800),
      expectedVersion: 1,
      blockedUserId: id(2),
    });
  });
}
it("does not clear a replacement block using a stale confirmation", async () => {
  const f = await setup("en", "blocks");
  fireEvent.click(screen.getByText("Unblock"));
  f.transport.execute.mockImplementation(async (call) =>
    call.operation === "invitation-blocks.read"
      ? {
          ...blockFixture(),
          scopeRevision: 1,
          blocks: blockFixture().blocks.map((row) => ({ ...row, id: id(801) })),
        }
      : f.execute(call),
  );
  await act(() => f.owner.blocks.refresh());
  expect(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Confirm test dialog",
    }),
  ).toBeDisabled();
  expect(f.writes()).toHaveLength(0);
});
it("updates translated confirmation text without changing the staged request", async () => {
  const f = await setup();
  fireEvent.click(screen.getByText("Decline"));
  await act(() => f.locale.i18n.changeLanguage("es"));
  expect(
    screen.getByRole("dialog", { name: "Confirmar respuesta a la invitación" }),
  ).toBeVisible();
  confirm();
  await waitFor(() => expect(f.writes()).toHaveLength(1));
  expect(f.writes()[0]?.request).toMatchObject({
    action: "decline",
    expectedRole: "view",
    expectedVersion: 1,
    blockInviter: false,
  });
});
it("keeps a lost unblock recoverable after navigation without disposing the shared owner", async () => {
  const f = await setup("en", "blocks", (f) => {
    let lost = false;
    f.transport.execute.mockImplementation(async (call) => {
      const value = await f.execute(call);
      if (call.operation === "invitation-block.mutate" && !lost) {
        lost = true;
        throw platformError("transport_outcome_unknown");
      }
      return value;
    });
  });
  fireEvent.click(screen.getByText("Unblock"));
  confirm();
  await screen.findByText("Retry original request");
  const original = f.writes()[0]?.request;
  f.rerender(f.view("next-route-mount"));
  fireEvent.click(await screen.findByText("Retry original request"));
  await screen.findByText("Your privacy change was confirmed.");
  expect(f.writes()[1]?.request).toEqual(original);
  expect(f.receipts.size).toBe(1);
  expect(f.owner.blocks.getSnapshot().closed).toBe(false);
});
it("does not publish a late result after route unmount but retains the committed owner result", async () => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const f = await setup("en", "invitations", (f) => {
    f.transport.execute.mockImplementation(async (call) => {
      const value = await f.execute(call);
      if (call.operation === "budget-invitation-response.mutate") await held;
      return value;
    });
  });
  fireEvent.click(screen.getByText("Accept"));
  confirm();
  await waitFor(() => expect(f.writes()).toHaveLength(1));
  f.unmount();
  await act(async () => {
    release();
    await held;
  });
  await waitFor(() =>
    expect(f.owner.invitations.getSnapshot().pending).toHaveLength(0),
  );
  expect(f.owner.invitations.getSnapshot().closed).toBe(false);
  expect(
    screen.queryByText(
      "Your response was confirmed. Current access comes from the refreshed budget list.",
    ),
  ).toBeNull();
});

it.each(["invitations", "blocks"] as const)(
  "keeps the %s form mounted until the shared modal completes dismissal",
  async (mode) => {
    const f = await setup("en", mode);
    completedModal.mockClear();
    fireEvent.click(
      screen.getByText(mode === "invitations" ? "Accept" : "Unblock"),
    );
    confirm();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(completedModal).toHaveBeenCalledExactlyOnceWith(true);
    expect(f.writes()).toHaveLength(1);
  },
);

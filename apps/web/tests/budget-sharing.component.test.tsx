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
import { MemoryRouter } from "react-router-dom";
import { budgetSharingFixture, id } from "./budget-sharing-fixture.js";
import { createLocaleSession } from "../src/localization.js";
import { LocaleProvider } from "../src/LocaleProvider.js";
import { BudgetMembersPanel } from "../src/BudgetMembersPanel.js";
import { BudgetInvitationsPanel } from "../src/BudgetInvitationsPanel.js";
import { BudgetSharingVisibility } from "../src/BudgetSharingVisibility.js";
import { BudgetSharingRequests } from "../src/BudgetSharingRequestsPage.js";
import type { StandardModalLayout } from "../src/StandardModalLayout.js";
const navigate = vi.fn();
vi.mock("../src/useNavigation.js", () => ({
  useNavigation: () => ({ navigate }),
}));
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
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  completedModal.mockClear();
  navigate.mockClear();
});
async function setup(
  mode: "members" | "invitations" | "visibility" | "recovery" = "members",
  language: "en" | "es" = "en",
  prepare?: (f: ReturnType<typeof budgetSharingFixture>) => void,
) {
  const f = budgetSharingFixture();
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
  await f.start();
  const ready = f.controller.ready(),
    sharing = ready.budgetSharing!;
  const owner = sharing.forBudget(id(20));
  await owner.refresh().catch(() => {});
  const view = (key: string) => (
    <MemoryRouter
      initialEntries={[
        mode === "recovery"
          ? "/sharing-requests"
          : `/budgets/${id(20)}/sharing`,
      ]}
    >
      <LocaleProvider session={locale}>
        {mode === "members" ? (
          <BudgetMembersPanel key={key} owner={owner.members} actorId={id(1)} />
        ) : mode === "invitations" ? (
          <BudgetInvitationsPanel key={key} owner={owner} />
        ) : mode === "visibility" ? (
          <BudgetSharingVisibility
            key={key}
            owner={owner}
            budgets={ready.budgets}
          />
        ) : (
          <BudgetSharingRequests
            key={key}
            sharing={sharing}
            budgets={ready.budgets}
          />
        )}
      </LocaleProvider>
    </MemoryRouter>
  );
  const rendered = render(view("first"));
  return { ...f, ...rendered, ready, sharing, owner, view };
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
for (const language of ["en", "es"] as const)
  it(`${language} confirms an exact member promotion once and completes modal dismissal`, async () => {
    const f = await setup("members", language);
    fireEvent.change(
      within(
        screen.getByRole("article", { name: "viewer@example.invalid" }),
      ).getByRole("combobox"),
      { target: { value: "owner" } },
    );
    expect(f.commands).toHaveLength(0);
    confirm();
    confirm();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(f.commands).toHaveLength(1);
    expect(f.commands[0]).toMatchObject({
      command: "budget-member.role.set",
      userId: id(2),
      role: "owner",
      expectedVersion: 1,
    });
    expect(f.receipts.size).toBe(1);
    expect(completedModal).toHaveBeenCalledWith(true);
  });
it("protects co-owners and last active owner while allowing removal of inactive ordinary members", async () => {
  const f = await setup("members", "en", (f) => {
    f.state.members[2]!.active = false;
    f.state.members[1]!.active = false;
  });
  const self = within(
      screen.getByRole("article", { name: "owner@example.invalid" }),
    ),
    other = within(
      screen.getByRole("article", { name: "coowner@example.invalid" }),
    );
  expect(self.getByRole("combobox")).toBeDisabled();
  expect(other.getByRole("combobox")).toBeDisabled();
  expect(self.getByText("Remove my access")).toHaveAttribute("disabled");
  expect(other.getByText("Remove member")).toHaveAttribute("disabled");
  const inactive = within(
    screen.getByRole("article", { name: "viewer@example.invalid" }),
  );
  expect(inactive.getByRole("combobox")).toBeDisabled();
  fireEvent.click(inactive.getByText("Remove member"));
  confirm();
  await waitFor(() => expect(f.receipts.size).toBe(1));
  expect(f.commands[0]).toMatchObject({
    command: "budget-member.remove",
    userId: id(2),
    expectedVersion: 1,
  });
});
it("requires renewed consent after a member version changes", async () => {
  const f = await setup();
  fireEvent.change(
    within(
      screen.getByRole("article", { name: "viewer@example.invalid" }),
    ).getByRole("combobox"),
    { target: { value: "edit" } },
  );
  f.state.members[1]!.version += 1;
  f.state.revision += 1;
  await act(() => f.owner.members.refresh());
  expect(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Confirm test dialog",
    }),
  ).toBeDisabled();
  expect(f.commands).toHaveLength(0);
  close();
  fireEvent.change(
    within(
      screen.getByRole("article", { name: "viewer@example.invalid" }),
    ).getByRole("combobox"),
    { target: { value: "edit" } },
  );
  confirm();
  await waitFor(() => expect(f.receipts.size).toBe(1));
  expect(f.commands[0]).toMatchObject({ expectedVersion: 2 });
});
it("lets a non-owner leave with hidden sharing details and no target version", async () => {
  const f = await setup("members", "en", (f) => {
    f.state.members[0]!.role = "view";
  });
  expect(screen.queryByRole("article")).toBeNull();
  fireEvent.click(screen.getByText("Leave budget"));
  confirm();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(f.commands[0]).toEqual({
    command: "budget-member.leave",
    requestId: expect.any(String),
    budgetId: id(20),
  });
  expect(f.ready.budgets.getSnapshot().rows).toHaveLength(0);
});
it("keeps a lost self-removal reachable and retries the identical command after access disappears", async () => {
  const f = await setup();
  f.state.lost = true;
  fireEvent.click(screen.getByText("Remove my access"));
  confirm();
  await screen.findByText("Retry original request");
  expect(screen.getByRole("dialog")).toBeVisible();
  expect(screen.queryByRole("article")).toBeNull();
  const original = f.commands[0];
  expect(f.sharing.readRecovery().budgets).toMatchObject([
    { budgetId: id(20), requests: 1 },
  ]);
  close();
  f.rerender(f.view("replacement"));
  fireEvent.click(await screen.findByText("Retry original request"));
  await screen.findByText("Sharing change confirmed.");
  expect(f.commands).toEqual([original, original]);
  expect(f.receipts.size).toBe(1);
  expect(f.ready.budgets.getSnapshot().rows).toHaveLength(0);
});
for (const language of ["en", "es"] as const)
  it(`${language} stages a normalized email and offered role without granting membership`, async () => {
    const f = await setup("invitations", language);
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "NEW@EXAMPLE.INVALID" },
    });
    const form = screen.getByRole("form");
    fireEvent.change(within(form).getByRole("combobox"), {
      target: { value: "owner" },
    });
    fireEvent.submit(form);
    expect(f.commands).toHaveLength(0);
    expect(screen.getByRole("dialog")).toHaveTextContent("new@example.invalid");
    confirm();
    confirm();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(f.commands).toHaveLength(1);
    expect(f.commands[0]).toMatchObject({
      command: "budget-invitation.issue",
      email: "new@example.invalid",
      role: "owner",
    });
    expect(f.state.members).toHaveLength(3);
    expect(screen.getByRole("textbox")).toHaveValue("");
    expect(completedModal).toHaveBeenCalledWith(true);
  });
it("links, changes and cancels pending intent with successive exact versions", async () => {
  const f = await setup("invitations");
  fireEvent.click(screen.getByText("Link recipient account"));
  confirm();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.queryByText("Link recipient account")).toBeNull();
  fireEvent.change(
    within(
      screen.getByRole("article", { name: "invited@example.invalid" }),
    ).getByRole("combobox"),
    { target: { value: "edit" } },
  );
  confirm();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(screen.getByText("Cancel invitation"));
  confirm();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(f.commands).toMatchObject([
    { command: "budget-invitation.bind", expectedVersion: 1 },
    { command: "budget-invitation.role.set", role: "edit", expectedVersion: 2 },
    { command: "budget-invitation.cancel", expectedVersion: 3 },
  ]);
  expect(f.state.members).toHaveLength(3);
  expect(screen.queryByRole("article")).toBeNull();
});
it("refuses a staged invitation role after the offer changes", async () => {
  const f = await setup("invitations");
  fireEvent.change(
    within(
      screen.getByRole("article", { name: "invited@example.invalid" }),
    ).getByRole("combobox"),
    { target: { value: "edit" } },
  );
  f.state.invitations[0]!.version += 1;
  f.state.invitations[0]!.role = "owner";
  f.state.revision += 1;
  await act(() => f.owner.refresh());
  expect(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Confirm test dialog",
    }),
  ).toBeDisabled();
  expect(f.commands).toHaveLength(0);
});
it("preserves a lost cancellation and prevents further invitation changes until original retry", async () => {
  const f = await setup("invitations");
  f.state.lost = true;
  fireEvent.click(screen.getByText("Cancel invitation"));
  confirm();
  await screen.findByText("Retry original request");
  expect(screen.getByRole("dialog")).toBeVisible();
  expect(screen.getByRole("textbox")).toBeDisabled();
  close();
  fireEvent.click(screen.getByText("Retry original request"));
  await screen.findByText("Sharing change confirmed.");
  expect(f.commands[1]).toEqual(f.commands[0]);
  expect(f.receipts.size).toBe(1);
});
it("confirms visibility against the current budget version and refreshes sharing", async () => {
  const f = await setup("visibility");
  fireEvent.click(screen.getByRole("checkbox"));
  expect(f.commands).toHaveLength(0);
  confirm();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByRole("checkbox")).toBeChecked();
  expect(f.commands[0]).toMatchObject({
    command: "budget.update",
    expectedVersion: 1,
    patch: { shareDetailsVisibleToAll: true },
  });
  expect(f.owner.members.getSnapshot().roster?.shareDetailsVisibleToAll).toBe(
    true,
  );
});
it("lists saved intent for an inaccessible budget without disclosing a stale name or replaying it", async () => {
  const f = await setup("recovery");
  f.state.lost = true;
  await act(async () => {
    await f.owner.members
      .mutate({
        command: "budget-member.remove",
        requestId: id(500),
        budgetId: id(20),
        userId: id(1),
        expectedVersion: 1,
      })
      .catch(() => {});
  });
  fireEvent.click(screen.getByText("Check saved requests"));
  await screen.findByText("Unavailable budget 1");
  expect(screen.queryByText("Synthetic sharing")).toBeNull();
  expect(f.commands).toHaveLength(1);
  fireEvent.click(screen.getByText("Review saved requests"));
  expect(navigate).toHaveBeenCalledWith(`/budgets/${id(20)}/sharing`);
});
it("withdraws staged self-removal when the other active owner disappears", async () => {
  const f = await setup();
  fireEvent.click(screen.getByText("Remove my access"));
  f.state.members[2]!.active = false;
  f.state.revision += 1;
  await act(() => f.owner.members.refresh());
  expect(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Confirm test dialog",
    }),
  ).toBeDisabled();
  expect(f.commands).toHaveLength(0);
});
it("blocks visibility changes while a self-authority mutation is in flight", async () => {
  const f = await setup("visibility");
  const original = f.fetch.getMockImplementation()!;
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  f.fetch.mockImplementation(async (url, init) => {
    if (url.includes("fn_budget_member_mutate")) await held;
    return original(url, init);
  });
  let pending: Promise<unknown> = Promise.resolve();
  try {
    await act(async () => {
      pending = f.owner.members.mutate({
        command: "budget-member.role.set",
        requestId: id(501),
        budgetId: id(20),
        userId: id(1),
        expectedVersion: 1,
        role: "view",
      });
    });
    expect(screen.getByRole("checkbox")).toBeDisabled();
  } finally {
    await act(async () => {
      release();
      await pending;
    });
  }
});

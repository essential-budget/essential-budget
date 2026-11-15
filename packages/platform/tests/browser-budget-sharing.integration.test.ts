import { afterEach, expect, it, vi } from "vitest";
import { browserBudgetSharingFixture } from "./browser-budget-sharing-fixture.js";
import { memberId as id } from "./budget-members-fixture.js";
import { invitationRoleCommand } from "./budget-invitation-writes-fixture.js";
import { SyntheticSocket } from "./synthetic-realtime-fixture.js";
import {
  authResponse,
  browserConnection,
  browserOrigin,
  deferredAuth,
} from "./browser-auth-fixture.js";

const fixtures: ReturnType<typeof browserBudgetSharingFixture>[] = [];
function setup(
  options: Parameters<typeof browserBudgetSharingFixture>[0] = {},
) {
  const f = browserBudgetSharingFixture(options);
  fixtures.push(f);
  return f;
}
afterEach(() => {
  for (const f of fixtures.splice(0)) f.dispose();
  SyntheticSocket.sockets = [];
  SyntheticSocket.respond = true;
});
function owner(f: ReturnType<typeof setup>) {
  const sharing = f.controller.ready().budgetSharing;
  if (!sharing) throw new Error("Synthetic budget sharing capability required");
  return sharing.forBudget(id(20));
}

it("constructs lazily, preserves sharing across bootstrap refresh and leaves financial navigation unchanged", async () => {
  const f = setup();
  await f.start();
  expect(
    f.fetch.mock.calls.filter(([url]) =>
      /fn_budget_(members|sharing_invitations)_read/.test(url),
    ),
  ).toEqual([]);
  const ready = f.controller.ready(),
    sharing = owner(f),
    entry = ready.budgetEntry.getSnapshot(),
    navigation = ready.budgetNavigation.getSnapshot();
  await sharing.refresh();
  expect(sharing.members.getSnapshot().rows).toHaveLength(2);
  await f.controller.refresh();
  expect(owner(f)).toBe(sharing);
  expect(ready.budgetEntry.getSnapshot()).toBe(entry);
  expect(ready.budgetNavigation.getSnapshot()).toBe(navigation);
});

it("keeps sharing unavailable when durable browser storage is absent", async () => {
  const f = setup({ missingStorage: true });
  await f.start();
  expect(f.controller.ready().budgetSharing).toBeUndefined();
  expect(f.controller.ready().budgets.getSnapshot().rows).toHaveLength(2);
});

it("restores original unknown sharing intent after actual sign-out and sign-in without replaying it", async () => {
  const f = setup();
  await f.start();
  const sharing = owner(f);
  await sharing.refresh();
  f.state.lost = true;
  await expect(
    sharing.invitations.mutate(invitationRoleCommand),
  ).rejects.toMatchObject({ code: "transport_outcome_unknown" });
  expect(f.receipts.size).toBe(1);
  const registry = f.controller.ready().budgetSharing;
  expect(registry?.readRecovery()).toEqual({
    budgets: [{ budgetId: id(20), requests: 1, recoveryError: false }],
    recoveryError: false,
  });
  await f.controller.signOut();
  expect(() => registry?.readRecovery()).toThrow();
  expect(sharing.invitations.getSnapshot()).toMatchObject({
    closed: true,
    rows: [],
    pending: [],
  });
  expect(sharing.members.getSnapshot().rows).toEqual([]);
  await f.signIn();
  const next = owner(f);
  expect(next).not.toBe(sharing);
  expect(next.invitations.getSnapshot().pending).toMatchObject([
    { command: invitationRoleCommand, status: "uncertain" },
  ]);
  expect(f.state.calls).toBe(1);
  f.state.revision = 3;
  f.removeInvitations();
  await expect(
    next.invitations.retry(invitationRoleCommand.requestId),
  ).resolves.toMatchObject({ scopeRevision: 2 });
  expect(next.invitations.getSnapshot().rows).toEqual([]);
  expect(f.receipts.size).toBe(1);
  expect(f.mutationStorage.length).toBe(0);
});

it.each(["sign-out", "switch"] as const)(
  "fences pending private sharing after %s",
  async (action) => {
    const f = setup();
    await f.start();
    const sharing = owner(f),
      held = deferredAuth<Response>();
    f.overrides.set("fn_budget_sharing_invitations_read", () => held.promise);
    const pending = sharing.refresh().catch((error) => error);
    await vi.waitFor(() =>
      expect(
        f.fetch.mock.calls.some(([url]) =>
          url.endsWith("fn_budget_sharing_invitations_read"),
        ),
      ).toBe(true),
    );
    if (action === "sign-out") await f.controller.signOut();
    else
      f.controller.select({
        ...browserConnection,
        id: id(999),
        projectReference: "b".repeat(20),
      });
    expect(await pending).toMatchObject({ code: "cancelled" });
    held.resolve(
      f.readSharing(
        browserOrigin + "/rest/v1/rpc/fn_budget_sharing_invitations_read",
      ),
    );
    expect(sharing.invitations.getSnapshot()).toMatchObject({
      closed: true,
      rows: [],
    });
  },
);

it("reconciles a private budget channel without opening its financial entry", async () => {
  const f = setup({ realtime: true });
  await f.start();
  const sharing = owner(f);
  await sharing.refresh();
  await vi.waitFor(() =>
    expect(
      SyntheticSocket.sockets[0]?.frames.some(
        (frame) =>
          frame.topic === `realtime:eb:v1:budget:${id(20)}` &&
          frame.event === "phx_join",
      ),
    ).toBe(true),
  );
  await expect
    .poll(() => f.controller.ready().convergence?.getSnapshot().revision)
    .toBe(4);
  await expect
    .poll(() => f.controller.ready().budgets.getSnapshot().readGeneration)
    .toBeGreaterThan(0);
  const before = f.controller.ready().budgetEntry.getSnapshot();
  f.state.revision = 2;
  f.setInvitationRole("owner", 2);
  f.broadcastBudget();
  await vi.waitFor(() =>
    expect(sharing.invitations.getSnapshot().rows[0]).toMatchObject({
      role: "owner",
      version: 2,
    }),
  );
  expect(sharing.members.getSnapshot().roster?.scopeRevision).toBe(2);
  expect(f.controller.ready().budgetEntry.getSnapshot()).toBe(before);
});

it("keeps personal and budget revision clocks separate during personal convergence", async () => {
  const f = setup({ realtime: true });
  await f.start();
  const sharing = owner(f);
  await sharing.refresh();
  f.server.revision = 100;
  f.state.revision = 2;
  f.setInvitationRole("edit", 2);
  f.broadcast();
  await vi.waitFor(() =>
    expect(sharing.cancellations.getSnapshot().sharing?.scopeRevision).toBe(2),
  );
  expect(sharing.members.getSnapshot().roster?.scopeRevision).toBe(2);
  expect(f.controller.ready().budgets.getSnapshot().scopeRevision).toBe(100);
  expect(f.controller.getSnapshot().status).toBe("ready");
});

it("removes only revoked budget details while the browser and other budgets remain available", async () => {
  const f = setup({ realtime: true });
  await f.start();
  const sharing = owner(f);
  await sharing.refresh();
  f.state.permission = null;
  f.server.revision = 5;
  f.broadcast();
  await vi.waitFor(() =>
    expect(sharing.invitations.getSnapshot().rows).toEqual([]),
  );
  expect(f.controller.getSnapshot().status).toBe("ready");
  expect(
    f.controller
      .ready()
      .budgets.getSnapshot()
      .rows.map((row) => row.id),
  ).toEqual([id(2)]);
  expect(sharing.members.getSnapshot().rows).toEqual([]);
  f.state.revision = 2;
  f.broadcastBudget();
  const frames = () =>
    SyntheticSocket.sockets
      .flatMap((socket) => socket.frames)
      .filter((frame) => frame.topic === `realtime:eb:v1:budget:${id(20)}`);
  await vi.waitFor(() =>
    expect(frames().some((frame) => frame.event === "phx_leave")).toBe(true),
  );
  const joins = frames().filter((frame) => frame.event === "phx_join").length;
  await f.controller.ready().budgetSharing?.refreshObserved();
  expect(frames().filter((frame) => frame.event === "phx_join")).toHaveLength(
    joins,
  );
});

it("retires the browser on instance membership loss reported by sharing reads", async () => {
  const f = setup();
  await f.start();
  const sharing = owner(f);
  await sharing.refresh();
  f.overrides.set("fn_budget_sharing_invitations_read", (url) =>
    authResponse(
      url,
      { code: "42501", message: "EB_MEMBERSHIP_REQUIRED" },
      403,
    ),
  );
  await expect(sharing.invitations.refresh()).rejects.toMatchObject({
    code: "cancelled",
  });
  expect(f.controller.getSnapshot()).toMatchObject({
    status: "auth-error",
    error: { code: "membership_required" },
  });
  expect(sharing.members.getSnapshot().closed).toBe(true);
});

it("does not subscribe or read when a sharing owner is retrieved but never observed", async () => {
  const f = setup({ realtime: true });
  await f.start();
  await expect
    .poll(() => f.controller.ready().convergence?.getSnapshot().revision)
    .toBe(4);
  const sharing = owner(f);
  await f.controller.ready().budgetSharing?.refreshObserved();
  expect(
    SyntheticSocket.sockets
      .flatMap((socket) => socket.frames)
      .some((frame) => frame.topic === `realtime:eb:v1:budget:${id(20)}`),
  ).toBe(false);
  expect(
    f.fetch.mock.calls.filter(([url]) =>
      /fn_budget_(members|sharing_invitations)_read/.test(url),
    ),
  ).toHaveLength(0);
  await sharing.members.refresh();
  await vi.waitFor(() =>
    expect(
      SyntheticSocket.sockets
        .flatMap((socket) => socket.frames)
        .some(
          (frame) =>
            frame.topic === `realtime:eb:v1:budget:${id(20)}` &&
            frame.event === "phx_join",
        ),
    ).toBe(true),
  );
  expect(
    f.fetch.mock.calls.filter(([url]) =>
      url.endsWith("fn_budget_sharing_invitations_read"),
    ),
  ).toHaveLength(0);
});

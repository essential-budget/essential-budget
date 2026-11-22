import { afterEach, expect, it, vi } from "vitest";
import { browserNotificationsFixture } from "./browser-notifications-fixture.js";
import { readCommand } from "./notification-read-session-fixture.js";
import { notificationId as id } from "./notification-inbox-fixture.js";
import {
  authResponse,
  browserConnection,
  deferredAuth,
} from "./browser-auth-fixture.js";
import { SyntheticSocket } from "./synthetic-realtime-fixture.js";

const fixtures: ReturnType<typeof browserNotificationsFixture>[] = [];
function setup(
  options: Parameters<typeof browserNotificationsFixture>[0] = {},
) {
  const f = browserNotificationsFixture(options);
  fixtures.push(f);
  return f;
}
function notificationOwner(f: ReturnType<typeof setup>) {
  const owner = f.controller.ready().notifications;
  if (!owner) throw new Error("Synthetic notification capability required");
  return owner;
}
afterEach(() => {
  for (const f of fixtures.splice(0)) f.dispose();
  SyntheticSocket.sockets = [];
  SyntheticSocket.respond = true;
});
it("adds optional notification ownership without eager reads and preserves it across bootstrap refresh", async () => {
  const f = setup();
  await f.start();
  const owner = notificationOwner(f);
  expect(owner.getSnapshot().status).toBe("idle");
  expect(
    f.fetch.mock.calls.filter(([url]) => url.includes("fn_notifications_")),
  ).toEqual([]);
  await owner.refresh();
  await f.controller.refresh();
  expect(notificationOwner(f)).toBe(owner);
  expect(owner.getSnapshot().rows).toHaveLength(1);
});
it("preserves existing browser readiness when durable mutation storage is unavailable", async () => {
  const f = setup({ missingStorage: true });
  await f.start();
  expect(f.controller.ready().notifications).toBeUndefined();
  expect(f.controller.ready().budgets.getSnapshot().rows).toHaveLength(1);
});
it("acknowledges notification history without changing invitation consent or budget navigation", async () => {
  const f = setup();
  await f.start();
  const ready = f.controller.ready(),
    owner = notificationOwner(f);
  const budgets = ready.budgets.getSnapshot(),
    navigation = ready.budgetNavigation.getSnapshot();
  await owner.refresh();
  await owner.markRead(readCommand);
  expect(f.calls).toEqual([readCommand]);
  expect(owner.getSnapshot().unreadCount).toBe(0);
  expect(f.server.responseCalls).toBe(0);
  expect(f.server.offer).toBe(true);
  expect(ready.budgets.getSnapshot()).toBe(budgets);
  expect(ready.budgetNavigation.getSnapshot()).toBe(navigation);
  expect(f.mutationStorage.length).toBe(0);
});
it("recovers the exact unknown original after sign-out and fresh sign-in without automatic replay", async () => {
  const f = setup();
  await f.start();
  const owner = notificationOwner(f);
  await owner.refresh();
  f.loseReply();
  await expect(owner.markRead(readCommand)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  expect(f.mutationStorage.length).toBe(1);
  await f.controller.signOut();
  expect(owner.getSnapshot()).toMatchObject({
    status: "closed",
    rows: [],
    pending: [],
  });
  await f.signIn();
  const next = notificationOwner(f);
  expect(next).not.toBe(owner);
  expect(next.getSnapshot().pending).toMatchObject([
    { command: readCommand, status: "uncertain" },
  ]);
  await next.refresh();
  expect(f.calls).toEqual([readCommand]);
  await next.retry(readCommand.requestId);
  expect(f.calls).toEqual([readCommand, readCommand]);
  expect(f.mutationStorage.length).toBe(0);
  expect(next.getSnapshot().unreadCount).toBe(0);
});
it("withdraws all browser private state when a notification read loses current membership", async () => {
  const f = setup();
  await f.start();
  const ready = f.controller.ready(),
    owner = notificationOwner(f);
  await owner.refresh();
  f.overrides.set("fn_notifications_read", (url) =>
    authResponse(
      url,
      { code: "42501", message: "EB_MEMBERSHIP_REQUIRED" },
      403,
    ),
  );
  await expect(owner.refresh()).rejects.toMatchObject({
    code: "membership_required",
  });
  expect(f.controller.getSnapshot()).toMatchObject({
    status: "auth-error",
    error: { code: "membership_required" },
  });
  expect(owner.getSnapshot()).toMatchObject({ closed: true, rows: [] });
  expect(ready.budgets.getSnapshot().rows).toEqual([]);
  expect(() => f.controller.ready()).toThrow();
});
it("keeps browser readiness and explicit retry after an ordinary inbox read failure", async () => {
  const f = setup();
  await f.start();
  const owner = notificationOwner(f),
    read = f.overrides.get("fn_notifications_read");
  if (!read) throw new Error("Synthetic notification read required");
  f.overrides.set("fn_notifications_read", (url) =>
    authResponse(
      url,
      { code: "53300", message: "Synthetic retryable overload" },
      503,
    ),
  );
  await expect(owner.refresh()).rejects.toBeDefined();
  expect(f.controller.getSnapshot().status).toBe("ready");
  expect(owner.getSnapshot()).toMatchObject({ status: "error", inbox: null });
  f.overrides.set("fn_notifications_read", read);
  await owner.refresh();
  expect(owner.getSnapshot().status).toBe("ready");
});
it("refreshes observed personal notifications through the existing realtime convergence path", async () => {
  const f = setup({ realtime: true });
  await f.start();
  const owner = notificationOwner(f);
  await owner.refresh();
  await expect
    .poll(() => f.controller.ready().convergence?.getSnapshot().connection)
    .toBe("connected");
  await expect
    .poll(() => f.controller.ready().budgets.getSnapshot().readGeneration)
    .toBe(1);
  const page = f.getPage();
  f.setPage({
    ...page,
    totalCount: 2,
    unreadCount: 2,
    items: [...page.items, { ...page.items[0]!, id: id(503) }],
  });
  f.server.revision = 5;
  f.broadcast();
  await vi.waitFor(() => expect(owner.getSnapshot().rows).toHaveLength(2));
  expect(owner.getSnapshot().inbox?.scopeRevision).toBe(5);
  expect(f.calls).toEqual([]);
});
it("leaves unobserved notification history lazy during personal convergence", async () => {
  const f = setup({ realtime: true });
  await f.start();
  const owner = notificationOwner(f);
  await expect
    .poll(() => f.controller.ready().convergence?.getSnapshot().connection)
    .toBe("connected");
  await expect
    .poll(() => f.controller.ready().budgets.getSnapshot().readGeneration)
    .toBe(1);
  f.server.revision = 5;
  f.broadcast();
  await vi.waitFor(() =>
    expect(f.controller.ready().budgets.getSnapshot().scopeRevision).toBe(5),
  );
  expect(owner.getSnapshot().status).toBe("idle");
  expect(
    f.fetch.mock.calls.filter(([url]) => url.includes("fn_notifications_")),
  ).toEqual([]);
});
it("does not let a notification failure prevent observed invitation refresh", async () => {
  const f = setup({ realtime: true });
  await f.start();
  const owner = notificationOwner(f),
    sharing = f.controller.ready().personalSharing;
  if (!sharing) throw new Error("Synthetic sharing capability required");
  await owner.refresh();
  await sharing.invitations.refresh();
  await expect
    .poll(() => f.controller.ready().convergence?.getSnapshot().connection)
    .toBe("connected");
  await expect
    .poll(() => f.controller.ready().budgets.getSnapshot().readGeneration)
    .toBe(1);
  f.overrides.set("fn_notifications_read", (url) =>
    authResponse(
      url,
      { code: "53300", message: "Synthetic retryable overload" },
      503,
    ),
  );
  f.server.offer = false;
  f.server.revision = 5;
  f.broadcast();
  await vi.waitFor(() =>
    expect(sharing.invitations.getSnapshot().inbox?.scopeRevision).toBe(5),
  );
  expect(sharing.invitations.getSnapshot().rows).toEqual([]);
  expect(owner.getSnapshot().status).toBe("error");
  expect(f.controller.getSnapshot().status).toBe("ready");
});
it("rejects a late history reply from a retired connection", async () => {
  const f = setup();
  await f.start();
  const owner = notificationOwner(f),
    held = deferredAuth<Response>();
  let target = "";
  f.overrides.set("fn_notifications_read", (url) => {
    target = url;
    return held.promise;
  });
  const pending = owner.refresh(),
    outcome = expect(pending).rejects.toMatchObject({ code: "cancelled" });
  await vi.waitFor(() => expect(target).not.toBe(""));
  f.controller.select({ ...browserConnection, id: id(88) });
  await outcome;
  held.resolve(authResponse(target, f.getPage()));
  await Promise.resolve();
  expect(owner.getSnapshot()).toMatchObject({
    status: "closed",
    inbox: null,
    rows: [],
  });
});

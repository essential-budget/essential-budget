import { afterEach, expect, it, vi } from "vitest";
import { platformError } from "@essential-budget/core/errors";
import type { NotificationReadReceipt } from "@essential-budget/core";
import { createPersonalNotificationsSession } from "../src/personal-notifications-session.js";
import { createBrowserNotificationReadJournal } from "../src/notification-read-journal.js";
import {
  notificationReadSessionFixture,
  readCommand,
  readReceipt,
} from "./notification-read-session-fixture.js";
import { notificationId as id } from "./notification-inbox-fixture.js";
import { memoryStorage } from "./restore-setup-fixture.js";
import { deferredAuth } from "./browser-auth-fixture.js";

const fixtures: { dispose(): void }[] = [];
function setup(recovered = false, aborted = false) {
  const f = notificationReadSessionFixture([], aborted),
    storage = memoryStorage(),
    invalidated = vi.fn();
  if (recovered)
    createBrowserNotificationReadJournal(
      storage,
      "a".repeat(20),
      f.context,
    ).put(readCommand);
  const input = {
    ...f.options,
    storage,
    projectReference: "a".repeat(20),
    invalidated,
  };
  const owners: ReturnType<typeof createPersonalNotificationsSession>[] = [];
  const create = () => {
    const value = createPersonalNotificationsSession(input);
    owners.push(value);
    return value;
  };
  const owner = create();
  const value = {
    ...f,
    owner,
    input,
    create,
    storage,
    invalidated,
    dispose() {
      for (const owner of owners) owner.dispose();
      f.dispose();
    },
  };
  fixtures.push(value);
  return value;
}
afterEach(() => {
  for (const f of fixtures.splice(0)) f.dispose();
});
it("constructs lazy personal recovery without another bootstrap or data request", async () => {
  const f = setup(true);
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "idle",
    inbox: null,
    pending: [{ command: readCommand, status: "uncertain" }],
  });
  await f.owner.refreshObserved(17);
  expect(f.data.readNotificationInbox).not.toHaveBeenCalled();
  expect(f.data.markNotificationsRead).not.toHaveBeenCalled();
  expect(f.storage.length).toBe(1);
});
it("refreshes observed history at a monotonic personal revision and coalesces explicit reads", async () => {
  const f = setup(),
    held = deferredAuth<ReturnType<typeof f.getCurrent>>();
  f.data.readNotificationInbox.mockImplementationOnce(async () => held.promise);
  const first = f.owner.refresh();
  expect(f.owner.refresh()).toBe(first);
  held.resolve(f.getCurrent());
  await first;
  f.setCurrent({ ...f.getCurrent(), scopeRevision: 18 });
  await f.owner.refreshObserved(18);
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "ready",
    inbox: { scopeRevision: 18 },
  });
  expect(f.data.readNotificationInbox).toHaveBeenCalledTimes(2);
  await expect(f.owner.refreshObserved(19)).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.owner.getSnapshot()).toMatchObject({ status: "error", inbox: null });
  expect(f.invalidated).not.toHaveBeenCalled();
});
it("schedules the existing reader once after an occupied shared batch drains", async () => {
  const f = setup(),
    held = deferredAuth<void>();
  const blocking = f.readBatches.run(() => held.promise, f.lifetime.signal);
  const pending = f.owner.refresh();
  await Promise.resolve();
  expect(f.data.readNotificationInbox).not.toHaveBeenCalled();
  held.resolve();
  await blocking;
  await pending;
  expect(f.data.readNotificationInbox).toHaveBeenCalledTimes(1);
});
it.each(["refresh", "refreshObserved"] as const)(
  "rejects an invalid %s revision without observing history",
  async (method) => {
    const f = setup();
    await expect(f.owner[method](-1)).rejects.toMatchObject({
      code: "invalid_input",
    });
    await f.owner.refreshObserved();
    expect(f.data.readNotificationInbox).not.toHaveBeenCalled();
  },
);
it("captures context, data, scheduler and invalidation ports before caller replacement", async () => {
  const f = setup(),
    original = structuredClone(f.context),
    read = f.data.readNotificationInbox;
  f.context.userId = id(6);
  const replacement = vi.fn();
  f.input.invalidated = replacement;
  f.input.data = {
    readNotificationInbox: vi.fn(),
    markNotificationsRead: vi.fn(),
  };
  f.readBatches.run = () =>
    Promise.reject(new Error("Synthetic replaced scheduler"));
  await f.owner.refresh();
  expect(read.mock.calls[0]![0]).toEqual(original);
  read.mockRejectedValue(platformError("unauthenticated"));
  await expect(f.owner.refresh()).rejects.toMatchObject({
    code: "unauthenticated",
  });
  expect(f.invalidated).toHaveBeenCalledExactlyOnceWith(
    platformError("unauthenticated"),
  );
  expect(replacement).not.toHaveBeenCalled();
});
it.each(["unauthenticated", "membership_required", "denied"] as const)(
  "retires private history once on current %s refusal",
  async (code) => {
    const f = setup();
    await f.owner.refresh();
    f.data.readNotificationInbox.mockRejectedValue(platformError(code));
    await expect(f.owner.refreshObserved()).rejects.toMatchObject({ code });
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "closed",
      inbox: null,
      rows: [],
      pending: [],
    });
    expect(f.invalidated).toHaveBeenCalledExactlyOnceWith(platformError(code));
    await expect(f.owner.refresh()).rejects.toMatchObject({
      code: "cancelled",
    });
    await expect(f.owner.refreshObserved()).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(f.invalidated).toHaveBeenCalledTimes(1);
  },
);
it("keeps ordinary read failure retryable without invalidating the browser", async () => {
  const f = setup();
  f.data.readNotificationInbox.mockRejectedValueOnce(
    platformError("retry_later"),
  );
  await expect(f.owner.refresh()).rejects.toMatchObject({
    code: "retry_later",
  });
  expect(f.owner.getSnapshot()).toMatchObject({ status: "error", inbox: null });
  await f.owner.refreshObserved();
  expect(f.owner.getSnapshot().status).toBe("ready");
  expect(f.invalidated).not.toHaveBeenCalled();
});
it("withdraws observation on close and requires explicit refresh before personal hints reopen it", async () => {
  const f = setup();
  await f.owner.refresh();
  f.owner.close();
  await expect(f.owner.loadMore()).rejects.toMatchObject({
    code: "invalid_input",
  });
  await f.owner.refreshObserved();
  expect(f.owner.getSnapshot()).toMatchObject({ status: "idle", inbox: null });
  expect(f.data.readNotificationInbox).toHaveBeenCalledTimes(1);
  await f.owner.refresh();
  expect(f.owner.getSnapshot().status).toBe("ready");
});
it("preserves exact unknown intent across replacement without an automatic write", async () => {
  const f = setup();
  await f.owner.refresh();
  f.data.markNotificationsRead.mockRejectedValueOnce(
    platformError("transport_outcome_unknown"),
  );
  await expect(f.owner.markRead(readCommand)).rejects.toMatchObject({
    code: "transport_outcome_unknown",
  });
  f.owner.dispose();
  const current = f.create();
  expect(current.getSnapshot().pending).toMatchObject([
    { command: readCommand, status: "uncertain" },
  ]);
  await current.refresh();
  expect(f.data.markNotificationsRead).toHaveBeenCalledTimes(1);
  await expect(current.retry(readCommand.requestId)).resolves.toEqual(
    readReceipt,
  );
  expect(f.storage.length).toBe(0);
  expect(
    f.data.markNotificationsRead.mock.calls.map((call) => call[1]),
  ).toEqual([readCommand, readCommand]);
});
it.each(["project", "instance", "user"] as const)(
  "isolates durable recovery from a different %s",
  (kind) => {
    const f = setup(true);
    f.owner.dispose();
    if (kind === "project") f.input.projectReference = "b".repeat(20);
    else
      f.input.context = {
        ...f.context,
        ...(kind === "instance" ? { instanceId: id(77) } : { userId: id(6) }),
      };
    const next = f.create();
    expect(next.getSnapshot().pending).toEqual([]);
    expect(f.storage.length).toBe(1);
  },
);
it("retires late reads and listeners when the parent lifetime ends", async () => {
  const f = setup(),
    held = deferredAuth<ReturnType<typeof f.getCurrent>>(),
    listener = vi.fn();
  f.owner.subscribe(listener);
  f.data.readNotificationInbox.mockImplementationOnce(async () => held.promise);
  const pending = f.owner.refresh();
  const outcome = expect(pending).rejects.toMatchObject({ code: "cancelled" });
  await vi.waitFor(() =>
    expect(f.data.readNotificationInbox).toHaveBeenCalledTimes(1),
  );
  f.lifetime.abort();
  await outcome;
  const calls = listener.mock.calls.length;
  held.resolve(f.getCurrent());
  await Promise.resolve();
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "closed",
    inbox: null,
  });
  expect(listener).toHaveBeenCalledTimes(calls);
  expect(f.invalidated).not.toHaveBeenCalled();
});
it("retains dispatched uncertainty durably when a parent retires during a write", async () => {
  const f = setup(),
    held = deferredAuth<NotificationReadReceipt>();
  await f.owner.refresh();
  f.data.markNotificationsRead.mockImplementationOnce(async () => held.promise);
  const pending = f.owner.markRead(readCommand),
    outcome = expect(pending).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
  await vi.waitFor(() =>
    expect(f.data.markNotificationsRead).toHaveBeenCalledTimes(1),
  );
  f.lifetime.abort();
  await outcome;
  held.resolve(readReceipt);
  expect(f.storage.length).toBe(1);
  expect(f.owner.getSnapshot().pending).toEqual([]);
  expect(f.invalidated).not.toHaveBeenCalled();
});
it("starts closed for an already-retired parent without sending private reads", async () => {
  const f = setup(true, true);
  expect(f.owner.getSnapshot().closed).toBe(true);
  await expect(f.owner.refresh()).rejects.toMatchObject({ code: "cancelled" });
  await expect(f.owner.refreshObserved()).rejects.toMatchObject({
    code: "cancelled",
  });
  expect(f.data.readNotificationInbox).not.toHaveBeenCalled();
  expect(f.storage.length).toBe(1);
});
it("refuses a local context before accessing durable browser storage", () => {
  const f = setup();
  expect(() =>
    createPersonalNotificationsSession({
      ...f.input,
      context: { ...f.context, mode: "local" },
    }),
  ).toThrow();
  expect(f.storage.length).toBe(0);
});

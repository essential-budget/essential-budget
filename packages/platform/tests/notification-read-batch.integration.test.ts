import { expect, it, vi } from "vitest";
import type {
  NotificationReadCommand,
  NotificationReadReceipt,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { deferredAuth } from "./browser-auth-fixture.js";
import {
  notificationId as id,
  notificationStamp,
} from "./notification-inbox-fixture.js";
import {
  notificationReadSessionFixture,
  readCommand,
} from "./notification-read-session-fixture.js";

function fixture() {
  const f = notificationReadSessionFixture(),
    page = f.getCurrent();
  f.setCurrent({
    ...page,
    totalCount: 4,
    unreadCount: 4,
    items: [501, 503, 505, 507].map((n) => ({ ...page.items[0]!, id: id(n) })),
  });
  const commands = [501, 503, 505].map((n, index) => ({
    ...readCommand,
    requestId: id(2900 + index),
    targets: [{ notificationId: id(n), expectedVersion: 1 }],
  }));
  const committed = new Map<string, NotificationReadReceipt>();
  let partial = false;
  function commit(command: NotificationReadCommand) {
    const previous = committed.get(command.requestId);
    if (previous) return previous;
    const current = f.getCurrent(),
      targets = new Set(command.targets.map((target) => target.notificationId));
    const items = current.items.map((row) =>
      targets.has(row.id)
        ? { ...row, version: row.version + 1, readAt: notificationStamp }
        : row,
    );
    const scopeRevision = current.scopeRevision + 1;
    f.setCurrent({
      ...current,
      scopeRevision,
      items,
      unreadCount: items.filter((row) => row.readAt === null).length,
    });
    const receipt: NotificationReadReceipt = {
      command: command.command,
      requestId: command.requestId,
      actorId: id(1),
      scopeRevision,
      changedCount: command.targets.length,
      results: command.targets.map((target) => ({
        notificationId: target.notificationId,
        version: target.expectedVersion + 1,
        readAt: notificationStamp,
        changed: true,
      })),
    };
    committed.set(command.requestId, receipt);
    return receipt;
  }
  f.data.readNotificationInbox.mockImplementation(async () => {
    const current = f.getCurrent();
    return partial
      ? {
          ...current,
          items: current.items.slice(0, 1),
          nextAfter: {
            id: current.items[0]!.id,
            createdAt: current.items[0]!.createdAt,
          },
        }
      : current;
  });
  f.data.markNotificationsRead.mockImplementation(async (_context, command) =>
    commit(command),
  );
  return {
    ...f,
    commands,
    commit,
    setPartial() {
      partial = true;
    },
  };
}

it("admits the original observed selection once and dispatches one command at a time across page resets", async () => {
  const f = fixture(),
    held = deferredAuth<NotificationReadReceipt>();
  try {
    await f.owner.refresh();
    const progress: number[] = [];
    f.owner.subscribe(() => {
      const bulk = f.owner.getSnapshot().bulk;
      if (bulk) progress.push(bulk.completedBatches);
    });
    f.data.markNotificationsRead.mockImplementationOnce(
      async () => held.promise,
    );
    const pending = f.owner.markMany(f.commands);
    expect(f.owner.getSnapshot().bulk).toEqual({
      totalBatches: 3,
      completedBatches: 0,
      targetCount: 3,
    });
    await vi.waitFor(() =>
      expect(f.data.markNotificationsRead).toHaveBeenCalledTimes(1),
    );
    expect(f.records.size).toBe(1);
    f.setPartial();
    held.resolve(f.commit(f.commands[0]!));
    const result = await pending;
    expect(result).toMatchObject({
      succeeded: 3,
      changed: 3,
      failed: 0,
      uncertain: 0,
    });
    expect(
      f.data.markNotificationsRead.mock.calls.map((call) => call[1]),
    ).toEqual(f.commands);
    expect(f.owner.getSnapshot().rows).toHaveLength(1);
    expect(f.owner.getSnapshot().bulk).toBeNull();
    expect(progress).toEqual(expect.arrayContaining([0, 1, 2, 3]));
    expect(f.records.size).toBe(0);
  } finally {
    f.dispose();
  }
});
it("coalesces the same immutable captured selection and refuses a competing bulk action", async () => {
  const f = fixture(),
    held = deferredAuth<NotificationReadReceipt>();
  try {
    await f.owner.refresh();
    f.data.markNotificationsRead.mockImplementationOnce(
      async () => held.promise,
    );
    const input = structuredClone(f.commands),
      pending = f.owner.markMany(input);
    expect(f.owner.markMany(f.commands)).toBe(pending);
    input[1]!.targets[0]!.expectedVersion = 2;
    await expect(f.owner.markMany(input)).rejects.toMatchObject({
      code: "retry_later",
    });
    held.resolve(f.commit(f.commands[0]!));
    await pending;
    expect(
      f.data.markNotificationsRead.mock.calls.map((call) => call[1]),
    ).toEqual(f.commands);
  } finally {
    f.dispose();
  }
});
it("reserves future targets and request IDs against interleaved single actions", async () => {
  const f = fixture(),
    held = deferredAuth<NotificationReadReceipt>();
  try {
    await f.owner.refresh();
    f.data.markNotificationsRead.mockImplementationOnce(
      async () => held.promise,
    );
    const pending = f.owner.markMany(f.commands);
    await expect(
      f.owner.markRead({ ...f.commands[1]!, requestId: id(2999) }),
    ).rejects.toMatchObject({ code: "retry_later" });
    await expect(
      f.owner.markRead({
        ...f.commands[1]!,
        targets: [{ notificationId: id(507), expectedVersion: 1 }],
      }),
    ).rejects.toMatchObject({ code: "retry_later" });
    held.resolve(f.commit(f.commands[0]!));
    await pending;
    expect(f.data.markNotificationsRead).toHaveBeenCalledTimes(3);
  } finally {
    f.dispose();
  }
});
it.each([
  "duplicate-request",
  "duplicate-target",
  "malformed",
  "missing",
  "stale",
] as const)(
  "rejects %s admission before persisting or sending any batch",
  async (kind) => {
    const f = fixture();
    try {
      await f.owner.refresh();
      const commands = structuredClone(f.commands);
      if (kind === "duplicate-request")
        commands[1]!.requestId = commands[0]!.requestId;
      else if (kind === "duplicate-target")
        commands[1]!.targets = commands[0]!.targets;
      else if (kind === "malformed") commands[1]!.targets = [];
      else if (kind === "missing")
        commands[1]!.targets[0]!.notificationId = id(599);
      else commands[1]!.targets[0]!.expectedVersion = 2;
      await expect(f.owner.markMany(commands)).rejects.toMatchObject({
        code:
          kind === "missing"
            ? "denied"
            : kind === "stale"
              ? "version_conflict"
              : "invalid_input",
      });
      expect(f.journal.put).not.toHaveBeenCalled();
      expect(f.data.markNotificationsRead).not.toHaveBeenCalled();
    } finally {
      f.dispose();
    }
  },
);
it("returns an empty result without adding data or journal effects", async () => {
  const f = fixture();
  try {
    const reads = f.journal.read.mock.calls.length;
    await expect(f.owner.markMany([])).resolves.toEqual({
      items: [],
      succeeded: 0,
      changed: 0,
      failed: 0,
      uncertain: 0,
    });
    expect(f.journal.read).toHaveBeenCalledTimes(reads);
    expect(f.data.readNotificationInbox).not.toHaveBeenCalled();
    expect(f.data.markNotificationsRead).not.toHaveBeenCalled();
  } finally {
    f.dispose();
  }
});
it("preserves ordered mixed outcomes and retries only the original uncertain command explicitly", async () => {
  const f = fixture();
  try {
    await f.owner.refresh();
    f.data.markNotificationsRead.mockImplementation(
      async (_context, command) => {
        if (command.requestId === f.commands[0]!.requestId) {
          f.commit(command);
          throw platformError("transport_outcome_unknown", command.requestId);
        }
        if (command.requestId === f.commands[1]!.requestId)
          throw platformError("version_conflict", command.requestId);
        return f.commit(command);
      },
    );
    const result = await f.owner.markMany(f.commands);
    expect(result).toMatchObject({
      succeeded: 1,
      changed: 1,
      failed: 1,
      uncertain: 1,
    });
    expect(result.items.map((item) => item.status)).toEqual([
      "uncertain",
      "failed",
      "committed",
    ]);
    expect([...f.records.keys()]).toEqual([f.commands[0]!.requestId]);
    f.data.markNotificationsRead.mockImplementation(async (_context, command) =>
      f.commit(command),
    );
    await f.owner.retry(f.commands[0]!.requestId);
    expect(f.records.size).toBe(0);
    expect(f.data.markNotificationsRead.mock.calls[3]![1]).toEqual(
      f.commands[0],
    );
  } finally {
    f.dispose();
  }
});
it("refuses a new bulk action over recovered uncertain targets without automatic replay", async () => {
  const f = fixture();
  try {
    await f.owner.refresh();
    f.records.set(f.commands[1]!.requestId, f.commands[1]!);
    await expect(f.owner.markMany(f.commands)).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(f.data.markNotificationsRead).not.toHaveBeenCalled();
    expect(f.records.size).toBe(1);
  } finally {
    f.dispose();
  }
});
it.each(["unauthenticated", "membership_required"] as const)(
  "stops later batches without dispatch after confirmed %s",
  async (code) => {
    const f = fixture();
    try {
      await f.owner.refresh();
      f.data.markNotificationsRead.mockRejectedValue(platformError(code));
      const result = await f.owner.markMany(f.commands);
      expect(f.data.markNotificationsRead).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({ succeeded: 0, failed: 3, uncertain: 0 });
      expect(
        result.items.map((item) =>
          item.status === "committed" ? null : item.error.code,
        ),
      ).toEqual([code, "cancelled", "cancelled"]);
      expect(f.records.size).toBe(0);
    } finally {
      f.dispose();
    }
  },
);
it("finishes previously admitted intent after view closure without reopening history", async () => {
  const f = fixture(),
    held = deferredAuth<NotificationReadReceipt>();
  try {
    await f.owner.refresh();
    f.data.markNotificationsRead.mockImplementationOnce(
      async () => held.promise,
    );
    const pending = f.owner.markMany(f.commands);
    await vi.waitFor(() =>
      expect(f.data.markNotificationsRead).toHaveBeenCalledTimes(1),
    );
    f.owner.close();
    held.resolve(f.commit(f.commands[0]!));
    const result = await pending;
    expect(result.succeeded).toBe(3);
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "idle",
      inbox: null,
      bulk: null,
    });
    expect(f.data.readNotificationInbox).toHaveBeenCalledTimes(1);
  } finally {
    f.dispose();
  }
});
it("keeps only dispatched uncertainty durable when the lifetime ends during a bulk action", async () => {
  const f = fixture(),
    held = deferredAuth<NotificationReadReceipt>();
  await f.owner.refresh();
  f.data.markNotificationsRead.mockImplementationOnce(async () => held.promise);
  const pending = f.owner.markMany(f.commands);
  await vi.waitFor(() =>
    expect(f.data.markNotificationsRead).toHaveBeenCalledTimes(1),
  );
  f.owner.dispose();
  const result = await pending;
  held.resolve(f.commit(f.commands[0]!));
  expect(result).toMatchObject({ succeeded: 0, failed: 2, uncertain: 1 });
  expect(f.data.markNotificationsRead).toHaveBeenCalledTimes(1);
  expect([...f.records.keys()]).toEqual([f.commands[0]!.requestId]);
  expect(f.owner.getSnapshot()).toMatchObject({
    status: "closed",
    bulk: null,
    pending: [],
  });
  f.dispose();
});
it("stops unstarted batches after disposal from progress publication", async () => {
  const f = fixture();
  await f.owner.refresh();
  f.owner.subscribe(() => {
    if (f.owner.getSnapshot().bulk?.completedBatches === 1) f.owner.dispose();
  });
  const result = await f.owner.markMany(f.commands);
  expect(result).toMatchObject({ succeeded: 1, failed: 2, uncertain: 0 });
  expect(f.data.markNotificationsRead).toHaveBeenCalledTimes(1);
  expect(f.records.size).toBe(0);
  f.dispose();
});
it("preserves a bulk action admitted reentrantly during recovery publication", async () => {
  const f = fixture();
  try {
    await f.owner.refresh();
    f.records.set(id(2999), {
      ...readCommand,
      requestId: id(2999),
      targets: [{ notificationId: id(507), expectedVersion: 1 }],
    });
    let nested: ReturnType<typeof f.owner.markMany> | undefined,
      started = false;
    f.owner.subscribe(() => {
      if (!started && f.owner.getSnapshot().pending.length) {
        started = true;
        nested = f.owner.markMany([f.commands[1]!]);
      }
    });
    await expect(f.owner.markMany([f.commands[0]!])).rejects.toMatchObject({
      code: "retry_later",
    });
    await expect(nested).resolves.toMatchObject({ succeeded: 1 });
    expect(
      f.data.markNotificationsRead.mock.calls.map((call) => call[1]),
    ).toEqual([f.commands[1]]);
  } finally {
    f.dispose();
  }
});
it("continues admitted versions after reconciliation failure without claiming those receipts are current history", async () => {
  const f = fixture();
  try {
    await f.owner.refresh();
    f.data.readNotificationInbox.mockRejectedValue(
      platformError("retry_later"),
    );
    const result = await f.owner.markMany(f.commands);
    expect(result.succeeded).toBe(3);
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "error",
      inbox: null,
      bulk: null,
      refreshRequired: true,
      pending: [],
    });
  } finally {
    f.dispose();
  }
});

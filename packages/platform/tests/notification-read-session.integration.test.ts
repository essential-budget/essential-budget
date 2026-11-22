import { expect, it, vi } from "vitest";
import type {
  NotificationReadReceipt,
  NotificationInboxPage,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createNotificationReadSession } from "../src/notification-read-session.js";
import { deferredAuth } from "./browser-auth-fixture.js";
import {
  notificationFixture,
  notificationId as id,
} from "./notification-inbox-fixture.js";
import {
  notificationReadSessionFixture as fixture,
  readCommand as command,
  readReceipt as receipt,
} from "./notification-read-session-fixture.js";

it("starts with no data effects and retains recovered intent without optimistic acknowledgement", async () => {
  const f = fixture([command]);
  try {
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "idle",
      inbox: null,
      unreadCount: null,
      pending: [{ command, status: "uncertain" }],
    });
    expect(f.data.readNotificationInbox).not.toHaveBeenCalled();
    expect(f.data.markNotificationsRead).not.toHaveBeenCalled();
    await f.owner.refresh();
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "ready",
      unreadCount: 1,
      rows: [{ isRead: false, readPending: false }],
    });
  } finally {
    f.dispose();
  }
});
it("persists exact intent before dispatch and only projects optimistic read display", async () => {
  const f = fixture(),
    held = deferredAuth<NotificationReadReceipt>();
  try {
    await f.owner.refresh();
    f.data.markNotificationsRead.mockImplementation(async () => {
      expect(f.records.get(command.requestId)).toEqual(command);
      return held.promise;
    });
    const pending = f.owner.markRead(command);
    expect(f.owner.getSnapshot()).toMatchObject({
      unreadCount: 0,
      rows: [
        {
          isRead: true,
          readPending: true,
          notification: { version: 1, readAt: null },
        },
      ],
      pending: [{ status: "saving" }],
    });
    f.setCurrent({
      ...notificationFixture(),
      scopeRevision: 18,
      unreadCount: 0,
      items: [
        {
          ...notificationFixture().items[0]!,
          version: 2,
          readAt: receipt.results[0]!.readAt,
        },
      ],
    });
    held.resolve(receipt);
    await expect(pending).resolves.toEqual(receipt);
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "ready",
      unreadCount: 0,
      pending: [],
      inbox: { scopeRevision: 18 },
      rows: [{ readPending: false, notification: { version: 2 } }],
    });
    expect(f.records.size).toBe(0);
  } finally {
    f.dispose();
  }
});
it("captures nested input and coalesces an identical active request", async () => {
  const f = fixture(),
    held = deferredAuth<NotificationReadReceipt>();
  try {
    await f.owner.refresh();
    f.data.markNotificationsRead.mockImplementation(async () => held.promise);
    const input = structuredClone(command),
      pending = f.owner.markRead(input);
    expect(f.owner.markRead(command)).toBe(pending);
    input.targets[0]!.expectedVersion = 9;
    await expect(f.owner.markRead(input)).rejects.toMatchObject({
      code: "invalid_input",
    });
    await vi.waitFor(() =>
      expect(f.data.markNotificationsRead).toHaveBeenCalledTimes(1),
    );
    expect(f.data.markNotificationsRead.mock.calls[0]![1]).toEqual(command);
    held.resolve(receipt);
    await pending;
  } finally {
    f.dispose();
  }
});
it.each(["missing", "stale", "malformed"] as const)(
  "refuses a %s new selection before storage or effects",
  async (kind) => {
    const f = fixture();
    try {
      await f.owner.refresh();
      const input = structuredClone(command);
      if (kind === "missing") input.targets[0]!.notificationId = id(599);
      else if (kind === "stale") input.targets[0]!.expectedVersion = 2;
      else input.targets = [];
      await expect(f.owner.markRead(input)).rejects.toMatchObject({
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
it("rejects overlapping intent while saving and while uncertain", async () => {
  const f = fixture(),
    held = deferredAuth<NotificationReadReceipt>();
  try {
    await f.owner.refresh();
    f.data.markNotificationsRead.mockImplementation(async () => held.promise);
    const pending = expect(f.owner.markRead(command)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    await expect(
      f.owner.markRead({ ...command, requestId: id(2901) }),
    ).rejects.toMatchObject({ code: "retry_later" });
    held.reject(platformError("transport_outcome_unknown"));
    await pending;
    await expect(
      f.owner.markRead({ ...command, requestId: id(2901) }),
    ).rejects.toMatchObject({ code: "retry_later" });
    expect(f.records.size).toBe(1);
  } finally {
    f.dispose();
  }
});
it.each(["denied", "version_conflict"] as const)(
  "retires confirmed %s intent and reconciles current history",
  async (code) => {
    const f = fixture();
    try {
      await f.owner.refresh();
      f.data.markNotificationsRead.mockRejectedValue(platformError(code));
      await expect(f.owner.markRead(command)).rejects.toMatchObject({
        code,
        requestId: command.requestId,
      });
      expect(f.records.size).toBe(0);
      expect(f.owner.getSnapshot()).toMatchObject({
        pending: [],
        unreadCount: 1,
        error: { code },
      });
      expect(f.owner.getSnapshot().conflicts).toHaveLength(
        code === "version_conflict" ? 1 : 0,
      );
      f.owner.dismissConflict(command.requestId);
      expect(f.owner.getSnapshot().conflicts).toEqual([]);
    } finally {
      f.dispose();
    }
  },
);
it("retains uncertain intent and a typed retry refusal without inferring a failed original commit", async () => {
  const f = fixture([command]);
  try {
    await f.owner.refresh();
    f.data.markNotificationsRead.mockRejectedValue(
      platformError("unauthenticated"),
    );
    await expect(f.owner.markRead(command)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(f.data.markNotificationsRead).not.toHaveBeenCalled();
    await expect(f.owner.retry(command.requestId)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(f.owner.getSnapshot()).toMatchObject({
      pending: [
        { status: "uncertain", retryError: { code: "unauthenticated" } },
      ],
    });
    expect(f.records.size).toBe(1);
  } finally {
    f.dispose();
  }
});
it("retries only original intent and trusts current history over an older committed receipt", async () => {
  const f = fixture([command]);
  try {
    const later = {
      ...notificationFixture(),
      scopeRevision: 21,
      items: [{ ...notificationFixture().items[0]!, version: 3 }],
    };
    f.setCurrent(later);
    await f.owner.refresh();
    f.data.markNotificationsRead.mockResolvedValue(receipt);
    await expect(f.owner.retry(command.requestId)).resolves.toEqual(receipt);
    expect(f.data.markNotificationsRead.mock.calls[0]![1]).toEqual(command);
    expect(f.owner.getSnapshot()).toMatchObject({
      inbox: { scopeRevision: 21 },
      rows: [{ isRead: false, notification: { version: 3, readAt: null } }],
      pending: [],
    });
  } finally {
    f.dispose();
  }
});
it("keeps malformed committed receipts uncertain", async () => {
  const f = fixture();
  try {
    await f.owner.refresh();
    f.data.markNotificationsRead.mockResolvedValue({
      ...receipt,
      actorId: id(2),
    });
    await expect(f.owner.markRead(command)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    expect(f.records.get(command.requestId)).toEqual(command);
    expect(f.owner.getSnapshot().pending[0]!.status).toBe("uncertain");
  } finally {
    f.dispose();
  }
});
it("preserves success when reconciliation fails and refuses history below the receipt revision", async () => {
  const f = fixture();
  try {
    await f.owner.refresh();
    f.data.markNotificationsRead.mockResolvedValue(receipt);
    await expect(f.owner.markRead(command)).resolves.toEqual(receipt);
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "error",
      inbox: null,
      refreshRequired: true,
      refreshError: { code: "retry_later" },
      pending: [],
    });
    await expect(f.owner.refresh()).rejects.toMatchObject({
      code: "retry_later",
    });
    f.setCurrent({ ...notificationFixture(), scopeRevision: 18 });
    await f.owner.refresh();
    expect(f.owner.getSnapshot().status).toBe("ready");
  } finally {
    f.dispose();
  }
});
it("records cleanup failure without replacing a committed acknowledgement", async () => {
  const f = fixture();
  try {
    await f.owner.refresh();
    f.journal.remove.mockImplementation(() => {
      throw new Error("Synthetic cleanup refusal");
    });
    await expect(f.owner.markRead(command)).resolves.toEqual(receipt);
    expect(f.owner.getSnapshot()).toMatchObject({
      pending: [],
      recoveryError: true,
    });
    expect(f.records.size).toBe(1);
    f.journal.remove.mockImplementation((requestId) => {
      f.records.delete(requestId);
    });
    f.owner.recover();
    expect(f.owner.getSnapshot().recoveryError).toBe(false);
    expect(f.records.size).toBe(0);
  } finally {
    f.dispose();
  }
});
it.each(["read", "put"] as const)(
  "prevents a write after journal %s failure",
  async (kind) => {
    const f = fixture();
    try {
      await f.owner.refresh();
      f.journal[kind].mockImplementation(() => {
        throw new Error("Synthetic storage refusal");
      });
      await expect(f.owner.markRead(command)).rejects.toMatchObject({
        code: "retry_later",
      });
      expect(f.owner.getSnapshot().recoveryError).toBe(true);
      expect(f.data.markNotificationsRead).not.toHaveBeenCalled();
    } finally {
      f.dispose();
    }
  },
);
it("refuses conflicting recovered content atomically and preserves original records", async () => {
  const f = fixture([command]);
  try {
    f.journal.read.mockReturnValue([
      command,
      { ...command, targets: [{ ...command.targets[0]!, expectedVersion: 2 }] },
    ]);
    f.owner.recover();
    expect(f.owner.getSnapshot()).toMatchObject({
      recoveryError: true,
      pending: [{ command }],
    });
    expect(f.records.get(command.requestId)).toEqual(command);
  } finally {
    f.dispose();
  }
});
it("close keeps recovery alive and prevents a late acknowledgement from reopening private history", async () => {
  const f = fixture(),
    held = deferredAuth<NotificationReadReceipt>();
  try {
    await f.owner.refresh();
    f.data.markNotificationsRead.mockImplementation(async () => held.promise);
    const pending = f.owner.markRead(command);
    await vi.waitFor(() =>
      expect(f.data.markNotificationsRead).toHaveBeenCalledTimes(1),
    );
    f.owner.close();
    held.resolve(receipt);
    await expect(pending).resolves.toEqual(receipt);
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "idle",
      inbox: null,
      pending: [],
    });
    expect(f.data.readNotificationInbox).toHaveBeenCalledTimes(1);
    f.setCurrent({ ...notificationFixture(), scopeRevision: 18 });
    await f.owner.refresh();
    expect(f.owner.getSnapshot().status).toBe("ready");
  } finally {
    f.dispose();
  }
});
it.each(["dispose", "parent"] as const)(
  "retires %s lifetime without deleting an uncertain durable request",
  async (kind) => {
    const f = fixture(),
      held = deferredAuth<NotificationReadReceipt>();
    await f.owner.refresh();
    f.data.markNotificationsRead.mockImplementation(async () => held.promise);
    const pending = expect(f.owner.markRead(command)).rejects.toMatchObject({
      code: "transport_outcome_unknown",
    });
    await vi.waitFor(() =>
      expect(f.data.markNotificationsRead).toHaveBeenCalledTimes(1),
    );
    if (kind === "dispose") f.owner.dispose();
    else f.lifetime.abort();
    await pending;
    held.resolve(receipt);
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "closed",
      inbox: null,
      pending: [],
    });
    expect(f.records.get(command.requestId)).toEqual(command);
    expect(
      f.data.markNotificationsRead.mock.calls[0]![2]!.signal!.aborted,
    ).toBe(true);
    await expect(f.owner.refresh()).rejects.toMatchObject({
      code: "cancelled",
    });
    await expect(f.owner.retry(command.requestId)).rejects.toMatchObject({
      code: "cancelled",
    });
    f.dispose();
  },
);
it("withdraws view and leaves durable uncertainty on disposal during optimistic publication", async () => {
  const f = fixture();
  await f.owner.refresh();
  f.owner.subscribe(() => {
    if (
      f.owner.getSnapshot().pending.some((entry) => entry.status === "saving")
    )
      f.owner.dispose();
  });
  await expect(f.owner.markRead(command)).rejects.toMatchObject({
    code: "cancelled",
  });
  expect(f.data.markNotificationsRead).not.toHaveBeenCalled();
  expect(f.records.get(command.requestId)).toEqual(command);
  expect(f.owner.getSnapshot().status).toBe("closed");
  f.dispose();
});
it.each(["read", "put", "remove"] as const)(
  "preserves disposal reentered from journal %s",
  async (kind) => {
    const f = fixture();
    await f.owner.refresh();
    if (kind === "read")
      f.journal.read.mockImplementation(() => {
        f.owner.dispose();
        return [command];
      });
    else if (kind === "put")
      f.journal.put.mockImplementation((value) => {
        f.records.set(value.requestId, value);
        f.owner.dispose();
      });
    else
      f.journal.remove.mockImplementation((requestId) => {
        f.records.delete(requestId);
        f.owner.dispose();
      });
    if (kind === "remove")
      await expect(f.owner.markRead(command)).resolves.toEqual(receipt);
    else
      await expect(f.owner.markRead(command)).rejects.toMatchObject({
        code: "cancelled",
      });
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "closed",
      inbox: null,
      pending: [],
    });
    f.dispose();
  },
);
it("refuses reentrant journal admission without sending a duplicate mutation", async () => {
  const f = fixture();
  try {
    await f.owner.refresh();
    let nested: Promise<unknown> | undefined;
    f.journal.put.mockImplementation((value) => {
      nested = f.owner.markRead(value).catch((failure: unknown) => failure);
      f.records.set(value.requestId, value);
    });
    await f.owner.markRead(command);
    await expect(nested).resolves.toMatchObject({ code: "retry_later" });
    expect(f.data.markNotificationsRead).toHaveBeenCalledTimes(1);
  } finally {
    f.dispose();
  }
});
it("captures context, journal, data, scheduler and parent lifetime before replacements", async () => {
  const f = fixture(),
    read = f.data.readNotificationInbox,
    write = f.data.markNotificationsRead,
    put = f.journal.put;
  try {
    f.options.context.userId = id(2);
    f.options.lifetime = new AbortController().signal;
    f.options.data = {
      readNotificationInbox: vi.fn(),
      markNotificationsRead: vi.fn(),
    };
    f.options.journal = { read: vi.fn(), put: vi.fn(), remove: vi.fn() };
    f.readBatches.run = vi.fn(async () => {
      throw new Error("Replacement scheduler");
    });
    await f.owner.refresh();
    await f.owner.markRead(command);
    expect(read.mock.calls[0]![0].userId).toBe(id(1));
    expect(write).toHaveBeenCalledTimes(1);
    expect(put).toHaveBeenCalledTimes(1);
    f.lifetime.abort();
    expect(f.owner.getSnapshot().status).toBe("closed");
  } finally {
    f.dispose();
  }
});
it("supports explicit pagination, coalesced reads and restart after continuation failure", async () => {
  const f = fixture();
  try {
    const first = {
      ...notificationFixture(),
      totalCount: 2,
      unreadCount: 2,
      nextAfter: {
        id: id(501),
        createdAt: notificationFixture().items[0]!.createdAt,
      },
    };
    const next = {
      ...first,
      after: first.nextAfter,
      nextAfter: null,
      items: [{ ...first.items[0]!, id: id(502) }],
    };
    f.data.readNotificationInbox
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(next);
    const reading = f.owner.refresh();
    expect(f.owner.refresh()).toBe(reading);
    await reading;
    const more = f.owner.loadMore();
    expect(f.owner.loadMore()).toBe(more);
    await more;
    expect(f.owner.getSnapshot().rows).toHaveLength(2);
    await f.owner.loadMore();
    expect(f.data.readNotificationInbox).toHaveBeenCalledTimes(2);
    f.data.readNotificationInbox
      .mockResolvedValueOnce(first)
      .mockRejectedValueOnce(platformError("version_conflict"));
    await f.owner.refresh();
    await expect(f.owner.loadMore()).rejects.toMatchObject({
      code: "version_conflict",
    });
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "error",
      inbox: null,
    });
    await f.owner.refresh();
    expect(f.owner.getSnapshot().status).toBe("ready");
  } finally {
    f.dispose();
  }
});
it("cancels a continuation before starting an explicit refresh", async () => {
  const f = fixture(),
    held = deferredAuth<NotificationInboxPage>();
  try {
    const first = {
      ...notificationFixture(),
      totalCount: 2,
      unreadCount: 2,
      nextAfter: {
        id: id(501),
        createdAt: notificationFixture().items[0]!.createdAt,
      },
    };
    f.data.readNotificationInbox
      .mockResolvedValueOnce(first)
      .mockImplementationOnce(async () => held.promise)
      .mockResolvedValueOnce(notificationFixture());
    await f.owner.refresh();
    const old = expect(f.owner.loadMore()).rejects.toMatchObject({
      code: "cancelled",
    });
    await vi.waitFor(() =>
      expect(f.data.readNotificationInbox).toHaveBeenCalledTimes(2),
    );
    await f.owner.refresh();
    await old;
    held.resolve(first);
    expect(f.owner.getSnapshot().rows).toHaveLength(1);
  } finally {
    f.dispose();
  }
});
it.each(["close", "invalidate", "dispose"] as const)(
  "preserves %s during a ready subscriber callback",
  async (kind) => {
    const f = fixture();
    try {
      f.owner.subscribe(() => {
        if (f.owner.getSnapshot().status === "ready") {
          if (kind === "invalidate")
            f.owner.invalidate(platformError("denied"));
          else f.owner[kind]();
        }
      });
      await expect(f.owner.refresh()).rejects.toMatchObject({
        code: "cancelled",
      });
      expect(f.owner.getSnapshot()).toMatchObject({
        status:
          kind === "close"
            ? "idle"
            : kind === "invalidate"
              ? "denied"
              : "closed",
        inbox: null,
      });
    } finally {
      f.dispose();
    }
  },
);
it("retains a higher minimum revision requested synchronously by a subscriber", async () => {
  const f = fixture();
  try {
    f.owner.subscribe(() => {
      if (f.owner.getSnapshot().status === "ready")
        void f.owner.refresh(18).catch(() => {});
    });
    await expect(f.owner.refresh()).rejects.toMatchObject({
      code: "retry_later",
    });
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "error",
      inbox: null,
    });
  } finally {
    f.dispose();
  }
});
it("starts closed for an aborted parent and refuses unsupported or invalid actions", async () => {
  const f = fixture([], true);
  expect(f.journal.read).not.toHaveBeenCalled();
  expect(f.owner.getSnapshot().status).toBe("closed");
  expect(() =>
    createNotificationReadSession({
      ...f.options,
      context: { ...f.context, mode: "local" },
    }),
  ).toThrow();
  f.dispose();
  const active = fixture();
  try {
    await expect(active.owner.refresh(-1)).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(active.owner.loadMore()).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(active.owner.retry("invalid")).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(active.owner.retry(id(2999))).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(() => active.owner.dismissConflict("invalid")).toThrow();
  } finally {
    active.dispose();
  }
});

it.each(["close", "invalidate", "refresh"] as const)(
  "preserves disposal from an abort callback during %s",
  async (kind) => {
    const f = fixture(),
      held = deferredAuth<NotificationInboxPage>();
    try {
      const first = {
        ...notificationFixture(),
        totalCount: 2,
        unreadCount: 2,
        nextAfter: {
          id: id(501),
          createdAt: notificationFixture().items[0]!.createdAt,
        },
      };
      f.data.readNotificationInbox
        .mockResolvedValueOnce(first)
        .mockImplementationOnce(async (_context, _request, options) => {
          options!.signal!.addEventListener("abort", () => f.owner.dispose(), {
            once: true,
          });
          return held.promise;
        });
      await f.owner.refresh();
      const previous = expect(f.owner.loadMore()).rejects.toMatchObject({
        code: "cancelled",
      });
      await vi.waitFor(() =>
        expect(f.data.readNotificationInbox).toHaveBeenCalledTimes(2),
      );
      if (kind === "refresh")
        await expect(f.owner.refresh()).rejects.toMatchObject({
          code: "cancelled",
        });
      else if (kind === "invalidate")
        f.owner.invalidate(platformError("denied"));
      else f.owner.close();
      await previous;
      held.resolve(first);
      expect(f.owner.getSnapshot()).toMatchObject({
        status: "closed",
        inbox: null,
        rows: [],
      });
      expect(f.data.readNotificationInbox).toHaveBeenCalledTimes(2);
    } finally {
      f.dispose();
    }
  },
);
it.each(["close", "invalidate"] as const)(
  "preserves a newer refresh started from a %s abort callback",
  async (kind) => {
    const f = fixture(),
      held = deferredAuth<NotificationInboxPage>();
    try {
      let replacement: Promise<unknown> | undefined;
      const first = {
        ...notificationFixture(),
        totalCount: 2,
        unreadCount: 2,
        nextAfter: {
          id: id(501),
          createdAt: notificationFixture().items[0]!.createdAt,
        },
      };
      f.data.readNotificationInbox
        .mockResolvedValueOnce(first)
        .mockImplementationOnce(async (_context, _request, options) => {
          options!.signal!.addEventListener(
            "abort",
            () => {
              replacement = f.owner.refresh();
            },
            { once: true },
          );
          return held.promise;
        })
        .mockResolvedValueOnce(notificationFixture());
      await f.owner.refresh();
      const previous = expect(f.owner.loadMore()).rejects.toMatchObject({
        code: "cancelled",
      });
      await vi.waitFor(() =>
        expect(f.data.readNotificationInbox).toHaveBeenCalledTimes(2),
      );
      if (kind === "close") f.owner.close();
      else f.owner.invalidate(platformError("denied"));
      await previous;
      await replacement;
      held.resolve(first);
      expect(f.owner.getSnapshot()).toMatchObject({
        status: "ready",
        unreadCount: 1,
      });
      expect(f.data.readNotificationInbox).toHaveBeenCalledTimes(3);
    } finally {
      f.dispose();
    }
  },
);
it("serializes disjoint writes without claiming ready history between their receipts", async () => {
  const f = fixture(),
    first = deferredAuth<NotificationReadReceipt>(),
    second = deferredAuth<NotificationReadReceipt>();
  try {
    const page = notificationFixture(),
      other = { ...page.items[0]!, id: id(503) };
    f.setCurrent({
      ...page,
      totalCount: 2,
      unreadCount: 2,
      items: [page.items[0]!, other],
    });
    await f.owner.refresh();
    f.data.markNotificationsRead
      .mockImplementationOnce(async () => first.promise)
      .mockImplementationOnce(async () => second.promise);
    const one = f.owner.markRead(command),
      otherCommand = {
        ...command,
        requestId: id(2901),
        targets: [{ notificationId: id(503), expectedVersion: 1 }],
      },
      two = f.owner.markRead(otherCommand);
    // Observe cleanup cancellation if an earlier assertion fails.
    void two.catch(() => {});
    await vi.waitFor(() =>
      expect(f.data.markNotificationsRead).toHaveBeenCalledTimes(1),
    );
    first.resolve(receipt);
    await one;
    await vi.waitFor(() =>
      expect(f.data.markNotificationsRead).toHaveBeenCalledTimes(2),
    );
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "loading",
      inbox: null,
      pending: [{ command: otherCommand, status: "saving" }],
    });
    f.setCurrent({
      ...page,
      totalCount: 2,
      unreadCount: 0,
      scopeRevision: 19,
      items: [page.items[0]!, other].map((row) => ({
        ...row,
        version: 2,
        readAt: receipt.results[0]!.readAt,
      })),
    });
    second.resolve({
      ...receipt,
      requestId: otherCommand.requestId,
      scopeRevision: 19,
      results: [{ ...receipt.results[0]!, notificationId: id(503) }],
    });
    await two;
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "ready",
      unreadCount: 0,
      pending: [],
      inbox: { scopeRevision: 19 },
    });
    expect(f.records.size).toBe(0);
  } finally {
    second.resolve({
      ...receipt,
      requestId: id(2901),
      scopeRevision: 19,
      results: [{ ...receipt.results[0]!, notificationId: id(503) }],
    });
    f.dispose();
  }
});

it("keeps a closed view closed after a refused continuation and later acknowledgement", async () => {
  const f = fixture(),
    held = deferredAuth<NotificationReadReceipt>();
  try {
    await f.owner.refresh();
    f.data.markNotificationsRead.mockImplementation(async () => held.promise);
    const pending = f.owner.markRead(command);
    await vi.waitFor(() =>
      expect(f.data.markNotificationsRead).toHaveBeenCalledTimes(1),
    );
    f.owner.close();
    await expect(f.owner.loadMore()).rejects.toMatchObject({
      code: "retry_later",
    });
    const page = notificationFixture();
    f.setCurrent({
      ...page,
      scopeRevision: 18,
      unreadCount: 0,
      items: [
        { ...page.items[0]!, version: 2, readAt: receipt.results[0]!.readAt },
      ],
    });
    held.resolve(receipt);
    await pending;
    expect(f.owner.getSnapshot()).toMatchObject({
      status: "idle",
      inbox: null,
    });
    expect(f.data.readNotificationInbox).toHaveBeenCalledTimes(1);
  } finally {
    f.dispose();
  }
});

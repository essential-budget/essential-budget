import { vi } from "vitest";
import type {
  NotificationInboxPage,
  NotificationReadCommand,
  SessionContext,
} from "@essential-budget/core";
import type { DataAdapter } from "../src/data-adapter.js";
import { createNotificationReadSession } from "../src/notification-read-session.js";
import { createReadBatches } from "../src/read-batches.js";
import {
  notificationFixture,
  notificationId as id,
  notificationStamp,
} from "./notification-inbox-fixture.js";
import {
  notificationReadCommand,
  notificationReadReceipt,
} from "./notification-read-fixture.js";

export const readCommand = {
  ...notificationReadCommand,
  targets: [notificationReadCommand.targets[0]!],
};
export const readReceipt = {
  ...notificationReadReceipt,
  results: [notificationReadReceipt.results[0]!],
};
export function notificationReadSessionFixture(
  recovered: readonly NotificationReadCommand[] = [],
  aborted = false,
) {
  const records = new Map(
    recovered.map((command) => [command.requestId, structuredClone(command)]),
  );
  const journal = {
    read: vi.fn(() =>
      [...records.values()].map((command) => structuredClone(command)),
    ),
    put: vi.fn((command: NotificationReadCommand) => {
      records.set(command.requestId, structuredClone(command));
    }),
    remove: vi.fn((requestId: string) => {
      records.delete(requestId);
    }),
  };
  let current = notificationFixture();
  const context: SessionContext = {
    connectionId: id(90),
    generation: 1,
    mode: "hosted",
    instanceId: id(91),
    userId: id(1),
  };
  const lifetime = new AbortController();
  if (aborted) lifetime.abort();
  const data = {
    readNotificationInbox: vi.fn<DataAdapter["readNotificationInbox"]>(
      async () => current,
    ),
    markNotificationsRead: vi.fn<DataAdapter["markNotificationsRead"]>(
      async () => {
        current = {
          ...current,
          scopeRevision: 18,
          unreadCount: 0,
          items: current.items.map((item) => ({
            ...item,
            version: 2,
            readAt: notificationStamp,
          })),
        };
        return readReceipt;
      },
    ),
  };
  const readBatches = createReadBatches();
  const options = {
    context,
    lifetime: lifetime.signal,
    data,
    journal,
    readBatches,
  };
  const owner = createNotificationReadSession(options);
  return {
    owner,
    options,
    context,
    lifetime,
    data,
    journal,
    records,
    readBatches,
    setCurrent(value: NotificationInboxPage) {
      current = value;
    },
    getCurrent: () => current,
    dispose() {
      owner.dispose();
      lifetime.abort();
    },
  };
}

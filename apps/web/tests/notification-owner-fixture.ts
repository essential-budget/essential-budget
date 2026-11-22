import { vi } from "vitest";
import {
  createPersonalNotificationsSession,
  notificationInboxRequestSchema,
  platformError,
  type DataAdapter,
  type NotificationInboxItem,
  type NotificationReadCommand,
  type NotificationReadReceipt,
} from "@essential-budget/platform";
import { personalSharingFixture } from "./sharing-fixture.js";
import {
  notificationId as id,
  notificationItem,
  notificationStamp,
} from "./notification-fixture.js";

/** Real public owner with deterministic storage and current-page/receipt ports. */
export function notificationOwnerFixture(count = 1) {
  const sharing = personalSharingFixture();
  let rows: NotificationInboxItem[] = Array.from(
    { length: count },
    (_, index) => ({
      ...notificationItem({
        kind: "system",
        parameters: { version: 1, title: `Synthetic notice ${index + 1}` },
      }),
      id: id(501 + index),
    }),
  );
  let revision = 0;
  const receipts = new Map<string, NotificationReadReceipt>();
  function commit(command: NotificationReadCommand) {
    const retained = receipts.get(command.requestId);
    if (retained) return retained;
    for (const target of command.targets) {
      if (
        !rows.some(
          (row) =>
            row.id === target.notificationId &&
            row.version === target.expectedVersion,
        )
      )
        throw platformError("version_conflict");
    }
    const results = command.targets.map((target) => {
      const row = rows.find((row) => row.id === target.notificationId)!;
      return {
        notificationId: row.id,
        readAt: row.readAt ?? notificationStamp,
        version: row.version + (row.readAt === null ? 1 : 0),
        changed: row.readAt === null,
      };
    });
    rows = rows.map((row) => {
      const result = results.find((result) => result.notificationId === row.id);
      return result
        ? { ...row, readAt: result.readAt, version: result.version }
        : row;
    });
    revision += 1;
    const receipt: NotificationReadReceipt = {
      command: command.command,
      requestId: command.requestId,
      actorId: id(1),
      scopeRevision: revision,
      changedCount: results.filter((result) => result.changed).length,
      results,
    };
    receipts.set(command.requestId, receipt);
    return receipt;
  }
  const data = {
    readNotificationInbox: vi.fn<DataAdapter["readNotificationInbox"]>(
      async (_context, raw) => {
        const request = notificationInboxRequestSchema.parse(raw);
        if (
          request.expectedScopeRevision !== null &&
          request.expectedScopeRevision !== revision
        )
          throw platformError("version_conflict");
        const start =
          request.after === null
            ? 0
            : rows.findIndex((row) => row.id === request.after?.id) + 1;
        const items = rows.slice(start, start + 100),
          last = items.at(-1);
        return {
          actorId: id(1),
          scopeRevision: revision,
          after: request.after,
          nextAfter:
            start + items.length < rows.length && last
              ? { id: last.id, createdAt: last.createdAt }
              : null,
          totalCount: rows.length,
          unreadCount: rows.filter((row) => row.readAt === null).length,
          items,
        };
      },
    ),
    markNotificationsRead: vi.fn<DataAdapter["markNotificationsRead"]>(
      async (_context, command) => commit(command),
    ),
  };
  const lifetime = new AbortController();
  const invalidated = vi.fn();
  const options = {
    context: sharing.context,
    lifetime: lifetime.signal,
    projectReference: "a".repeat(20),
    storage: sharing.storage,
    data,
    readBatches: { run: <T>(read: () => Promise<T>) => read() },
    invalidated,
  };
  const owner = createPersonalNotificationsSession(options);
  return {
    owner,
    data,
    options,
    sharing,
    commit,
    invalidated,
    getRows: () => rows,
    setRows(value: NotificationInboxItem[]) {
      rows = value;
      revision += 1;
    },
    dispose() {
      owner.dispose();
      lifetime.abort();
      sharing.dispose();
    },
  };
}

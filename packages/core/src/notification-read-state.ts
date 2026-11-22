import { z } from "zod";
import { countSchema } from "./primitives.js";
import { parseFrozenOccurrenceValue } from "./budget-occurrence-state.js";
import { notificationInboxItemSchema } from "./notification-inbox.js";
import type { NotificationInboxSnapshot } from "./notification-inbox-snapshot.js";
import {
  notificationReadCommandSchema,
  type NotificationReadCommand,
} from "./notification-read.js";

/** Only currently observed versions can admit a new personal acknowledgement. */
export function notificationReadSelectionError(
  inbox: NotificationInboxSnapshot | null,
  input: NotificationReadCommand,
): "denied" | "version_conflict" | null {
  const command = notificationReadCommandSchema.parse(input);
  if (!inbox) return "denied";
  const rows = new Map(inbox.items.map((row) => [row.id, row]));
  if (command.targets.some((target) => !rows.has(target.notificationId)))
    return "denied";
  if (
    command.targets.some(
      (target) =>
        rows.get(target.notificationId)!.version !== target.expectedVersion,
    )
  )
    return "version_conflict";
  return null;
}

/** Presentation does not invent committed read timestamps, versions or personal revisions. */
export function optimisticNotificationReads(
  inbox: NotificationInboxSnapshot,
  pending: readonly NotificationReadCommand[],
) {
  const unreadCount = countSchema.parse(inbox.unreadCount);
  const commands = pending.map((command) =>
    notificationReadCommandSchema.parse(command),
  );
  const items = parseFrozenOccurrenceValue(
    z.array(notificationInboxItemSchema),
    inbox.items,
  );
  let acknowledged = 0;
  const rows = items.map((notification) => {
    const readPending = commands.some((command) =>
      command.targets.some(
        (target) =>
          target.notificationId === notification.id &&
          target.expectedVersion === notification.version,
      ),
    );
    if (readPending && notification.readAt === null) acknowledged += 1;
    return Object.freeze({
      notification,
      readPending,
      isRead: notification.readAt !== null || readPending,
    });
  });
  return Object.freeze({
    rows: Object.freeze(rows),
    unreadCount: countSchema.parse(unreadCount - acknowledged),
  });
}

import { z } from "zod";
import { parseFrozenOccurrenceValue } from "./budget-occurrence-state.js";
import { DomainError, uuidSchema } from "./primitives.js";
import {
  advanceNotificationInboxPage,
  notificationInboxPageSchema,
  type NotificationInboxItem,
  type NotificationInboxRequest,
} from "./notification-inbox.js";
import type { ReadPageProgress } from "./read-page-progress.js";

const pagesSchema = z.array(notificationInboxPageSchema).min(1);

/** A partial or complete history preserves one recipient, revision and exact traversal. */
export function assembleNotificationInboxPages(
  input: unknown,
  actorInput: unknown,
) {
  const actor = uuidSchema.parse(actorInput);
  const pages = parseFrozenOccurrenceValue(pagesSchema, input);
  const first = pages[0]!;
  const seen = new Set<string>();
  const items: NotificationInboxItem[] = [];
  let request: NotificationInboxRequest | null = {
    after: null,
    expectedScopeRevision: null,
  };
  let progress: ReadPageProgress = { received: 0, totalCount: null };
  for (const page of pages) {
    if (request === null || page.unreadCount !== first.unreadCount)
      throw new DomainError("invalid_input");
    const next = advanceNotificationInboxPage(request, page, actor, progress);
    for (const row of page.items) {
      if (seen.has(row.id)) throw new DomainError("invalid_input");
      seen.add(row.id);
      items.push(row);
    }
    request = next.next;
    progress = next.progress;
  }
  const unread = items.filter((row) => row.readAt === null).length;
  if (
    unread > first.unreadCount ||
    items.length - unread > first.totalCount - first.unreadCount
  )
    throw new DomainError("invalid_input");
  return Object.freeze({
    actorId: first.actorId,
    scopeRevision: first.scopeRevision,
    totalCount: first.totalCount,
    unreadCount: first.unreadCount,
    items: Object.freeze(items),
    nextAfter: pages.at(-1)!.nextAfter,
  });
}
export type NotificationInboxSnapshot = ReturnType<
  typeof assembleNotificationInboxPages
>;

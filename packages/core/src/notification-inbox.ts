import { z } from "zod";
import { notificationNoticeSchema } from "./notification-notice.js";
import {
  notificationDigestSchema,
  requireNotificationDigest,
} from "./notification-digest.js";
import { systemNotificationSchema } from "./notification-system.js";
import {
  countSchema,
  DomainError,
  instantSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";
import {
  advanceReadPageProgress,
  type ReadPageProgress,
} from "./read-page-progress.js";

const digest = notificationDigestSchema.refine((value) => {
  try {
    requireNotificationDigest(value);
    return true;
  } catch {
    return false;
  }
});
export const notificationContentSchema = z.union([
  notificationNoticeSchema,
  z.strictObject({ kind: z.literal("bill-due-digest"), parameters: digest }),
  z.strictObject({
    kind: z.literal("system"),
    parameters: systemNotificationSchema,
  }),
]);

/** Stored history is personal. Neither live nor historical IDs grant resource access. */
export const notificationInboxItemSchema = z
  .strictObject({
    id: uuidSchema,
    content: notificationContentSchema,
    budgetId: uuidSchema.nullable(),
    historicalBudgetId: uuidSchema.nullable(),
    invitationId: uuidSchema.nullable(),
    historicalInvitationId: uuidSchema.nullable(),
    readAt: instantSchema.nullable(),
    actionedAt: instantSchema.nullable(),
    response: z.enum(["accepted", "declined", "declined_blocked"]).nullable(),
    createdAt: instantSchema,
    updatedAt: instantSchema,
    version: versionSchema,
  })
  .refine(
    (row) =>
      (row.budgetId === null || row.historicalBudgetId === null) &&
      (row.invitationId === null || row.historicalInvitationId === null) &&
      (row.response === null ||
        (row.actionedAt !== null &&
          (row.content.kind === "budget-invite" ||
            row.content.kind === "instance-invite"))),
  );
export type NotificationInboxItem = z.infer<typeof notificationInboxItemSchema>;

export const notificationInboxCursorSchema = z.strictObject({
  createdAt: instantSchema,
  id: uuidSchema,
});
type Cursor = z.infer<typeof notificationInboxCursorSchema>;
export const notificationInboxRequestSchema = z
  .strictObject({
    after: notificationInboxCursorSchema.nullable(),
    expectedScopeRevision: countSchema.nullable(),
  })
  .refine(
    (value) => value.after === null || value.expectedScopeRevision !== null,
  );
export type NotificationInboxRequest = z.infer<
  typeof notificationInboxRequestSchema
>;

function sameCursor(left: Cursor | null, right: Cursor | null): boolean {
  return left === null
    ? right === null
    : right !== null &&
        left.id === right.id &&
        left.createdAt === right.createdAt;
}

export const notificationInboxPageSchema = z
  .strictObject({
    actorId: uuidSchema,
    scopeRevision: countSchema,
    after: notificationInboxCursorSchema.nullable(),
    nextAfter: notificationInboxCursorSchema.nullable(),
    totalCount: countSchema,
    unreadCount: countSchema,
    items: z.array(notificationInboxItemSchema).max(100),
  })
  .refine((page) => {
    const seen = new Set(page.after === null ? [] : [page.after.id]);
    let previous = page.after;
    for (const row of page.items) {
      if (
        seen.has(row.id) ||
        (previous !== null &&
          (row.createdAt > previous.createdAt ||
            (row.createdAt === previous.createdAt && row.id <= previous.id)))
      )
        return false;
      seen.add(row.id);
      previous = row;
    }
    return true;
  })
  .refine(
    (page) =>
      page.items.length <= page.totalCount &&
      page.unreadCount <= page.totalCount &&
      page.items.filter((row) => row.readAt === null).length <=
        page.unreadCount,
  )
  .refine(
    (page) =>
      page.nextAfter === null ||
      (page.items.length > 0 &&
        page.items.length < page.totalCount &&
        sameCursor(page.nextAfter, page.items.at(-1)!)),
  );
export type NotificationInboxPage = z.infer<typeof notificationInboxPageSchema>;

/** Bind a response to the authenticated actor, original cursor and observed revision. */
export function matchesNotificationInboxPage(
  requestInput: unknown,
  pageInput: unknown,
  actorInput: unknown,
): boolean {
  const request = notificationInboxRequestSchema.safeParse(requestInput),
    page = notificationInboxPageSchema.safeParse(pageInput),
    actor = uuidSchema.safeParse(actorInput);
  return (
    request.success &&
    page.success &&
    actor.success &&
    page.data.actorId === actor.data &&
    sameCursor(request.data.after, page.data.after) &&
    (request.data.expectedScopeRevision === null ||
      request.data.expectedScopeRevision === page.data.scopeRevision)
  );
}

/** Exact progress bounds traversal without imposing a total history quota. */
export function advanceNotificationInboxPage(
  requestInput: unknown,
  pageInput: unknown,
  actorInput: unknown,
  input: ReadPageProgress,
) {
  if (!matchesNotificationInboxPage(requestInput, pageInput, actorInput))
    throw new DomainError("invalid_input");
  const page = notificationInboxPageSchema.parse(pageInput);
  return {
    progress: advanceReadPageProgress(
      {
        ...page,
        afterId: page.after?.id ?? null,
        nextAfterId: page.nextAfter?.id ?? null,
      },
      input,
    ),
    next:
      page.nextAfter === null
        ? null
        : {
            after: page.nextAfter,
            expectedScopeRevision: page.scopeRevision,
          },
  };
}

import { z } from "zod";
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

/** Stored lifecycle is evidence, never proof that a copied link can still admit a member. */
export const instanceInvitationItemSchema = z
  .strictObject({
    id: uuidSchema,
    createdBy: uuidSchema,
    createdAt: instantSchema,
    expiresAt: instantSchema,
    acceptedAt: instantSchema.nullable(),
    revokedAt: instantSchema.nullable(),
    declinedAt: instantSchema.nullable(),
    version: versionSchema,
  })
  .refine((row) => row.expiresAt > row.createdAt)
  .refine(
    (row) =>
      [row.acceptedAt, row.revokedAt, row.declinedAt].filter(
        (value) => value !== null,
      ).length <= 1,
  );
export type InstanceInvitationItem = z.infer<
  typeof instanceInvitationItemSchema
>;

export const instanceInvitationsCursorSchema = z.strictObject({
  createdAt: instantSchema,
  id: uuidSchema,
});
type Cursor = z.infer<typeof instanceInvitationsCursorSchema>;
export const instanceInvitationsRequestSchema = z
  .strictObject({
    after: instanceInvitationsCursorSchema.nullable(),
    expectedScopeRevision: countSchema.nullable(),
  })
  .refine(
    (value) => value.after === null || value.expectedScopeRevision !== null,
  );
export type InstanceInvitationsRequest = z.infer<
  typeof instanceInvitationsRequestSchema
>;

function sameCursor(left: Cursor | null, right: Cursor | null): boolean {
  return left === null
    ? right === null
    : right !== null &&
        left.id === right.id &&
        left.createdAt === right.createdAt;
}

export const instanceInvitationsPageSchema = z
  .strictObject({
    actorId: uuidSchema,
    instanceId: uuidSchema,
    scopeRevision: countSchema,
    after: instanceInvitationsCursorSchema.nullable(),
    nextAfter: instanceInvitationsCursorSchema.nullable(),
    totalCount: countSchema,
    items: z.array(instanceInvitationItemSchema).max(100),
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
  .refine((page) => page.items.length <= page.totalCount)
  .refine(
    (page) =>
      page.nextAfter === null ||
      (page.items.length > 0 &&
        page.items.length < page.totalCount &&
        sameCursor(page.nextAfter, page.items.at(-1)!)),
  );
export type InstanceInvitationsPage = z.infer<
  typeof instanceInvitationsPageSchema
>;

/** Bind current lifecycle to the authenticated instance, actor and original page request. */
export function matchesInstanceInvitationsPage(
  requestInput: unknown,
  pageInput: unknown,
  actorInput: unknown,
  instanceInput: unknown,
): boolean {
  const request = instanceInvitationsRequestSchema.safeParse(requestInput),
    page = instanceInvitationsPageSchema.safeParse(pageInput),
    actor = uuidSchema.safeParse(actorInput),
    instance = uuidSchema.safeParse(instanceInput);
  return (
    request.success &&
    page.success &&
    actor.success &&
    instance.success &&
    page.data.actorId === actor.data &&
    page.data.instanceId === instance.data &&
    sameCursor(request.data.after, page.data.after) &&
    (request.data.expectedScopeRevision === null ||
      request.data.expectedScopeRevision === page.data.scopeRevision)
  );
}

/** Validate exact progress without imposing a total retained-invitation quota. */
export function advanceInstanceInvitationsPage(
  requestInput: unknown,
  pageInput: unknown,
  actorInput: unknown,
  instanceInput: unknown,
  input: ReadPageProgress,
) {
  if (
    !matchesInstanceInvitationsPage(
      requestInput,
      pageInput,
      actorInput,
      instanceInput,
    )
  )
    throw new DomainError("invalid_input");
  const page = instanceInvitationsPageSchema.parse(pageInput);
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

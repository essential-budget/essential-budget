import { z } from "zod";
import { budgetPermissionSchema } from "./budgets.js";
import { storedEntityNameSchema } from "./entity-fields.js";
import {
  countSchema,
  instantSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";

/** The recipient is always the authenticated actor, never a request parameter. */
export const pendingBudgetInvitationsRequestSchema = z.strictObject({});
export const pendingBudgetInvitationSchema = z
  .strictObject({
    id: uuidSchema,
    budgetId: uuidSchema,
    budgetName: storedEntityNameSchema,
    inviterId: uuidSchema,
    inviterEmail: z.email().nullable(),
    role: budgetPermissionSchema,
    createdAt: instantSchema,
    expiresAt: instantSchema.nullable(),
    version: versionSchema,
  })
  .refine(
    ({ createdAt, expiresAt }) => expiresAt === null || expiresAt > createdAt,
  );

export const pendingBudgetInvitationsResultSchema = z
  .strictObject({
    actorId: uuidSchema,
    scopeRevision: countSchema,
    invitations: z.array(pendingBudgetInvitationSchema),
  })
  .refine(
    ({ invitations }) =>
      new Set(invitations.map(({ id }) => id)).size === invitations.length,
  );

export type PendingBudgetInvitation = z.infer<
  typeof pendingBudgetInvitationSchema
>;
export type PendingBudgetInvitationsRequest = z.infer<
  typeof pendingBudgetInvitationsRequestSchema
>;
export type PendingBudgetInvitationsResult = z.infer<
  typeof pendingBudgetInvitationsResultSchema
>;

/** This metadata describes pending intent; it never establishes budget access. */
export function matchesPendingBudgetInvitationsRequest(
  request: unknown,
  result: unknown,
  actorId: unknown,
): boolean {
  const input = pendingBudgetInvitationsRequestSchema.safeParse(request);
  const output = pendingBudgetInvitationsResultSchema.safeParse(result);
  const actor = uuidSchema.safeParse(actorId);
  return (
    input.success &&
    output.success &&
    actor.success &&
    output.data.actorId === actor.data
  );
}

export function pendingBudgetInvitationsSnapshot(
  input: unknown,
): Readonly<PendingBudgetInvitationsResult> {
  const result = pendingBudgetInvitationsResultSchema.parse(input);
  result.invitations.forEach((invitation) => Object.freeze(invitation));
  Object.freeze(result.invitations);
  return Object.freeze(result);
}

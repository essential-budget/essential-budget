import { z } from "zod";
import { budgetPermissionSchema } from "./budgets.js";
import {
  countSchema,
  instantSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";

export const budgetSharingInvitationsRequestSchema = z.strictObject({
  budgetId: uuidSchema,
});
export const budgetSharingInvitationSchema = z
  .strictObject({
    id: uuidSchema,
    recipientId: uuidSchema.nullable(),
    recipientEmail: z.email().nullable(),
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

/** Pending sharing intent is not accepted membership, including when expired. */
export const budgetSharingInvitationsResultSchema = z
  .strictObject({
    budgetId: uuidSchema,
    actorId: uuidSchema,
    budgetVersion: versionSchema,
    permission: budgetPermissionSchema,
    scopeRevision: countSchema,
    shareDetailsVisibleToAll: z.boolean(),
    invitations: z.array(budgetSharingInvitationSchema),
  })
  .refine(
    ({ permission, shareDetailsVisibleToAll }) =>
      permission === "owner" || shareDetailsVisibleToAll,
  )
  .refine(
    ({ invitations }) =>
      new Set(invitations.map(({ id }) => id)).size === invitations.length,
  );

export type BudgetSharingInvitation = z.infer<
  typeof budgetSharingInvitationSchema
>;
export type BudgetSharingInvitationsRequest = z.infer<
  typeof budgetSharingInvitationsRequestSchema
>;
export type BudgetSharingInvitationsResult = z.infer<
  typeof budgetSharingInvitationsResultSchema
>;

export function matchesBudgetSharingInvitationsRequest(
  request: unknown,
  result: unknown,
  actorId: unknown,
): boolean {
  const input = budgetSharingInvitationsRequestSchema.safeParse(request);
  const output = budgetSharingInvitationsResultSchema.safeParse(result);
  const actor = uuidSchema.safeParse(actorId);
  return (
    input.success &&
    output.success &&
    actor.success &&
    output.data.budgetId === input.data.budgetId &&
    output.data.actorId === actor.data
  );
}

export function budgetSharingInvitationsSnapshot(
  input: unknown,
): Readonly<BudgetSharingInvitationsResult> {
  const result = budgetSharingInvitationsResultSchema.parse(input);
  result.invitations.forEach((invitation) => Object.freeze(invitation));
  Object.freeze(result.invitations);
  return Object.freeze(result);
}

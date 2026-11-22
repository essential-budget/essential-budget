import { z } from "zod";
import { budgetEntitySchema, budgetSharingModeSchema } from "./budgets.js";
import { budgetMembersResultSchema } from "./budget-members.js";
import { budgetSharingInvitationsResultSchema } from "./budget-sharing-invitations.js";
import { countSchema, uuidSchema, versionSchema } from "./primitives.js";

const inputSchema = z.strictObject({
  actorId: uuidSchema,
  budget: budgetEntitySchema,
  members: budgetMembersResultSchema,
  invitations: budgetSharingInvitationsResultSchema,
  minimumRevision: countSchema.default(0),
});

export const budgetSharingModeReviewSchema = z.strictObject({
  budgetId: uuidSchema,
  actorId: uuidSchema,
  currentMode: budgetSharingModeSchema,
  expectedVersion: versionSchema,
  expectedScopeRevision: countSchema,
  removedMembers: countSchema,
  cancelledInvitations: countSchema,
  retainedOwners: countSchema,
  retainedOwnerInvitations: countSchema,
});
export const budgetSharingModeReviewResultSchema = z.discriminatedUnion(
  "state",
  [
    z.strictObject({
      state: z.literal("ready"),
      review: budgetSharingModeReviewSchema,
    }),
    z.strictObject({ state: z.literal("changed"), review: z.null() }),
    z.strictObject({ state: z.literal("denied"), review: z.null() }),
  ],
);
export type BudgetSharingModeReview = z.infer<
  typeof budgetSharingModeReviewSchema
>;
export type BudgetSharingModeReviewResult = z.infer<
  typeof budgetSharingModeReviewResultSchema
>;

/** Counts describe a coherent Personal review; only the version/revision enter a write. */
export function reviewBudgetSharingMode(
  raw: unknown,
): Readonly<BudgetSharingModeReviewResult> {
  const { actorId, budget, members, invitations, minimumRevision } =
    inputSchema.parse(raw);
  if (
    members.actorId !== actorId ||
    invitations.actorId !== actorId ||
    members.budgetId !== budget.id ||
    invitations.budgetId !== budget.id ||
    members.budgetVersion !== budget.version ||
    invitations.budgetVersion !== budget.version ||
    members.scopeRevision !== invitations.scopeRevision ||
    members.scopeRevision < minimumRevision ||
    members.shareDetailsVisibleToAll !== budget.shareDetailsVisibleToAll ||
    invitations.shareDetailsVisibleToAll !== budget.shareDetailsVisibleToAll
  )
    return Object.freeze({ state: "changed", review: null });
  if (
    budget.permission !== "owner" ||
    invitations.permission !== "owner" ||
    !members.members.some(
      (member) => member.userId === actorId && member.role === "owner",
    )
  )
    return Object.freeze({ state: "denied", review: null });
  return Object.freeze({
    state: "ready",
    review: Object.freeze({
      budgetId: budget.id,
      actorId,
      currentMode: budget.sharingMode,
      expectedVersion: budget.version,
      expectedScopeRevision: members.scopeRevision,
      removedMembers: members.members.filter(
        (member) => member.role !== "owner",
      ).length,
      cancelledInvitations: invitations.invitations.filter(
        (invitation) => invitation.role !== "owner",
      ).length,
      retainedOwners: members.members.filter(
        (member) => member.role === "owner",
      ).length,
      retainedOwnerInvitations: invitations.invitations.filter(
        (invitation) => invitation.role === "owner",
      ).length,
    }),
  });
}

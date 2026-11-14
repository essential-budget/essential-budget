import { z } from "zod";
import { budgetPermissionSchema } from "./budgets.js";
import {
  countSchema,
  instantSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";

export const budgetMembersRequestSchema = z.strictObject({
  budgetId: uuidSchema,
});
export const budgetMemberSchema = z.strictObject({
  userId: uuidSchema,
  email: z.email().nullable(),
  role: budgetPermissionSchema,
  version: versionSchema,
  createdAt: instantSchema,
  active: z.boolean(),
});

/** Accepted access only; pending invitations have a separate lifecycle. */
export const budgetMembersResultSchema = z
  .strictObject({
    budgetId: uuidSchema,
    actorId: uuidSchema,
    budgetVersion: versionSchema,
    scopeRevision: countSchema,
    shareDetailsVisibleToAll: z.boolean(),
    members: z.array(budgetMemberSchema).min(1),
  })
  .refine(
    ({ members }) =>
      new Set(members.map((member) => member.userId)).size === members.length,
  )
  .refine(({ actorId, members, shareDetailsVisibleToAll }) =>
    members.some(
      (member) =>
        member.userId === actorId &&
        member.active &&
        (member.role === "owner" || shareDetailsVisibleToAll),
    ),
  );

export type BudgetMember = z.infer<typeof budgetMemberSchema>;
export type BudgetMembersRequest = z.infer<typeof budgetMembersRequestSchema>;
export type BudgetMembersResult = z.infer<typeof budgetMembersResultSchema>;

/** Validate the authenticated caller and requested budget before publication. */
export function matchesBudgetMembersRequest(
  request: unknown,
  result: unknown,
  actorId: unknown,
): boolean {
  const expected = budgetMembersRequestSchema.safeParse(request);
  const actual = budgetMembersResultSchema.safeParse(result);
  const actor = uuidSchema.safeParse(actorId);
  return (
    expected.success &&
    actual.success &&
    actor.success &&
    actual.data.budgetId === expected.data.budgetId &&
    actual.data.actorId === actor.data
  );
}

export function budgetMembersSnapshot(
  input: unknown,
): Readonly<BudgetMembersResult> {
  const result = budgetMembersResultSchema.parse(input);
  result.members.forEach((member) => Object.freeze(member));
  Object.freeze(result.members);
  return Object.freeze(result);
}

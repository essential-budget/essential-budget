import { z } from "zod";
import { budgetPermissionSchema } from "./budgets.js";
import { positionSchema, uuidSchema, versionSchema } from "./primitives.js";

const request = { requestId: uuidSchema, budgetId: uuidSchema };
const target = {
  ...request,
  userId: uuidSchema,
  expectedVersion: versionSchema,
};
export const budgetMemberCommandSchema = z.discriminatedUnion("command", [
  z.strictObject({
    ...target,
    command: z.literal("budget-member.role.set"),
    role: budgetPermissionSchema,
  }),
  z.strictObject({ ...target, command: z.literal("budget-member.remove") }),
  // Hidden sharing details must not prevent a non-owner from leaving.
  z.strictObject({ ...request, command: z.literal("budget-member.leave") }),
]);
const committed = {
  ...request,
  actorId: uuidSchema,
  userId: uuidSchema,
  previousRole: budgetPermissionSchema,
  memberVersion: versionSchema,
  scopeRevision: positionSchema,
};
export const budgetMemberReceiptSchema = z
  .discriminatedUnion("command", [
    z.strictObject({
      ...committed,
      command: z.literal("budget-member.role.set"),
      role: budgetPermissionSchema,
    }),
    z.strictObject({
      ...committed,
      command: z.literal("budget-member.remove"),
      role: z.null(),
      memberVersion: versionSchema.min(2),
    }),
    z.strictObject({
      ...committed,
      command: z.literal("budget-member.leave"),
      previousRole: z.enum(["view", "edit"]),
      role: z.null(),
      memberVersion: versionSchema.min(2),
    }),
  ])
  .refine((receipt) =>
    receipt.command === "budget-member.leave"
      ? receipt.actorId === receipt.userId
      : (receipt.actorId === receipt.userId) ===
        (receipt.previousRole === "owner"),
  );
export type BudgetMemberCommand = z.infer<typeof budgetMemberCommandSchema>;
export type BudgetMemberReceipt = z.infer<typeof budgetMemberReceiptSchema>;

/** A historical receipt confirms only this exact action, never current access. */
export function matchesBudgetMemberReceipt(
  input: unknown,
  output: unknown,
  actorId: unknown,
): boolean {
  const command = budgetMemberCommandSchema.safeParse(input);
  const receipt = budgetMemberReceiptSchema.safeParse(output);
  const actor = uuidSchema.safeParse(actorId);
  if (!command.success || !receipt.success || !actor.success) return false;
  const expected = command.data,
    actual = receipt.data;
  if (
    actual.command !== expected.command ||
    actual.requestId !== expected.requestId ||
    actual.budgetId !== expected.budgetId ||
    actual.actorId !== actor.data
  )
    return false;
  // The leave receipt schema already binds its target to its authenticated actor.
  if (expected.command === "budget-member.leave") return true;
  if (actual.userId !== expected.userId) return false;
  const increment = actual.memberVersion - expected.expectedVersion;
  if (expected.command === "budget-member.remove") return increment === 1;
  return (
    actual.role === expected.role &&
    increment === (actual.previousRole === expected.role ? 0 : 1)
  );
}

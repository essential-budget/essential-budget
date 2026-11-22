import { z } from "zod";
import { budgetPermissionSchema } from "./budgets.js";
import {
  instantSchema,
  positionSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";

const identity = {
  command: z.literal("budget-invitation.respond"),
  requestId: uuidSchema,
  budgetId: uuidSchema,
  invitationId: uuidSchema,
};
const commandFields = {
  ...identity,
  expectedVersion: versionSchema,
  expectedRole: budgetPermissionSchema,
};
export const budgetInvitationResponseCommandSchema = z.discriminatedUnion(
  "action",
  [
    z.strictObject({
      ...commandFields,
      action: z.literal("accept"),
      blockInviter: z.literal(false),
    }),
    z.strictObject({
      ...commandFields,
      action: z.literal("decline"),
      blockInviter: z.boolean(),
    }),
  ],
);
const receiptFields = {
  ...identity,
  actorId: uuidSchema,
  role: budgetPermissionSchema,
  invitationVersion: versionSchema.min(2),
  repliedAt: instantSchema,
  scopeRevision: positionSchema,
};
export const budgetInvitationResponseReceiptSchema = z.discriminatedUnion(
  "action",
  [
    z.strictObject({
      ...receiptFields,
      action: z.literal("accept"),
      blockInviter: z.literal(false),
      memberVersion: z.literal(1),
    }),
    z.strictObject({
      ...receiptFields,
      action: z.literal("decline"),
      blockInviter: z.boolean(),
      memberVersion: z.null(),
    }),
  ],
);
export type BudgetInvitationResponseCommand = z.infer<
  typeof budgetInvitationResponseCommandSchema
>;
export type BudgetInvitationResponseReceipt = z.infer<
  typeof budgetInvitationResponseReceiptSchema
>;

/** A personal historical acknowledgement does not assert current access or policy. */
export function matchesBudgetInvitationResponseReceipt(
  input: unknown,
  output: unknown,
  actorId: unknown,
): boolean {
  const command = budgetInvitationResponseCommandSchema.safeParse(input);
  const receipt = budgetInvitationResponseReceiptSchema.safeParse(output);
  const actor = uuidSchema.safeParse(actorId);
  if (!command.success || !receipt.success || !actor.success) return false;
  const expected = command.data,
    actual = receipt.data;
  return (
    actual.actorId === actor.data &&
    actual.requestId === expected.requestId &&
    actual.budgetId === expected.budgetId &&
    actual.invitationId === expected.invitationId &&
    actual.role === expected.expectedRole &&
    actual.action === expected.action &&
    actual.blockInviter === expected.blockInviter &&
    actual.invitationVersion - expected.expectedVersion === 1
  );
}

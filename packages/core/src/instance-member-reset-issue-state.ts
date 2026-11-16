import { z } from "zod";
import { DomainError, instantSchema, uuidSchema } from "./primitives.js";
import { instanceMemberLookupResultSchema } from "./instance-member-lookup.js";
import {
  instanceMemberResetIssueSchema,
  instanceMemberResetIssueReceiptSchema,
  instanceMemberResetTokenSchema,
} from "./instance-member-reset.js";

export const instanceMemberResetTokenMaterialSchema = z
  .strictObject({
    token: instanceMemberResetTokenSchema,
    tokenDigest: instanceMemberResetIssueSchema.unwrap().shape.tokenDigest,
  })
  .readonly();
export type InstanceMemberResetTokenMaterial = z.infer<
  typeof instanceMemberResetTokenMaterialSchema
>;

const selectionSchema = z.strictObject({
  requestId: uuidSchema,
  selection: instanceMemberLookupResultSchema,
  actorId: uuidSchema,
  instanceId: uuidSchema,
  tokenDigest: instanceMemberResetIssueSchema.unwrap().shape.tokenDigest,
});

/** A current-view selection is eligible input only; SQL must independently authorize issuance. */
export function instanceMemberResetIssueFromSelection(input: unknown) {
  const parsed = selectionSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  const value = parsed.data,
    selection = value.selection;
  if (
    selection.actorId !== value.actorId ||
    selection.instanceId !== value.instanceId ||
    selection.status !== "found" ||
    !selection.target.active ||
    selection.target.role !== "member" ||
    selection.target.userId === value.actorId
  )
    throw new DomainError("denied");
  const target = selection.target;
  return instanceMemberResetIssueSchema.parse({
    command: "instance-member-reset.issue",
    requestId: value.requestId,
    target: {
      userId: target.userId,
      userVersion: target.userVersion,
      membershipVersion: target.membershipVersion,
      email: target.email,
    },
    tokenDigest: value.tokenDigest,
  });
}

/** Historical issuance plus locally owned material; this never asserts current grant usability. */
export function instanceMemberResetIssuedMaterial(
  receiptInput: unknown,
  tokenInput: unknown,
  nowInput: unknown,
) {
  const receipt = instanceMemberResetIssueReceiptSchema.safeParse(receiptInput),
    token = instanceMemberResetTokenSchema.safeParse(tokenInput),
    now = instantSchema.safeParse(nowInput);
  if (!receipt.success || !token.success || !now.success)
    throw new DomainError("invalid_input");
  if (now.data < receipt.data.issuedAt || now.data >= receipt.data.expiresAt)
    throw new DomainError("denied");
  return Object.freeze({
    resetId: receipt.data.resetId,
    token: token.data,
    expiresAt: receipt.data.expiresAt,
  });
}

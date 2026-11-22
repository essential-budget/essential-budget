import { z } from "zod";
import {
  instantSchema,
  positionSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";

/** A bounded bearer capability lifetime, independent of calendar time zones. */
export const INSTANCE_INVITATION_LIFETIME_MS = 604_800_000;

export const instanceInvitationIssueCommandSchema = z.strictObject({
  command: z.literal("instance-invitation.issue"),
  requestId: uuidSchema,
  tokenDigest: z.string().regex(/^[a-f0-9]{64}$/),
});
export const instanceInvitationRevokeCommandSchema = z.strictObject({
  command: z.literal("instance-invitation.revoke"),
  requestId: uuidSchema,
  invitationId: uuidSchema,
  expectedVersion: versionSchema,
});
export const instanceInvitationCommandSchema = z.discriminatedUnion("command", [
  instanceInvitationIssueCommandSchema,
  instanceInvitationRevokeCommandSchema,
]);
const receiptIdentity = {
  requestId: uuidSchema,
  actorId: uuidSchema,
  instanceId: uuidSchema,
  invitationId: uuidSchema,
  scopeRevision: positionSchema,
};
export const instanceInvitationIssueReceiptSchema = z
  .strictObject({
    ...receiptIdentity,
    command: z.literal("instance-invitation.issue"),
    role: z.literal("member"),
    invitationVersion: z.literal(1),
    createdAt: instantSchema,
    expiresAt: instantSchema,
  })
  .refine(
    ({ createdAt, expiresAt }) =>
      Date.parse(expiresAt) - Date.parse(createdAt) ===
      INSTANCE_INVITATION_LIFETIME_MS,
  );
export const instanceInvitationRevokeReceiptSchema = z.strictObject({
  ...receiptIdentity,
  command: z.literal("instance-invitation.revoke"),
  invitationVersion: versionSchema.min(2),
  revokedAt: instantSchema,
});
export const instanceInvitationReceiptSchema = z.discriminatedUnion("command", [
  instanceInvitationIssueReceiptSchema,
  instanceInvitationRevokeReceiptSchema,
]);
export type InstanceInvitationCommand = z.infer<
  typeof instanceInvitationCommandSchema
>;
export type InstanceInvitationReceipt = z.infer<
  typeof instanceInvitationReceiptSchema
>;

/** Historical confirmation binds this instance and actor, never current permission. */
export function matchesInstanceInvitationReceipt(
  input: unknown,
  output: unknown,
  actorInput: unknown,
  instanceInput: unknown,
): boolean {
  const command = instanceInvitationCommandSchema.safeParse(input);
  const receipt = instanceInvitationReceiptSchema.safeParse(output);
  const actor = uuidSchema.safeParse(actorInput);
  const instance = uuidSchema.safeParse(instanceInput);
  if (
    !command.success ||
    !receipt.success ||
    !actor.success ||
    !instance.success
  )
    return false;
  if (
    receipt.data.actorId !== actor.data ||
    receipt.data.instanceId !== instance.data ||
    receipt.data.requestId !== command.data.requestId
  )
    return false;
  if (command.data.command === "instance-invitation.issue")
    return receipt.data.command === "instance-invitation.issue";
  return (
    receipt.data.command === "instance-invitation.revoke" &&
    receipt.data.invitationId === command.data.invitationId &&
    receipt.data.invitationVersion - command.data.expectedVersion === 1
  );
}

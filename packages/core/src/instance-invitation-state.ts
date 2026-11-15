import { z } from "zod";
import {
  instanceInvitationCommandSchema,
  instanceInvitationIssueReceiptSchema,
} from "./instance-invitation-commands.js";
import { instanceInvitationItemSchema } from "./instance-invitations.js";
import { DomainError, instantSchema } from "./primitives.js";

/** Observable intent omits the digest as well as any transient bearer material. */
export function instanceInvitationIntentSummary(input: unknown) {
  const parsed = instanceInvitationCommandSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  const command = parsed.data;
  return command.command === "instance-invitation.issue"
    ? Object.freeze({ command: command.command, requestId: command.requestId })
    : Object.freeze({
        command: command.command,
        requestId: command.requestId,
        invitationId: command.invitationId,
        expectedVersion: command.expectedVersion,
      });
}
export type InstanceInvitationIntentSummary = ReturnType<
  typeof instanceInvitationIntentSummary
>;

/** Explicit recovery must preserve the exact original intent under its request identity. */
export function sameInstanceInvitationCommand(left: unknown, right: unknown) {
  const first = instanceInvitationCommandSchema.safeParse(left);
  const second = instanceInvitationCommandSchema.safeParse(right);
  if (!first.success || !second.success) return false;
  if (first.data.requestId !== second.data.requestId) return false;
  return first.data.command === "instance-invitation.issue"
    ? second.data.command === "instance-invitation.issue" &&
        first.data.tokenDigest === second.data.tokenDigest
    : second.data.command === "instance-invitation.revoke" &&
        first.data.invitationId === second.data.invitationId &&
        first.data.expectedVersion === second.data.expectedVersion;
}

const lifecycleInputSchema = z.strictObject({
  receipt: instanceInvitationIssueReceiptSchema,
  row: instanceInvitationItemSchema.nullable(),
  complete: z.boolean(),
  now: instantSchema,
});

/** Current display lifecycle; admission authority remains with the server. */
export function instanceInvitationLifecycle(
  rowInput: unknown,
  nowInput: unknown,
) {
  const parsed = instanceInvitationItemSchema.safeParse(rowInput);
  const now = instantSchema.safeParse(nowInput);
  if (!parsed.success || !now.success) throw new DomainError("invalid_input");
  const row = parsed.data;
  if (row.acceptedAt !== null) return "accepted";
  if (row.revokedAt !== null) return "revoked";
  if (row.declinedAt !== null) return "declined";
  return now.data >= row.expiresAt ? "expired" : "pending";
}

/** A display/copy decision from a validated current read, never admission authority. */
export function instanceInvitationIssueStatus(input: unknown) {
  const parsed = lifecycleInputSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  const { receipt, row, complete, now } = parsed.data;
  if (row === null) return complete ? "missing" : "unknown";
  if (
    row.id !== receipt.invitationId ||
    row.createdBy !== receipt.actorId ||
    row.createdAt !== receipt.createdAt ||
    row.expiresAt !== receipt.expiresAt
  )
    return "changed";
  const status = instanceInvitationLifecycle(row, now);
  if (status !== "pending" && status !== "expired") return status;
  if (row.version !== receipt.invitationVersion) return "changed";
  return status;
}
export type InstanceInvitationIssueStatus = ReturnType<
  typeof instanceInvitationIssueStatus
>;

import { z } from "zod";
import {
  countSchema,
  instantSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";

/** Private invitation preferences do not include public-profile moderation. */
export const invitationBlockReasonSchema = z.enum([
  "declined-invitation",
  "manual",
]);
export const invitationBlocksRequestSchema = z.strictObject({});
export const invitationBlockSchema = z.strictObject({
  id: uuidSchema,
  blockedUserId: uuidSchema,
  blockedEmail: z.email().nullable(),
  reason: invitationBlockReasonSchema.nullable(),
  createdAt: instantSchema,
  version: versionSchema,
});
export const invitationBlocksResultSchema = z
  .strictObject({
    actorId: uuidSchema,
    scopeRevision: countSchema,
    blocks: z.array(invitationBlockSchema),
  })
  .refine(
    ({ blocks }) => new Set(blocks.map(({ id }) => id)).size === blocks.length,
  )
  .refine(
    ({ blocks }) =>
      new Set(blocks.map(({ blockedUserId }) => blockedUserId)).size ===
      blocks.length,
  )
  .refine(({ actorId, blocks }) =>
    blocks.every(({ blockedUserId }) => blockedUserId !== actorId),
  );

export type InvitationBlock = z.infer<typeof invitationBlockSchema>;
export type InvitationBlocksRequest = z.infer<
  typeof invitationBlocksRequestSchema
>;
export type InvitationBlocksResult = z.infer<
  typeof invitationBlocksResultSchema
>;

/** Only the authenticated person's own block list can cross this boundary. */
export function matchesInvitationBlocksRequest(
  request: unknown,
  result: unknown,
  actorId: unknown,
): boolean {
  const input = invitationBlocksRequestSchema.safeParse(request);
  const output = invitationBlocksResultSchema.safeParse(result);
  const actor = uuidSchema.safeParse(actorId);
  return (
    input.success &&
    output.success &&
    actor.success &&
    output.data.actorId === actor.data
  );
}
export function invitationBlocksSnapshot(
  input: unknown,
): Readonly<InvitationBlocksResult> {
  const result = invitationBlocksResultSchema.parse(input);
  result.blocks.forEach((block) => Object.freeze(block));
  Object.freeze(result.blocks);
  return Object.freeze(result);
}

const commandIdentity = { requestId: uuidSchema, blockedUserId: uuidSchema };
export const invitationBlockAddCommandSchema = z.strictObject({
  command: z.literal("invitation-block.add"),
  ...commandIdentity,
  reason: invitationBlockReasonSchema.nullable(),
});
export const invitationBlockRemoveCommandSchema = z.strictObject({
  command: z.literal("invitation-block.remove"),
  ...commandIdentity,
  blockId: uuidSchema,
  expectedVersion: versionSchema,
});
export const invitationBlockCommandSchema = z.discriminatedUnion("command", [
  invitationBlockAddCommandSchema,
  invitationBlockRemoveCommandSchema,
]);
const receiptIdentity = {
  ...commandIdentity,
  actorId: uuidSchema,
  blockId: uuidSchema,
  blockVersion: versionSchema,
  scopeRevision: countSchema.min(1),
};
export const invitationBlockAddReceiptSchema = z
  .strictObject({
    command: z.literal("invitation-block.add"),
    ...receiptIdentity,
    created: z.boolean(),
    reason: invitationBlockReasonSchema.nullable(),
    createdAt: instantSchema,
  })
  .refine(({ created, blockVersion }) => !created || blockVersion === 1);
export const invitationBlockRemoveReceiptSchema = z.strictObject({
  command: z.literal("invitation-block.remove"),
  ...receiptIdentity,
  blockVersion: versionSchema.min(2),
  scopeRevision: countSchema.min(1),
  removedAt: instantSchema,
  restoredNotices: countSchema,
});
export const invitationBlockReceiptSchema = z.discriminatedUnion("command", [
  invitationBlockAddReceiptSchema,
  invitationBlockRemoveReceiptSchema,
]);
export type InvitationBlockCommand = z.infer<
  typeof invitationBlockCommandSchema
>;
export type InvitationBlockReceipt = z.infer<
  typeof invitationBlockReceiptSchema
>;

/** A receipt confirms past personal intent, never another person's current blocks. */
export function matchesInvitationBlockReceipt(
  input: unknown,
  output: unknown,
  actorId: unknown,
): boolean {
  const command = invitationBlockCommandSchema.safeParse(input);
  const receipt = invitationBlockReceiptSchema.safeParse(output);
  const actor = uuidSchema.safeParse(actorId);
  if (!command.success || !receipt.success || !actor.success) return false;
  const expected = command.data,
    actual = receipt.data;
  if (
    actual.actorId !== actor.data ||
    actual.requestId !== expected.requestId ||
    actual.blockedUserId !== expected.blockedUserId ||
    actual.blockedUserId === actor.data
  )
    return false;
  if (expected.command === "invitation-block.add")
    return (
      actual.command === expected.command &&
      (!actual.created || actual.reason === expected.reason)
    );
  return (
    actual.command === expected.command &&
    actual.blockId === expected.blockId &&
    actual.blockVersion - expected.expectedVersion === 1
  );
}

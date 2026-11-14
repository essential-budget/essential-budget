import {
  invitationBlocksResultSchema,
  invitationBlockAddCommandSchema,
  invitationBlockRemoveCommandSchema,
  invitationBlockAddReceiptSchema,
  invitationBlockRemoveReceiptSchema,
} from "@essential-budget/core";
import { memberId } from "./budget-members-fixture.js";
export {
  memberAdapter as blockAdapter,
  memberId as blockId,
} from "./budget-members-fixture.js";
export const blockRequest = {};
export function blockFixture(actorId = memberId(1)) {
  return invitationBlocksResultSchema.parse({
    actorId,
    scopeRevision: 2,
    blocks: [
      {
        id: memberId(800),
        blockedUserId: memberId(2),
        blockedEmail: "blocked@example.invalid",
        reason: "manual",
        createdAt: "2026-11-14T00:00:00.000Z",
        version: 1,
      },
    ],
  });
}
export const blockAdd = invitationBlockAddCommandSchema.parse({
  command: "invitation-block.add",
  requestId: memberId(1000),
  blockedUserId: memberId(2),
  reason: "manual",
});
export const blockAdded = invitationBlockAddReceiptSchema.parse({
  ...blockAdd,
  actorId: memberId(1),
  blockId: memberId(800),
  blockVersion: 1,
  scopeRevision: 2,
  created: true,
  createdAt: "2026-11-14T00:00:00.000Z",
});
export const blockRemove = invitationBlockRemoveCommandSchema.parse({
  command: "invitation-block.remove",
  requestId: memberId(1001),
  blockedUserId: memberId(2),
  blockId: memberId(800),
  expectedVersion: 1,
});
export const blockRemoved = invitationBlockRemoveReceiptSchema.parse({
  command: blockRemove.command,
  requestId: blockRemove.requestId,
  blockedUserId: blockRemove.blockedUserId,
  actorId: memberId(1),
  blockId: memberId(800),
  blockVersion: 2,
  scopeRevision: 3,
  removedAt: "2026-11-14T00:01:00.000Z",
  restoredNotices: 1,
});

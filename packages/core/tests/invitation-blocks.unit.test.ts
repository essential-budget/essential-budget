import { describe, expect, it } from "vitest";
import {
  invitationBlockReasonSchema,
  invitationBlocksRequestSchema,
  invitationBlockSchema,
  invitationBlocksResultSchema,
  invitationBlocksSnapshot,
  matchesInvitationBlocksRequest,
  invitationBlockCommandSchema,
  invitationBlockReceiptSchema,
  matchesInvitationBlockReceipt,
} from "../src/invitation-blocks.js";
import { id } from "./fixtures.js";

const block = {
  id: id(10),
  blockedUserId: id(2),
  blockedEmail: "blocked@example.invalid",
  reason: "manual",
  createdAt: "2026-11-14T00:00:00.000Z",
  version: 1,
};
const result = { actorId: id(1), scopeRevision: 2, blocks: [block] };
const add = {
  command: "invitation-block.add",
  requestId: id(100),
  blockedUserId: id(2),
  reason: "manual",
};
const added = {
  command: add.command,
  requestId: add.requestId,
  blockedUserId: id(2),
  actorId: id(1),
  blockId: id(10),
  blockVersion: 1,
  scopeRevision: 2,
  created: true,
  reason: "manual",
  createdAt: block.createdAt,
};
const remove = {
  command: "invitation-block.remove",
  requestId: id(101),
  blockedUserId: id(2),
  blockId: id(10),
  expectedVersion: 1,
};
const removed = {
  command: remove.command,
  requestId: remove.requestId,
  blockedUserId: id(2),
  actorId: id(1),
  blockId: id(10),
  blockVersion: 2,
  scopeRevision: 3,
  removedAt: "2026-11-14T00:01:00.000Z",
  restoredNotices: 2,
};

describe("personal invitation block read contracts", () => {
  it("accepts explicit private reasons and excludes public moderation", () => {
    for (const reason of ["manual", "declined-invitation"])
      expect(invitationBlockReasonSchema.parse(reason)).toBe(reason);
    expect(
      invitationBlockReasonSchema.safeParse("flagged-budget").success,
    ).toBe(false);
    expect(
      invitationBlockSchema.parse({
        ...block,
        blockedEmail: null,
        reason: null,
      }),
    ).toMatchObject({ blockedEmail: null, reason: null });
  });
  it.each([
    null,
    [],
    { actorId: id(1) },
    { budgetId: id(20) },
    { role: "administrator" },
  ])("refuses caller-selected authority in read input %j", (request) => {
    expect(invitationBlocksRequestSchema.safeParse(request).success).toBe(
      false,
    );
    expect(matchesInvitationBlocksRequest(request, result, id(1))).toBe(false);
  });
  it("binds the actor and accepts an empty authorized list at revision zero", () => {
    expect(matchesInvitationBlocksRequest({}, result, id(1))).toBe(true);
    expect(
      matchesInvitationBlocksRequest(
        {},
        { ...result, scopeRevision: 0, blocks: [] },
        id(1),
      ),
    ).toBe(true);
    expect(matchesInvitationBlocksRequest({}, result, id(3))).toBe(false);
    expect(matchesInvitationBlocksRequest({}, result, "invalid")).toBe(false);
    expect(matchesInvitationBlocksRequest({}, null, id(1))).toBe(false);
  });
  it.each([
    { ...result, actorId: "invalid" },
    { ...result, scopeRevision: -1 },
    { ...result, scopeRevision: Number.MAX_SAFE_INTEGER + 1 },
    { ...result, scopeRevision: 0.5 },
    { ...result, blocks: [block, block] },
    { ...result, blocks: [block, { ...block, id: id(11) }] },
    { ...result, blocks: [{ ...block, blockedUserId: id(1) }] },
    { ...result, blockedBy: [id(3)] },
    { ...result, blocks: [{ ...block, blockedUsername: "private" }] },
    { ...result, blocks: [{ ...block, createdAt: "2026-11-14" }] },
    { ...result, blocks: [{ ...block, blockedEmail: "invalid" }] },
    { ...result, blocks: [{ ...block, version: 0 }] },
  ])(
    "refuses malformed, duplicate, self-referential or private projection %j",
    (value) => {
      expect(invitationBlocksResultSchema.safeParse(value).success).toBe(false);
    },
  );
  it("detaches and freezes all private rows and an empty result", () => {
    const input = structuredClone(result),
      frozen = invitationBlocksSnapshot(input);
    expect(frozen).toEqual(result);
    expect(Object.isFrozen(frozen)).toBe(true);
    expect(Object.isFrozen(frozen.blocks)).toBe(true);
    expect(Object.isFrozen(frozen.blocks[0])).toBe(true);
    input.blocks[0]!.blockedEmail = "changed@example.invalid";
    expect(frozen.blocks[0]!.blockedEmail).toBe("blocked@example.invalid");
    expect(invitationBlocksSnapshot({ ...result, blocks: [] }).blocks).toEqual(
      [],
    );
    expect(() => invitationBlocksSnapshot(null)).toThrow();
  });
});
describe("exact private block command receipts", () => {
  it("matches exact add and remove intent without treating historical receipts as current state", () => {
    expect(invitationBlockCommandSchema.parse(add)).toEqual(add);
    expect(invitationBlockCommandSchema.parse(remove)).toEqual(remove);
    expect(matchesInvitationBlockReceipt(add, added, id(1))).toBe(true);
    expect(matchesInvitationBlockReceipt(remove, removed, id(1))).toBe(true);
    expect(
      matchesInvitationBlockReceipt(
        { ...add, reason: null },
        { ...added, reason: null },
        id(1),
      ),
    ).toBe(true);
  });
  it("preserves an existing block's original reason and time on idempotent re-block", () => {
    const historical = {
      ...added,
      created: false,
      reason: "declined-invitation",
      scopeRevision: 1,
    };
    expect(invitationBlockReceiptSchema.parse(historical)).toEqual(historical);
    expect(matchesInvitationBlockReceipt(add, historical, id(1))).toBe(true);
    expect(
      matchesInvitationBlockReceipt(
        add,
        { ...historical, created: true },
        id(1),
      ),
    ).toBe(false);
  });
  it.each([
    null,
    { ...add, reason: "flagged-budget" },
    { ...add, actorId: id(2) },
    { ...add, requestId: "invalid" },
    { ...add, command: "invitation-block.unknown" },
    { ...remove, blockId: "invalid" },
    { ...remove, expectedVersion: 0 },
    { ...remove, expectedVersion: Number.MAX_SAFE_INTEGER + 1 },
  ])("refuses malformed commands %j", (value) => {
    expect(invitationBlockCommandSchema.safeParse(value).success).toBe(false);
    expect(matchesInvitationBlockReceipt(value, added, id(1))).toBe(false);
  });
  it.each([
    null,
    { ...added, created: true, blockVersion: 2 },
    { ...added, scopeRevision: 0 },
    { ...added, created: false, scopeRevision: 0 },
    { ...added, privateStatus: true },
    { ...added, createdAt: "invalid" },
    { ...removed, blockVersion: 1 },
    { ...removed, restoredNotices: -1 },
    { ...removed, scopeRevision: 0 },
    { ...removed, restoredNotices: 0.5 },
  ])("refuses malformed receipts %j", (value) => {
    expect(invitationBlockReceiptSchema.safeParse(value).success).toBe(false);
    expect(matchesInvitationBlockReceipt(add, value, id(1))).toBe(false);
  });
  it("rejects mismatched actor, request, subject, command and self blocking", () => {
    for (const receipt of [
      { ...added, actorId: id(3) },
      { ...added, requestId: id(999) },
      { ...added, blockedUserId: id(3) },
      { ...added, blockedUserId: id(1) },
      { ...removed, requestId: add.requestId },
    ])
      expect(matchesInvitationBlockReceipt(add, receipt, id(1))).toBe(false);
    expect(
      matchesInvitationBlockReceipt(
        { ...add, blockedUserId: id(1) },
        { ...added, blockedUserId: id(1) },
        id(1),
      ),
    ).toBe(false);
    expect(matchesInvitationBlockReceipt(add, added, "invalid")).toBe(false);
    expect(
      matchesInvitationBlockReceipt(
        remove,
        { ...added, requestId: remove.requestId },
        id(1),
      ),
    ).toBe(false);
  });
  it("does not let an old unblock receipt confirm removal of a later block record or version", () => {
    expect(
      matchesInvitationBlockReceipt(
        remove,
        { ...removed, blockId: id(11) },
        id(1),
      ),
    ).toBe(false);
    expect(
      matchesInvitationBlockReceipt(
        remove,
        { ...removed, blockVersion: 3 },
        id(1),
      ),
    ).toBe(false);
    expect(
      matchesInvitationBlockReceipt(
        { ...remove, expectedVersion: Number.MAX_SAFE_INTEGER },
        removed,
        id(1),
      ),
    ).toBe(false);
    expect(
      invitationBlockReceiptSchema.parse({ ...removed, restoredNotices: 0 }),
    ).toMatchObject({ restoredNotices: 0 });
  });
});

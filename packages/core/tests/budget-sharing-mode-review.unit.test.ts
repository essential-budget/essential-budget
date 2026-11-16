import { expect, it } from "vitest";
import {
  budgetSharingModeReviewResultSchema,
  budgetSharingModeReviewSchema,
  reviewBudgetSharingMode,
} from "../src/budget-sharing-mode-review.js";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const now = "2026-11-16T12:00:00.000Z";
function fixture() {
  const member = {
    userId: id(1),
    email: null,
    role: "owner",
    version: 1,
    createdAt: now,
    active: true,
  };
  const invitation = {
    id: id(500),
    recipientId: id(2),
    recipientEmail: null,
    inviterId: id(1),
    inviterEmail: null,
    role: "view",
    version: 1,
    createdAt: "2026-11-01T12:00:00.000Z",
    expiresAt: "2026-11-02T12:00:00.000Z",
  };
  return {
    actorId: id(1),
    minimumRevision: 7,
    budget: {
      id: id(20),
      name: "Synthetic reviewed mode",
      currency: "JPY",
      permission: "owner",
      sharingMode: "shared",
      version: 2,
      receiptsFirst: false,
      shareDetailsVisibleToAll: false,
      isAiGenerated: false,
      themeId: null,
      iconSetId: null,
      createdAt: now,
      updatedAt: now,
    },
    members: {
      budgetId: id(20),
      actorId: id(1),
      budgetVersion: 2,
      scopeRevision: 7,
      shareDetailsVisibleToAll: false,
      members: [
        { ...member, userId: id(2), role: "view" },
        { ...member, userId: id(3), role: "edit", active: false },
        member,
        { ...member, userId: id(4), active: false },
      ],
    },
    invitations: {
      budgetId: id(20),
      actorId: id(1),
      budgetVersion: 2,
      scopeRevision: 7,
      permission: "owner",
      shareDetailsVisibleToAll: false,
      invitations: [
        invitation,
        {
          ...invitation,
          id: id(501),
          role: "edit",
          recipientId: null,
          expiresAt: null,
        },
        { ...invitation, id: id(502), role: "owner" },
      ],
    },
  };
}
it("binds a detached immutable Personal cleanup review including inactive grants and expired/unbound offers", () => {
  const input = fixture(),
    before = structuredClone(input);
  const result = reviewBudgetSharingMode(input);
  expect(result).toEqual({
    state: "ready",
    review: {
      budgetId: id(20),
      actorId: id(1),
      currentMode: "shared",
      expectedVersion: 2,
      expectedScopeRevision: 7,
      removedMembers: 2,
      cancelledInvitations: 2,
      retainedOwners: 2,
      retainedOwnerInvitations: 1,
    },
  });
  expect(budgetSharingModeReviewResultSchema.parse(result)).toEqual(result);
  expect(input).toEqual(before);
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result.review)).toBe(true);
  input.members.members.length = 0;
  input.invitations.invitations.length = 0;
  input.budget.sharingMode = "personal";
  expect(result.review).toMatchObject({
    currentMode: "shared",
    removedMembers: 2,
    cancelledInvitations: 2,
  });
});
it.each(["personal", "shared"])(
  "keeps explicit %s grouping with one owner and no pending offers",
  (mode) => {
    const input = fixture();
    input.budget.sharingMode = mode;
    input.members.members = input.members.members.filter(
      (member) => member.userId === id(1),
    );
    input.invitations.invitations = [];
    const withoutFloor = {
      actorId: input.actorId,
      budget: input.budget,
      members: input.members,
      invitations: input.invitations,
    };
    expect(reviewBudgetSharingMode(withoutFloor)).toEqual({
      state: "ready",
      review: {
        budgetId: id(20),
        actorId: id(1),
        currentMode: mode,
        expectedVersion: 2,
        expectedScopeRevision: 7,
        removedMembers: 0,
        cancelledInvitations: 0,
        retainedOwners: 1,
        retainedOwnerInvitations: 0,
      },
    });
    expect(reviewBudgetSharingMode({ ...input, minimumRevision: 6 })).toEqual(
      reviewBudgetSharingMode(input),
    );
  },
);
it("withholds counts for every mismatched identity, budget, version, revision or visibility", () => {
  const input = fixture();
  for (const changed of [
    { ...input, actorId: id(2) },
    { ...input, invitations: { ...input.invitations, actorId: id(2) } },
    { ...input, members: { ...input.members, budgetId: id(21) } },
    { ...input, invitations: { ...input.invitations, budgetId: id(21) } },
    { ...input, members: { ...input.members, budgetVersion: 1 } },
    { ...input, invitations: { ...input.invitations, budgetVersion: 3 } },
    { ...input, invitations: { ...input.invitations, scopeRevision: 8 } },
    { ...input, minimumRevision: 8 },
    { ...input, members: { ...input.members, shareDetailsVisibleToAll: true } },
    {
      ...input,
      invitations: { ...input.invitations, shareDetailsVisibleToAll: true },
    },
  ]) {
    const result = reviewBudgetSharingMode(changed);
    expect(result).toEqual({ state: "changed", review: null });
    expect(budgetSharingModeReviewResultSchema.parse(result)).toEqual(result);
  }
});
it("distinguishes coherent current nonownership from an inconsistent read", () => {
  for (const authority of ["budget", "invitations", "members"] as const) {
    const input = fixture();
    input.budget.shareDetailsVisibleToAll = true;
    input.members.shareDetailsVisibleToAll = true;
    input.invitations.shareDetailsVisibleToAll = true;
    if (authority === "budget") input.budget.permission = "view";
    else if (authority === "invitations") input.invitations.permission = "edit";
    else
      input.members.members = input.members.members.map((member) => ({
        ...member,
        role: member.userId === id(1) ? "edit" : member.role,
      }));
    const result = reviewBudgetSharingMode(input);
    expect(result).toEqual({ state: "denied", review: null });
    expect(budgetSharingModeReviewResultSchema.parse(result)).toEqual(result);
  }
});
it("rejects malformed source data and unsafe review clocks instead of producing trusted counts", () => {
  const input = fixture();
  for (const invalid of [
    null,
    {},
    { ...input, extra: true },
    { ...input, actorId: "invalid" },
    { ...input, budget: { ...input.budget, sharingMode: "public" } },
    { ...input, members: { ...input.members, members: [] } },
    { ...input, invitations: { ...input.invitations, private: true } },
    { ...input, minimumRevision: -1 },
    { ...input, minimumRevision: 0.5 },
    { ...input, minimumRevision: Number.MAX_SAFE_INTEGER + 1 },
  ])
    expect(() => reviewBudgetSharingMode(invalid)).toThrow();
  const result = reviewBudgetSharingMode(input);
  if (result.state !== "ready") throw new Error("Expected ready fixture");
  for (const invalid of [
    { ...result.review, removedMembers: -1 },
    { ...result.review, cancelledInvitations: 0.5 },
    { ...result.review, retainedOwners: Number.MAX_SAFE_INTEGER + 1 },
    { ...result.review, recipientEmail: "private@example.test" },
  ])
    expect(budgetSharingModeReviewSchema.safeParse(invalid).success).toBe(
      false,
    );
});

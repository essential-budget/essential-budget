import { describe, expect, it } from "vitest";
import {
  matchesPendingBudgetInvitationsRequest,
  pendingBudgetInvitationSchema,
  pendingBudgetInvitationsRequestSchema,
  pendingBudgetInvitationsResultSchema,
  pendingBudgetInvitationsSnapshot,
  type PendingBudgetInvitationsResult,
} from "../src/budget-invitations.js";
import { id } from "./fixtures.js";

function result(): PendingBudgetInvitationsResult {
  return {
    actorId: id(2),
    scopeRevision: 3,
    invitations: [
      {
        id: id(30),
        budgetId: id(20),
        budgetName: "Synthetic budget",
        inviterId: id(1),
        inviterEmail: "owner@example.invalid",
        role: "view",
        createdAt: "2026-11-01T00:00:00.000Z",
        expiresAt: "2026-12-01T00:00:00.000Z",
        version: 1,
      },
    ],
  };
}

describe("recipient pending budget invitation contracts", () => {
  it("accepts an empty inbox, nullable inviter email and all budget roles", () => {
    expect(
      pendingBudgetInvitationsResultSchema.parse({
        ...result(),
        invitations: [],
      }).invitations,
    ).toEqual([]);
    for (const role of ["view", "edit", "owner"])
      expect(
        pendingBudgetInvitationSchema.parse({
          ...result().invitations[0],
          role,
          inviterEmail: null,
        }).role,
      ).toBe(role);
  });
  it("accepts explicit nonexpiring named intent without inventing a deadline", () => {
    expect(
      pendingBudgetInvitationSchema.parse({
        ...result().invitations[0],
        expiresAt: null,
      }).expiresAt,
    ).toBeNull();
  });
  it.each([
    null,
    [],
    { userId: id(1) },
    { actorId: id(1) },
    { budgetId: id(20) },
    { includeCompleted: true },
  ])("rejects recipient selection or expanded input %#", (input) => {
    expect(pendingBudgetInvitationsRequestSchema.safeParse(input).success).toBe(
      false,
    );
  });
  it.each([
    { id: "invalid" },
    { budgetId: "invalid" },
    { budgetName: "" },
    { inviterId: "invalid" },
    { inviterEmail: "diagnostic" },
    { role: "administrator" },
    { createdAt: "2026-02-30T00:00:00.000Z" },
    { expiresAt: "2026-11-01T00:00:00.000Z" },
    { expiresAt: "2026-10-31T00:00:00.000Z" },
    { version: 0 },
    { version: Number.MAX_SAFE_INTEGER + 1 },
    { tokenDigest: "a".repeat(64) },
    { token: "private" },
    { blocked: true },
    { recipientEmail: "recipient@example.invalid" },
    { inviterUsername: "retired profile" },
  ])("rejects malformed, expired-order or private metadata %#", (patch) => {
    expect(
      pendingBudgetInvitationSchema.safeParse({
        ...result().invitations[0],
        ...patch,
      }).success,
    ).toBe(false);
  });
  it("requires unique invitation IDs while allowing multiple invites for one budget", () => {
    const value = result(),
      first = value.invitations[0]!;
    expect(
      pendingBudgetInvitationsResultSchema.safeParse({
        ...value,
        invitations: [first, first],
      }).success,
    ).toBe(false);
    expect(
      pendingBudgetInvitationsResultSchema.parse({
        ...value,
        invitations: [first, { ...first, id: id(31) }],
      }).invitations,
    ).toHaveLength(2);
  });
  it("requires a safe personal revision without inventing a commercial inbox cap", () => {
    for (const scopeRevision of [
      undefined,
      -1,
      0.5,
      "1",
      Number.MAX_SAFE_INTEGER + 1,
    ])
      expect(
        pendingBudgetInvitationsResultSchema.safeParse({
          ...result(),
          scopeRevision,
        }).success,
      ).toBe(false);
    for (const scopeRevision of [0, Number.MAX_SAFE_INTEGER])
      expect(
        pendingBudgetInvitationsResultSchema.parse({
          ...result(),
          scopeRevision,
        }).scopeRevision,
      ).toBe(scopeRevision);
    const value = result();
    value.invitations = Array.from({ length: 501 }, (_, index) => ({
      ...value.invitations[0]!,
      id: id(1000 + index),
    }));
    expect(
      pendingBudgetInvitationsResultSchema.parse(value).invitations,
    ).toHaveLength(501);
    expect(
      pendingBudgetInvitationsResultSchema.safeParse({
        ...value,
        recipientEmail: "private@example.invalid",
      }).success,
    ).toBe(false);
  });
  it("binds valid replies to the authenticated actor and strict request", () => {
    const value = result();
    expect(matchesPendingBudgetInvitationsRequest({}, value, id(2))).toBe(true);
    expect(matchesPendingBudgetInvitationsRequest(null, value, id(2))).toBe(
      false,
    );
    expect(matchesPendingBudgetInvitationsRequest({}, null, id(2))).toBe(false);
    expect(matchesPendingBudgetInvitationsRequest({}, value, "invalid")).toBe(
      false,
    );
    expect(matchesPendingBudgetInvitationsRequest({}, value, id(1))).toBe(
      false,
    );
  });
  it("detaches and freezes published rows without mutating caller data", () => {
    const value = result(),
      snapshot = pendingBudgetInvitationsSnapshot(value);
    expect(snapshot).toEqual(value);
    expect(snapshot).not.toBe(value);
    expect(snapshot.invitations).not.toBe(value.invitations);
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.invitations)).toBe(true);
    expect(Object.isFrozen(snapshot.invitations[0])).toBe(true);
    expect(Object.isFrozen(value.invitations[0])).toBe(false);
    value.invitations[0]!.budgetName = "Changed source";
    expect(snapshot.invitations[0]!.budgetName).toBe("Synthetic budget");
    expect(() => snapshot.invitations.pop()).toThrow();
    expect(() =>
      pendingBudgetInvitationsSnapshot({ actorId: id(2) }),
    ).toThrow();
  });
});

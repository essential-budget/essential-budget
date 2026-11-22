import { describe, expect, it } from "vitest";
import {
  budgetSharingInvitationSchema,
  budgetSharingInvitationsRequestSchema,
  budgetSharingInvitationsResultSchema,
  budgetSharingInvitationsSnapshot,
  matchesBudgetSharingInvitationsRequest,
  type BudgetSharingInvitationsResult,
} from "../src/budget-sharing-invitations.js";
import { id } from "./fixtures.js";
import { optimisticBudgetInvitationCancellations } from "../src/budget-invitation-cancel-state.js";
import { budgetInvitationCancelCommandSchema } from "../src/budget-invitation-cancel.js";

const request = { budgetId: id(20) };
function result(): BudgetSharingInvitationsResult {
  return {
    budgetId: id(20),
    actorId: id(1),
    budgetVersion: 1,
    permission: "owner",
    scopeRevision: 0,
    shareDetailsVisibleToAll: false,
    invitations: [
      {
        id: id(30),
        recipientId: id(2),
        recipientEmail: "recipient@example.invalid",
        inviterId: id(1),
        inviterEmail: null,
        role: "view",
        createdAt: "2026-11-01T00:00:00.000Z",
        expiresAt: "2026-11-02T00:00:00.000Z",
        version: 1,
      },
    ],
  };
}
describe("budget-scoped pending sharing invitation contracts", () => {
  it("accepts empty, expired and explicitly unbound pending lists without granting membership", () => {
    expect(
      budgetSharingInvitationsResultSchema.parse({
        ...result(),
        invitations: [],
      }).invitations,
    ).toEqual([]);
    for (const role of ["owner", "edit", "view"])
      expect(
        budgetSharingInvitationSchema.parse({
          ...result().invitations[0],
          role,
          recipientId: null,
          recipientEmail: null,
          inviterEmail: null,
        }).role,
      ).toBe(role);
  });
  it("accepts explicit nonexpiring named intent without inventing a deadline", () => {
    expect(
      budgetSharingInvitationSchema.parse({
        ...result().invitations[0],
        expiresAt: null,
      }).expiresAt,
    ).toBeNull();
  });
  it.each(["view", "edit"])(
    "requires saved full visibility for %s readers",
    (permission) => {
      expect(
        budgetSharingInvitationsResultSchema.safeParse({
          ...result(),
          permission,
        }).success,
      ).toBe(false);
      expect(
        budgetSharingInvitationsResultSchema.parse({
          ...result(),
          permission,
          shareDetailsVisibleToAll: true,
        }).permission,
      ).toBe(permission);
    },
  );
  it.each([
    null,
    [],
    {},
    { budgetId: "invalid" },
    { ...request, actorId: id(2) },
    { ...request, includeTokens: true },
  ])("rejects malformed or expanded selectors %#", (input) => {
    expect(budgetSharingInvitationsRequestSchema.safeParse(input).success).toBe(
      false,
    );
  });
  it.each([
    { id: "invalid" },
    { recipientId: "invalid" },
    { recipientEmail: "invalid" },
    { inviterId: "invalid" },
    { inviterEmail: "invalid" },
    { role: "administrator" },
    { createdAt: "2026-02-30T00:00:00.000Z" },
    { expiresAt: "2026-11-01T00:00:00.000Z" },
    { expiresAt: "2026-10-31T00:00:00.000Z" },
    { version: 0 },
    { version: Number.MAX_SAFE_INTEGER + 1 },
    { token: "private" },
    { tokenDigest: "a".repeat(64) },
    { blocked: true },
    { acceptedAt: null },
    { username: "retired" },
  ])("rejects malformed and private invitation metadata %#", (patch) => {
    expect(
      budgetSharingInvitationSchema.safeParse({
        ...result().invitations[0],
        ...patch,
      }).success,
    ).toBe(false);
  });
  it("rejects duplicate invitation IDs while allowing repeated recipients and uncapped rows", () => {
    const value = result(),
      row = value.invitations[0]!;
    expect(
      budgetSharingInvitationsResultSchema.safeParse({
        ...value,
        invitations: [row, row],
      }).success,
    ).toBe(false);
    expect(
      budgetSharingInvitationsResultSchema.parse({
        ...value,
        invitations: Array.from({ length: 501 }, (_, index) => ({
          ...row,
          id: id(1000 + index),
        })),
      }).invitations,
    ).toHaveLength(501);
  });
  it.each([
    { budgetId: "invalid" },
    { actorId: "invalid" },
    { budgetVersion: 0 },
    { permission: "administrator" },
    { scopeRevision: -1 },
    { scopeRevision: 1.5 },
    { scopeRevision: Number.MAX_SAFE_INTEGER + 1 },
    { shareDetailsVisibleToAll: "true" },
    { blockedRecipients: [] },
  ])("rejects invalid or expanded result envelopes %#", (patch) => {
    expect(
      budgetSharingInvitationsResultSchema.safeParse({ ...result(), ...patch })
        .success,
    ).toBe(false);
  });
  it("binds strict replies to the exact requested budget and authenticated actor", () => {
    expect(
      matchesBudgetSharingInvitationsRequest(request, result(), id(1)),
    ).toBe(true);
    expect(matchesBudgetSharingInvitationsRequest(null, result(), id(1))).toBe(
      false,
    );
    expect(matchesBudgetSharingInvitationsRequest(request, null, id(1))).toBe(
      false,
    );
    expect(
      matchesBudgetSharingInvitationsRequest(request, result(), "invalid"),
    ).toBe(false);
    expect(
      matchesBudgetSharingInvitationsRequest(
        { budgetId: id(21) },
        result(),
        id(1),
      ),
    ).toBe(false);
    expect(
      matchesBudgetSharingInvitationsRequest(request, result(), id(2)),
    ).toBe(false);
  });
  it("detaches and freezes all published rows without changing caller state", () => {
    const input = result(),
      snapshot = budgetSharingInvitationsSnapshot(input);
    expect(snapshot).toEqual(input);
    expect(snapshot).not.toBe(input);
    expect(snapshot.invitations).not.toBe(input.invitations);
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.invitations)).toBe(true);
    expect(Object.isFrozen(snapshot.invitations[0])).toBe(true);
    expect(Object.isFrozen(input.invitations[0])).toBe(false);
    input.invitations[0]!.recipientEmail = "changed@example.invalid";
    expect(snapshot.invitations[0]!.recipientEmail).toBe(
      "recipient@example.invalid",
    );
    expect(() => snapshot.invitations.pop()).toThrow();
    expect(() =>
      budgetSharingInvitationsSnapshot({ actorId: id(1) }),
    ).toThrow();
  });
});

const cancellation = budgetInvitationCancelCommandSchema.parse({
  command: "budget-invitation.cancel",
  requestId: id(1000),
  budgetId: id(20),
  invitationId: id(30),
  expectedVersion: 1,
});
it("optimistically hides only the exact pending invitation version for an owner", () => {
  const before = result();
  before.invitations.push({
    ...before.invitations[0]!,
    id: id(31),
    role: "owner",
  });
  const rows = optimisticBudgetInvitationCancellations(before, [cancellation]);
  expect(rows.map((row) => row.id)).toEqual([id(31)]);
  expect(Object.isFrozen(rows)).toBe(true);
  expect(Object.isFrozen(rows[0])).toBe(true);
  expect(before.invitations).toHaveLength(2);
  expect(Object.isFrozen(before.invitations)).toBe(false);
});
it.each([
  { ...cancellation, budgetId: id(90) },
  { ...cancellation, invitationId: id(90) },
  { ...cancellation, expectedVersion: 2 },
])(
  "ignores a cancellation from another budget, invitation or version",
  (command) => {
    expect(
      optimisticBudgetInvitationCancellations(result(), [command]),
    ).toEqual(result().invitations);
  },
);
it("keeps visible nonowner sharing truthful even with pending old owner intent", () => {
  const before = {
    ...result(),
    permission: "view",
    shareDetailsVisibleToAll: true,
  };
  expect(
    optimisticBudgetInvitationCancellations(before, [cancellation]),
  ).toEqual(before.invitations);
});
it("preserves empty lists and no-command snapshots as detached frozen values", () => {
  expect(
    optimisticBudgetInvitationCancellations({ ...result(), invitations: [] }, [
      cancellation,
    ]),
  ).toEqual([]);
  const before = result(),
    rows = optimisticBudgetInvitationCancellations(before, []);
  expect(rows).toEqual(before.invitations);
  expect(rows[0]).not.toBe(before.invitations[0]);
  expect(Object.isFrozen(rows[0])).toBe(true);
});
it("validates untrusted sharing and cancellation input before presentation", () => {
  expect(() => optimisticBudgetInvitationCancellations(null, [])).toThrow();
  expect(() =>
    optimisticBudgetInvitationCancellations(result(), [
      { ...cancellation, expectedVersion: 0 },
    ]),
  ).toThrow();
});

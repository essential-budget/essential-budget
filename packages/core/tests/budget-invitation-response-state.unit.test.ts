import { describe, expect, it } from "vitest";
import { pendingBudgetInvitationsResultSchema } from "../src/budget-invitations.js";
import { budgetInvitationResponseCommandSchema } from "../src/budget-invitation-response.js";
import { optimisticBudgetInvitationResponses } from "../src/budget-invitation-response-state.js";
import { id } from "./fixtures.js";
const command = budgetInvitationResponseCommandSchema.parse({
  command: "budget-invitation.respond",
  requestId: id(10),
  budgetId: id(20),
  invitationId: id(30),
  expectedVersion: 1,
  expectedRole: "view",
  action: "accept",
  blockInviter: false,
});
const inbox = () =>
  pendingBudgetInvitationsResultSchema.parse({
    actorId: id(1),
    scopeRevision: 4,
    invitations: [
      {
        id: id(30),
        budgetId: id(20),
        budgetName: "Synthetic offer",
        inviterId: id(2),
        inviterEmail: null,
        role: "view",
        createdAt: "2026-11-14T12:00:00.000Z",
        expiresAt: null,
        version: 1,
      },
      {
        id: id(31),
        budgetId: id(21),
        budgetName: "Synthetic separate offer",
        inviterId: id(3),
        inviterEmail: null,
        role: "owner",
        createdAt: "2026-11-14T12:00:00.000Z",
        expiresAt: null,
        version: 7,
      },
    ],
  });
describe("exact recipient response optimism", () => {
  it.each([
    ["accept", false],
    ["decline", false],
    ["decline", true],
  ] as const)(
    "hides only the consented %s offer with block choice %s",
    (action, blockInviter) => {
      const input = inbox(),
        pending = budgetInvitationResponseCommandSchema.parse({
          ...command,
          action,
          blockInviter,
        });
      const result = optimisticBudgetInvitationResponses(input, [pending]);
      expect(result).toEqual([input.invitations[1]]);
      expect(input.invitations).toHaveLength(2);
      expect(pending).toEqual({ ...command, action, blockInviter });
    },
  );
  it.each([
    { budgetId: id(21) },
    { invitationId: id(31) },
    { expectedVersion: 2 },
    { expectedRole: "edit" },
  ])("does not hide a mismatched or newer offer %#", (patch) => {
    const input = inbox();
    expect(
      optimisticBudgetInvitationResponses(input, [
        budgetInvitationResponseCommandSchema.parse({ ...command, ...patch }),
      ]),
    ).toEqual(input.invitations);
  });
  it("preserves empty lists and absent pending intent", () => {
    expect(
      optimisticBudgetInvitationResponses({ ...inbox(), invitations: [] }, [
        command,
      ]),
    ).toEqual([]);
    expect(optimisticBudgetInvitationResponses(inbox(), [])).toEqual(
      inbox().invitations,
    );
  });
  it("handles independent targets and duplicated presentation intent", () => {
    const other = budgetInvitationResponseCommandSchema.parse({
      ...command,
      requestId: id(11),
      budgetId: id(21),
      invitationId: id(31),
      expectedVersion: 7,
      expectedRole: "owner",
    });
    expect(
      optimisticBudgetInvitationResponses(inbox(), [command, other, command]),
    ).toEqual([]);
  });
  it("detaches and freezes rows without mutating caller snapshots", () => {
    const input = inbox(),
      result = optimisticBudgetInvitationResponses(input, []);
    expect(result).not.toBe(input.invitations);
    expect(result[0]).not.toBe(input.invitations[0]);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result[0])).toBe(true);
    input.invitations[0]!.budgetName = "Changed caller";
    input.invitations.splice(1, 1);
    expect(result).toHaveLength(2);
    expect(result[0]!.budgetName).toBe("Synthetic offer");
  });
  it("validates inbox and every command even without visible rows", () => {
    expect(() => optimisticBudgetInvitationResponses(null, [])).toThrow();
    expect(() =>
      optimisticBudgetInvitationResponses({ ...inbox(), invitations: [] }, [
        { ...command, expectedVersion: 0 },
      ]),
    ).toThrow();
    const expanded = { ...command, actorId: id(1) };
    expect(() =>
      optimisticBudgetInvitationResponses(inbox(), [expanded]),
    ).toThrow();
  });
});

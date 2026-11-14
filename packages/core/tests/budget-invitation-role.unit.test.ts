import { describe, expect, it } from "vitest";
import {
  budgetInvitationRoleCommandSchema,
  budgetInvitationRoleReceiptSchema,
  matchesBudgetInvitationRoleReceipt,
} from "../src/budget-invitation-role.js";
import { id } from "./fixtures.js";

const command = {
  command: "budget-invitation.role.set",
  requestId: id(10),
  budgetId: id(20),
  invitationId: id(30),
  role: "edit",
  expectedVersion: 1,
};
const receipt = {
  command: command.command,
  requestId: command.requestId,
  budgetId: command.budgetId,
  invitationId: command.invitationId,
  role: command.role,
  actorId: id(1),
  invitationVersion: 2,
  changedAt: "2026-11-14T12:00:00.000Z",
  scopeRevision: 1,
};

describe("exact pending invitation role intent contracts", () => {
  it("accepts a minimal role intent and historical committed receipt", () => {
    expect(budgetInvitationRoleCommandSchema.parse(command)).toEqual(command);
    expect(budgetInvitationRoleReceiptSchema.parse(receipt)).toEqual(receipt);
    expect(matchesBudgetInvitationRoleReceipt(command, receipt, id(1))).toBe(
      true,
    );
  });
  it.each(["view", "edit", "owner"])(
    "accepts pending %s without granting access",
    (role) => {
      expect(
        matchesBudgetInvitationRoleReceipt(
          { ...command, role },
          { ...receipt, role },
          id(1),
        ),
      ).toBe(true);
    },
  );
  it.each([
    { command: "budget-member.remove" },
    { requestId: "invalid" },
    { budgetId: null },
    { invitationId: "invalid" },
    { role: "administrator" },
    { role: null },
    { expectedVersion: 0 },
    { expectedVersion: 1.5 },
    { expectedVersion: "1" },
    { expectedVersion: Number.MAX_SAFE_INTEGER + 1 },
    { actorId: id(1) },
    { recipientId: id(2) },
    { token: "private" },
    { blocked: false },
  ])("rejects malformed or expanded command %#", (patch) => {
    expect(
      budgetInvitationRoleCommandSchema.safeParse({ ...command, ...patch })
        .success,
    ).toBe(false);
  });
  it.each([
    { command: "budget-invitation.accept" },
    { actorId: "invalid" },
    { role: "administrator" },
    { invitationVersion: 1 },
    { invitationVersion: Number.MAX_SAFE_INTEGER + 1 },
    { scopeRevision: 0 },
    { scopeRevision: Number.MAX_SAFE_INTEGER + 1 },
    { changedAt: "2026-02-30T12:00:00.000Z" },
    { changedAt: "2026-11-14T12:00:00Z" },
    { tokenDigest: "a".repeat(64) },
    { recipientEmail: "recipient@example.invalid" },
    { blocked: false },
  ])("rejects malformed or private receipt fields %#", (patch) => {
    expect(
      budgetInvitationRoleReceiptSchema.safeParse({ ...receipt, ...patch })
        .success,
    ).toBe(false);
  });
  it("refuses invalid inputs before binding fields", () => {
    expect(matchesBudgetInvitationRoleReceipt(null, receipt, id(1))).toBe(
      false,
    );
    expect(matchesBudgetInvitationRoleReceipt(command, null, id(1))).toBe(
      false,
    );
    expect(
      matchesBudgetInvitationRoleReceipt(command, receipt, "invalid"),
    ).toBe(false);
  });
  it.each([
    { actorId: id(2) },
    { requestId: id(11) },
    { budgetId: id(21) },
    { invitationId: id(31) },
    { role: "owner" },
    { invitationVersion: 3 },
  ])("binds every identity and exact version increment %#", (patch) => {
    expect(
      matchesBudgetInvitationRoleReceipt(
        command,
        { ...receipt, ...patch },
        id(1),
      ),
    ).toBe(false);
  });
  it("handles the safe integer boundary without acknowledging overflow or no-op", () => {
    const output = { ...receipt, invitationVersion: Number.MAX_SAFE_INTEGER };
    expect(
      matchesBudgetInvitationRoleReceipt(
        { ...command, expectedVersion: Number.MAX_SAFE_INTEGER - 1 },
        output,
        id(1),
      ),
    ).toBe(true);
    expect(
      matchesBudgetInvitationRoleReceipt(
        { ...command, expectedVersion: Number.MAX_SAFE_INTEGER },
        output,
        id(1),
      ),
    ).toBe(false);
    expect(
      matchesBudgetInvitationRoleReceipt(
        { ...command, expectedVersion: 2 },
        receipt,
        id(1),
      ),
    ).toBe(false);
  });
});

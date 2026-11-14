import { describe, expect, it } from "vitest";
import {
  budgetInvitationCancelCommandSchema,
  budgetInvitationCancelReceiptSchema,
  matchesBudgetInvitationCancelReceipt,
} from "../src/budget-invitation-cancel.js";
import { id } from "./fixtures.js";

const command = {
  command: "budget-invitation.cancel",
  requestId: id(10),
  budgetId: id(20),
  invitationId: id(30),
  expectedVersion: 1,
};
const receipt = {
  command: command.command,
  requestId: command.requestId,
  budgetId: command.budgetId,
  invitationId: command.invitationId,
  actorId: id(1),
  invitationVersion: 2,
  revokedAt: "2026-11-14T12:00:00.000Z",
  scopeRevision: 1,
};

describe("exact pending invitation cancellation contracts", () => {
  it("accepts a minimal cancellation and historical committed receipt", () => {
    expect(budgetInvitationCancelCommandSchema.parse(command)).toEqual(command);
    expect(budgetInvitationCancelReceiptSchema.parse(receipt)).toEqual(receipt);
    expect(matchesBudgetInvitationCancelReceipt(command, receipt, id(1))).toBe(
      true,
    );
  });
  it.each([
    { command: "budget-member.remove" },
    { requestId: "invalid" },
    { budgetId: null },
    { invitationId: "invalid" },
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
      budgetInvitationCancelCommandSchema.safeParse({ ...command, ...patch })
        .success,
    ).toBe(false);
  });
  it.each([
    { command: "budget-invitation.accept" },
    { actorId: "invalid" },
    { invitationVersion: 1 },
    { invitationVersion: Number.MAX_SAFE_INTEGER + 1 },
    { scopeRevision: 0 },
    { scopeRevision: Number.MAX_SAFE_INTEGER + 1 },
    { revokedAt: "2026-02-30T12:00:00.000Z" },
    { revokedAt: "2026-11-14T12:00:00Z" },
    { tokenDigest: "a".repeat(64) },
    { recipientEmail: "recipient@example.invalid" },
    { blocked: false },
  ])("rejects malformed or private receipt fields %#", (patch) => {
    expect(
      budgetInvitationCancelReceiptSchema.safeParse({ ...receipt, ...patch })
        .success,
    ).toBe(false);
  });
  it("refuses invalid inputs before binding fields", () => {
    expect(matchesBudgetInvitationCancelReceipt(null, receipt, id(1))).toBe(
      false,
    );
    expect(matchesBudgetInvitationCancelReceipt(command, null, id(1))).toBe(
      false,
    );
    expect(
      matchesBudgetInvitationCancelReceipt(command, receipt, "invalid"),
    ).toBe(false);
  });
  it.each([
    { actorId: id(2) },
    { requestId: id(11) },
    { budgetId: id(21) },
    { invitationId: id(31) },
    { invitationVersion: 3 },
  ])("binds every identity and exact version increment %#", (patch) => {
    expect(
      matchesBudgetInvitationCancelReceipt(
        command,
        { ...receipt, ...patch },
        id(1),
      ),
    ).toBe(false);
  });
  it("handles the safe integer boundary without acknowledging overflow or no-op", () => {
    const output = { ...receipt, invitationVersion: Number.MAX_SAFE_INTEGER };
    expect(
      matchesBudgetInvitationCancelReceipt(
        { ...command, expectedVersion: Number.MAX_SAFE_INTEGER - 1 },
        output,
        id(1),
      ),
    ).toBe(true);
    expect(
      matchesBudgetInvitationCancelReceipt(
        { ...command, expectedVersion: Number.MAX_SAFE_INTEGER },
        output,
        id(1),
      ),
    ).toBe(false);
    expect(
      matchesBudgetInvitationCancelReceipt(
        { ...command, expectedVersion: 2 },
        receipt,
        id(1),
      ),
    ).toBe(false);
  });
});

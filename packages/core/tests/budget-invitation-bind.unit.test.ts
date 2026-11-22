import { describe, expect, it } from "vitest";
import {
  budgetInvitationBindCommandSchema,
  budgetInvitationBindReceiptSchema,
  matchesBudgetInvitationBindReceipt,
} from "../src/budget-invitation-bind.js";
import { id } from "./fixtures.js";

const command = {
  command: "budget-invitation.bind",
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
  recipientId: id(2),
  actorId: id(1),
  invitationVersion: 2,
  boundAt: "2026-11-14T12:00:00.000Z",
  scopeRevision: 1,
};

describe("exact explicit invitation binding contracts", () => {
  it("accepts a minimal binding intent and historical committed receipt", () => {
    expect(budgetInvitationBindCommandSchema.parse(command)).toEqual(command);
    expect(budgetInvitationBindReceiptSchema.parse(receipt)).toEqual(receipt);
    expect(matchesBudgetInvitationBindReceipt(command, receipt, id(1))).toBe(
      true,
    );
  });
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
      budgetInvitationBindCommandSchema.safeParse({ ...command, ...patch })
        .success,
    ).toBe(false);
  });
  it.each([
    { command: "budget-invitation.accept" },
    { actorId: "invalid" },
    { recipientId: null },
    { recipientId: id(1) },
    { invitationVersion: 1 },
    { invitationVersion: Number.MAX_SAFE_INTEGER + 1 },
    { scopeRevision: 0 },
    { scopeRevision: Number.MAX_SAFE_INTEGER + 1 },
    { boundAt: "2026-02-30T12:00:00.000Z" },
    { boundAt: "2026-11-14T12:00:00Z" },
    { tokenDigest: "a".repeat(64) },
    { recipientEmail: "recipient@example.invalid" },
    { blocked: false },
  ])("rejects malformed or private receipt fields %#", (patch) => {
    expect(
      budgetInvitationBindReceiptSchema.safeParse({ ...receipt, ...patch })
        .success,
    ).toBe(false);
  });
  it("refuses invalid inputs before binding fields", () => {
    expect(matchesBudgetInvitationBindReceipt(null, receipt, id(1))).toBe(
      false,
    );
    expect(matchesBudgetInvitationBindReceipt(command, null, id(1))).toBe(
      false,
    );
    expect(
      matchesBudgetInvitationBindReceipt(command, receipt, "invalid"),
    ).toBe(false);
  });
  it.each([
    { actorId: id(4) },
    { requestId: id(11) },
    { budgetId: id(21) },
    { invitationId: id(31) },
    { invitationVersion: 3 },
  ])("binds every identity and exact version increment %#", (patch) => {
    expect(
      matchesBudgetInvitationBindReceipt(
        command,
        { ...receipt, ...patch },
        id(1),
      ),
    ).toBe(false);
  });
  it("handles the safe integer boundary without acknowledging overflow or no-op", () => {
    const output = { ...receipt, invitationVersion: Number.MAX_SAFE_INTEGER };
    expect(
      matchesBudgetInvitationBindReceipt(
        { ...command, expectedVersion: Number.MAX_SAFE_INTEGER - 1 },
        output,
        id(1),
      ),
    ).toBe(true);
    expect(
      matchesBudgetInvitationBindReceipt(
        { ...command, expectedVersion: Number.MAX_SAFE_INTEGER },
        output,
        id(1),
      ),
    ).toBe(false);
    expect(
      matchesBudgetInvitationBindReceipt(
        { ...command, expectedVersion: 2 },
        receipt,
        id(1),
      ),
    ).toBe(false);
  });
});

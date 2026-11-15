import { describe, expect, it } from "vitest";
import {
  budgetInvitationResponseCommandSchema,
  budgetInvitationResponseReceiptSchema,
  matchesBudgetInvitationResponseReceipt,
} from "../src/budget-invitation-response.js";
import { id } from "./fixtures.js";

const command = {
  command: "budget-invitation.respond",
  requestId: id(10),
  budgetId: id(20),
  invitationId: id(30),
  expectedVersion: 1,
  expectedRole: "edit",
  action: "accept",
  blockInviter: false,
};
const receipt = {
  command: command.command,
  requestId: command.requestId,
  budgetId: command.budgetId,
  invitationId: command.invitationId,
  actorId: id(2),
  role: "edit",
  action: "accept",
  blockInviter: false,
  memberVersion: 1,
  invitationVersion: 2,
  repliedAt: "2026-11-14T12:00:00.000Z",
  scopeRevision: 1,
};

describe("recipient response contracts", () => {
  it.each([
    ["accept", false, 1],
    ["decline", false, null],
    ["decline", true, null],
  ] as const)(
    "accepts %s with private blocking %s",
    (action, blockInviter, memberVersion) => {
      const input = { ...command, action, blockInviter };
      const output = { ...receipt, action, blockInviter, memberVersion };
      expect(budgetInvitationResponseCommandSchema.parse(input)).toEqual(input);
      expect(budgetInvitationResponseReceiptSchema.parse(output)).toEqual(
        output,
      );
      expect(matchesBudgetInvitationResponseReceipt(input, output, id(2))).toBe(
        true,
      );
    },
  );
  it.each([
    { command: "budget-invitation.bind" },
    { requestId: "invalid" },
    { budgetId: null },
    { invitationId: 1 },
    { expectedVersion: 0 },
    { expectedVersion: 1.5 },
    { expectedVersion: "1" },
    { expectedVersion: Number.MAX_SAFE_INTEGER + 1 },
    { expectedRole: "administrator" },
    { expectedRole: null },
    { expectedRole: undefined },
    { action: "reject" },
    { blockInviter: true },
    { blockInviter: null },
    { blockInviter: undefined },
    { blockInviter: "false" },
    { actorId: id(2) },
    { recipientId: id(2) },
    { role: "owner" },
    { notificationId: id(40) },
    { blockedUserId: id(1) },
    { token: "private" },
  ])("rejects malformed or expanded intent %#", (patch) => {
    expect(
      budgetInvitationResponseCommandSchema.safeParse({ ...command, ...patch })
        .success,
    ).toBe(false);
  });
  it.each([
    { command: "budget-invitation.bind" },
    { actorId: "invalid" },
    { memberVersion: null },
    { memberVersion: 2 },
    { action: "decline" },
    { blockInviter: true },
    { invitationVersion: 1 },
    { invitationVersion: Number.MAX_SAFE_INTEGER + 1 },
    { scopeRevision: 0 },
    { scopeRevision: Number.MAX_SAFE_INTEGER + 1 },
    { role: "administrator" },
    { repliedAt: "2026-02-30T12:00:00.000Z" },
    { repliedAt: "2026-11-14T12:00:00Z" },
    { blockedUserId: id(1) },
    { blockId: id(40) },
    { recipientEmail: "recipient@example.invalid" },
    { budgetRevision: 1 },
  ])("rejects malformed or expanded acknowledgement %#", (patch) => {
    expect(
      budgetInvitationResponseReceiptSchema.safeParse({ ...receipt, ...patch })
        .success,
    ).toBe(false);
  });
  it("refuses invalid trust-boundary inputs", () => {
    expect(matchesBudgetInvitationResponseReceipt(null, receipt, id(2))).toBe(
      false,
    );
    expect(matchesBudgetInvitationResponseReceipt(command, null, id(2))).toBe(
      false,
    );
    expect(
      matchesBudgetInvitationResponseReceipt(command, receipt, "invalid"),
    ).toBe(false);
  });
  it.each([
    { actorId: id(3) },
    { requestId: id(11) },
    { budgetId: id(21) },
    { invitationId: id(31) },
    { role: "owner" },
    { action: "decline", memberVersion: null },
    { invitationVersion: 3 },
  ])("binds every consent and identity field %#", (patch) => {
    expect(
      matchesBudgetInvitationResponseReceipt(
        command,
        { ...receipt, ...patch },
        id(2),
      ),
    ).toBe(false);
  });
  it("binds the private block choice for a decline", () => {
    expect(
      matchesBudgetInvitationResponseReceipt(
        { ...command, action: "decline", blockInviter: true },
        { ...receipt, action: "decline", memberVersion: null },
        id(2),
      ),
    ).toBe(false);
  });
  it("requires one safe version increment", () => {
    const output = { ...receipt, invitationVersion: Number.MAX_SAFE_INTEGER };
    expect(
      matchesBudgetInvitationResponseReceipt(
        { ...command, expectedVersion: Number.MAX_SAFE_INTEGER - 1 },
        output,
        id(2),
      ),
    ).toBe(true);
    expect(
      matchesBudgetInvitationResponseReceipt(
        { ...command, expectedVersion: Number.MAX_SAFE_INTEGER },
        output,
        id(2),
      ),
    ).toBe(false);
    expect(
      matchesBudgetInvitationResponseReceipt(
        { ...command, expectedVersion: 2 },
        receipt,
        id(2),
      ),
    ).toBe(false);
  });
});

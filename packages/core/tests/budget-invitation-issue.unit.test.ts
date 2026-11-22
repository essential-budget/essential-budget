import { describe, expect, it } from "vitest";
import {
  budgetInvitationIssueCommandSchema,
  budgetInvitationIssueReceiptSchema,
  matchesBudgetInvitationIssueReceipt,
} from "../src/budget-invitation-issue.js";
import { id } from "./fixtures.js";
const command = {
  command: "budget-invitation.issue",
  requestId: id(10),
  budgetId: id(20),
  email: "recipient@example.invalid",
  role: "view",
};
const receipt = {
  ...command,
  actorId: id(1),
  invitationId: id(30),
  recipientId: id(2),
  created: true,
  invitationVersion: 1,
  createdAt: "2026-11-14T12:00:00.000Z",
  expiresAt: null,
  scopeRevision: 1,
};
describe("named invitation issuance contracts", () => {
  it.each(["view", "edit", "owner"])(
    "confirms new %s intent without a token or fabricated expiry",
    (role) => {
      expect(
        budgetInvitationIssueCommandSchema.parse({ ...command, role }),
      ).toEqual({ ...command, role });
      expect(
        matchesBudgetInvitationIssueReceipt(
          { ...command, role },
          { ...receipt, role },
          id(1),
        ),
      ).toBe(true);
    },
  );
  it("normalizes owner email input and retains strict canonical output", () => {
    const input = { ...command, email: "  RECIPIENT@EXAMPLE.INVALID  " };
    expect(budgetInvitationIssueCommandSchema.parse(input)).toEqual(command);
    expect(matchesBudgetInvitationIssueReceipt(input, receipt, id(1))).toBe(
      true,
    );
    expect(
      budgetInvitationIssueReceiptSchema.safeParse({
        ...receipt,
        email: "RECIPIENT@EXAMPLE.INVALID",
      }).success,
    ).toBe(false);
  });
  it("accepts explicitly unbound new intent and historical existing metadata", () => {
    expect(
      matchesBudgetInvitationIssueReceipt(
        command,
        { ...receipt, recipientId: null },
        id(1),
      ),
    ).toBe(true);
    expect(
      matchesBudgetInvitationIssueReceipt(
        command,
        {
          ...receipt,
          created: false,
          invitationVersion: 3,
          expiresAt: "2026-12-01T00:00:00.000Z",
        },
        id(1),
      ),
    ).toBe(true);
    expect(
      matchesBudgetInvitationIssueReceipt(
        command,
        { ...receipt, created: false },
        id(1),
      ),
    ).toBe(true);
  });
  it.each([
    null,
    [],
    {},
    { ...command, command: "budget-invitation.accept" },
    { ...command, email: null },
    { ...command, email: "invalid" },
    { ...command, email: "a".repeat(245) + "@example.invalid" },
    { ...command, role: "administrator" },
    { ...command, requestId: "invalid" },
    { ...command, budgetId: null },
    { ...command, recipientId: id(2) },
    { ...command, expiresAt: null },
    { ...command, actorId: id(1) },
    { ...command, blocked: false },
    { ...command, token: "private" },
  ])("refuses malformed or expanded command %#", (input) => {
    expect(budgetInvitationIssueCommandSchema.safeParse(input).success).toBe(
      false,
    );
  });
  it.each([
    { invitationId: "invalid" },
    { recipientId: "invalid" },
    { recipientId: id(1) },
    { created: "true" },
    { created: true, invitationVersion: 2 },
    { created: true, expiresAt: "2026-12-01T00:00:00.000Z" },
    { created: false, expiresAt: "2026-11-14T12:00:00.000Z" },
    { created: false, expiresAt: "2026-11-13T12:00:00.000Z" },
    { createdAt: "2026-02-30T00:00:00.000Z" },
    { expiresAt: "2026-11-14T12:00:00Z" },
    { invitationVersion: 0 },
    { invitationVersion: Number.MAX_SAFE_INTEGER + 1 },
    { scopeRevision: 0 },
    { scopeRevision: Number.MAX_SAFE_INTEGER + 1 },
    { role: "administrator" },
    { email: "invalid" },
    { email: "a".repeat(245) + "@example.invalid" },
    { tokenDigest: "a".repeat(64) },
    { blocked: false },
    { deliveryQueued: true },
  ])("refuses impossible or private receipt %#", (patch) => {
    expect(
      budgetInvitationIssueReceiptSchema.safeParse({ ...receipt, ...patch })
        .success,
    ).toBe(false);
  });
  it("refuses invalid matching inputs before comparing identities", () => {
    expect(matchesBudgetInvitationIssueReceipt(null, receipt, id(1))).toBe(
      false,
    );
    expect(matchesBudgetInvitationIssueReceipt(command, null, id(1))).toBe(
      false,
    );
    expect(
      matchesBudgetInvitationIssueReceipt(command, receipt, "invalid"),
    ).toBe(false);
  });
  it.each([
    { actorId: id(3) },
    { requestId: id(11) },
    { budgetId: id(21) },
    { role: "edit" },
    { email: "another@example.invalid" },
  ])("binds each requested identity and intent field %#", (patch) => {
    expect(
      matchesBudgetInvitationIssueReceipt(
        command,
        { ...receipt, ...patch },
        id(1),
      ),
    ).toBe(false);
  });
  it("retains safe historical version and scope bounds without rounding", () => {
    expect(
      matchesBudgetInvitationIssueReceipt(
        command,
        {
          ...receipt,
          created: false,
          invitationVersion: Number.MAX_SAFE_INTEGER,
          scopeRevision: Number.MAX_SAFE_INTEGER,
        },
        id(1),
      ),
    ).toBe(true);
  });
});

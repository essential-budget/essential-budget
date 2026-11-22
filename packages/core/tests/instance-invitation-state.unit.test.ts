import { expect, it } from "vitest";
import {
  instanceInvitationIntentSummary,
  instanceInvitationLifecycle,
  instanceInvitationIssueStatus,
  sameInstanceInvitationCommand,
} from "../src/instance-invitation-state.js";
import { id } from "./fixtures.js";

const issue = {
  command: "instance-invitation.issue",
  requestId: id(100),
  tokenDigest: "ab".repeat(32),
};
const revoke = {
  command: "instance-invitation.revoke",
  requestId: id(101),
  invitationId: id(10),
  expectedVersion: 1,
};
const receipt = {
  command: "instance-invitation.issue",
  requestId: id(100),
  actorId: id(1),
  instanceId: id(3),
  invitationId: id(10),
  invitationVersion: 1,
  role: "member",
  scopeRevision: 17,
  createdAt: "2026-11-15T00:00:00.000Z",
  expiresAt: "2026-11-22T00:00:00.000Z",
};
const row = {
  id: id(10),
  createdBy: id(1),
  createdAt: receipt.createdAt,
  expiresAt: receipt.expiresAt,
  acceptedAt: null,
  revokedAt: null,
  declinedAt: null,
  version: 1,
};
const input = { receipt, row, complete: true, now: "2026-11-16T00:00:00.000Z" };

it("classifies current rows without a historical issue receipt", () => {
  expect(instanceInvitationLifecycle(row, input.now)).toBe("pending");
  expect(instanceInvitationLifecycle(row, row.expiresAt)).toBe("expired");
  for (const status of ["accepted", "revoked", "declined"] as const) {
    expect(
      instanceInvitationLifecycle(
        { ...row, [status + "At"]: input.now, version: 2 },
        row.expiresAt,
      ),
    ).toBe(status);
  }
});
it.each([
  [null, input.now],
  [row, "not-an-instant"],
  [{ ...row, token: "private" }, input.now],
  [{ ...row, acceptedAt: input.now, revokedAt: input.now }, input.now],
])(
  "refuses malformed lifecycle rows and instants without retaining secrets %#",
  (value, now) => {
    expect(() => instanceInvitationLifecycle(value, now)).toThrow(
      "invalid_input",
    );
  },
);

it("exposes only frozen safe original intent without digest or bearer material", () => {
  expect(instanceInvitationIntentSummary(issue)).toEqual({
    command: issue.command,
    requestId: issue.requestId,
  });
  const summary = instanceInvitationIntentSummary(revoke);
  expect(summary).toEqual(revoke);
  expect(summary).not.toBe(revoke);
  expect(Object.isFrozen(summary)).toBe(true);
  expect(JSON.stringify(instanceInvitationIntentSummary(issue))).not.toContain(
    issue.tokenDigest,
  );
  expect(Object.isFrozen(instanceInvitationIntentSummary(issue))).toBe(true);
});
it.each([
  null,
  {},
  { ...issue, token: "private" },
  { ...revoke, expectedVersion: 0 },
])(
  "rejects invalid observable intent without retaining its input %#",
  (value) => {
    try {
      instanceInvitationIntentSummary(value);
      throw new Error("Expected refusal");
    } catch (error) {
      expect(error).toMatchObject({ code: "invalid_input" });
      expect(error).not.toHaveProperty("cause");
      expect(JSON.stringify(error)).not.toContain("private");
    }
  },
);
it("matches strict canonical issue and revoke intent independently of property order", () => {
  expect(
    sameInstanceInvitationCommand(issue, {
      tokenDigest: issue.tokenDigest,
      requestId: issue.requestId,
      command: issue.command,
    }),
  ).toBe(true);
  expect(sameInstanceInvitationCommand(revoke, { ...revoke })).toBe(true);
});
it.each([
  [null, issue],
  [issue, null],
  [issue, { ...issue, requestId: id(102) }],
  [issue, { ...revoke, requestId: issue.requestId }],
  [issue, { ...issue, tokenDigest: "cd".repeat(32) }],
  [revoke, { ...issue, requestId: revoke.requestId }],
  [revoke, { ...revoke, invitationId: id(11) }],
  [revoke, { ...revoke, expectedVersion: 2 }],
  [issue, { ...issue, token: "private" }],
])("refuses changed or expanded original commands %#", (left, right) => {
  expect(sameInstanceInvitationCommand(left, right)).toBe(false);
});
it("keeps expiry explicit and treats equality with expiry as expired", () => {
  expect(instanceInvitationIssueStatus(input)).toBe("pending");
  expect(
    instanceInvitationIssueStatus({
      ...input,
      now: "2026-11-21T23:59:59.999Z",
    }),
  ).toBe("pending");
  expect(
    instanceInvitationIssueStatus({ ...input, now: receipt.expiresAt }),
  ).toBe("expired");
  expect(
    instanceInvitationIssueStatus({
      ...input,
      now: "2027-01-01T00:00:00.000Z",
    }),
  ).toBe("expired");
});
it("distinguishes incomplete discovery from an absent row in a complete read", () => {
  expect(
    instanceInvitationIssueStatus({ ...input, row: null, complete: false }),
  ).toBe("unknown");
  expect(
    instanceInvitationIssueStatus({ ...input, row: null, complete: true }),
  ).toBe("missing");
});
it.each([
  { id: id(11) },
  { createdBy: id(2) },
  { createdAt: "2026-11-14T00:00:00.000Z" },
  { expiresAt: "2026-11-23T00:00:00.000Z" },
  { version: 2 },
])("refuses changed lifecycle identity or version %#", (patch) => {
  expect(
    instanceInvitationIssueStatus({ ...input, row: { ...row, ...patch } }),
  ).toBe("changed");
});
it.each(["accepted", "revoked", "declined"] as const)(
  "retains %s terminal state ahead of expiry",
  (kind) => {
    expect(
      instanceInvitationIssueStatus({
        ...input,
        now: "2027-01-01T00:00:00.000Z",
        row: { ...row, [kind + "At"]: input.now, version: 2 },
      }),
    ).toBe(kind);
  },
);
it.each([
  null,
  {},
  { ...input, now: "invalid" },
  { ...input, complete: null },
  { ...input, receipt: { ...receipt, token: "private" } },
  { ...input, row: { ...row, acceptedAt: input.now, revokedAt: input.now } },
  { ...input, row: { ...row, tokenDigest: issue.tokenDigest } },
])("rejects malformed or capability-bearing lifecycle input %#", (value) => {
  expect(() => instanceInvitationIssueStatus(value)).toThrow("invalid_input");
});

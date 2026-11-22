import { expect, it } from "vitest";
import {
  instanceInvitationCommandSchema,
  instanceInvitationReceiptSchema,
  matchesInstanceInvitationReceipt,
} from "../src/instance-invitation-commands.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = id(1),
  instance = id(2);
const issue = {
  command: "instance-invitation.issue",
  requestId: id(3),
  tokenDigest: "ab".repeat(32),
};
const revoke = {
  command: "instance-invitation.revoke",
  requestId: id(4),
  invitationId: id(5),
  expectedVersion: 1,
};
const issued = {
  command: issue.command,
  requestId: issue.requestId,
  actorId: actor,
  instanceId: instance,
  invitationId: id(5),
  invitationVersion: 1,
  role: "member",
  scopeRevision: 4,
  createdAt: "2026-10-31T12:00:00.000Z",
  expiresAt: "2026-11-07T12:00:00.000Z",
};
const revoked = {
  command: revoke.command,
  requestId: revoke.requestId,
  actorId: actor,
  instanceId: instance,
  invitationId: id(5),
  invitationVersion: 2,
  scopeRevision: 5,
  revokedAt: "2026-11-01T12:00:00.000Z",
};
it.each([
  [issue, issued],
  [revoke, revoked],
])("accepts exact instance and actor history %#", (input, output) => {
  expect(instanceInvitationCommandSchema.parse(input)).toEqual(input);
  expect(instanceInvitationReceiptSchema.parse(output)).toEqual(output);
  expect(matchesInstanceInvitationReceipt(input, output, actor, instance)).toBe(
    true,
  );
});
it.each([
  null,
  [],
  {},
  { ...issue, command: "instance-invitation.accept" },
  { ...issue, actorId: actor },
  { ...issue, instanceId: instance },
  { ...issue, role: "administrator" },
  { ...issue, expiresAt: issued.expiresAt },
  { ...issue, password: "synthetic" },
  { ...issue, token: "ab".repeat(32) },
  { ...issue, requestId: "invalid" },
  ...[
    null,
    1,
    "ab".repeat(31),
    "ab".repeat(33),
    "AB".repeat(32),
    "g".repeat(64),
    "a".repeat(64) + "\n",
  ].map((tokenDigest) => ({ ...issue, tokenDigest })),
  { ...revoke, tokenDigest: issue.tokenDigest },
  { ...revoke, invitationId: "invalid" },
  ...[0, -1, 1.5, "1", Number.MAX_SAFE_INTEGER + 1].map((expectedVersion) => ({
    ...revoke,
    expectedVersion,
  })),
])("rejects malformed or authority-bearing command %#", (input) => {
  expect(instanceInvitationCommandSchema.safeParse(input).success).toBe(false);
  expect(matchesInstanceInvitationReceipt(input, issued, actor, instance)).toBe(
    false,
  );
});
it.each([
  null,
  {},
  { ...issued, tokenDigest: issue.tokenDigest },
  { ...issued, role: "administrator" },
  { ...issued, invitationVersion: 2 },
  { ...issued, scopeRevision: 0 },
  { ...issued, scopeRevision: Number.MAX_SAFE_INTEGER + 1 },
  { ...issued, createdAt: "2026-10-31" },
  { ...issued, expiresAt: issued.createdAt },
  { ...issued, expiresAt: "2026-11-07T13:00:00.000Z" },
  { ...issued, expiresAt: "2026-11-07T11:00:00.000Z" },
  { ...issued, expiresAt: "2026-11-07T12:00:00.001Z" },
  { ...revoked, invitationVersion: 1 },
  { ...revoked, invitationVersion: Number.MAX_SAFE_INTEGER + 1 },
  { ...revoked, revokedAt: null },
  { ...revoked, role: "member" },
])("rejects malformed or inconsistent receipt %#", (output) => {
  expect(instanceInvitationReceiptSchema.safeParse(output).success).toBe(false);
  expect(matchesInstanceInvitationReceipt(issue, output, actor, instance)).toBe(
    false,
  );
});
it("rejects invalid or substituted actor, instance, request and command", () => {
  for (const value of [null, "invalid", id(8)]) {
    expect(
      matchesInstanceInvitationReceipt(issue, issued, value, instance),
    ).toBe(false);
    expect(matchesInstanceInvitationReceipt(issue, issued, actor, value)).toBe(
      false,
    );
  }
  expect(
    matchesInstanceInvitationReceipt(
      issue,
      { ...issued, requestId: id(8) },
      actor,
      instance,
    ),
  ).toBe(false);
  expect(
    matchesInstanceInvitationReceipt(
      issue,
      { ...revoked, requestId: issue.requestId },
      actor,
      instance,
    ),
  ).toBe(false);
  expect(
    matchesInstanceInvitationReceipt(
      revoke,
      { ...issued, requestId: revoke.requestId },
      actor,
      instance,
    ),
  ).toBe(false);
});
it("binds the exact revoked invitation and increment without overflow", () => {
  expect(
    matchesInstanceInvitationReceipt(
      revoke,
      { ...revoked, invitationId: id(8) },
      actor,
      instance,
    ),
  ).toBe(false);
  expect(
    matchesInstanceInvitationReceipt(
      revoke,
      { ...revoked, invitationVersion: 3 },
      actor,
      instance,
    ),
  ).toBe(false);
  expect(
    matchesInstanceInvitationReceipt(
      { ...revoke, expectedVersion: Number.MAX_SAFE_INTEGER },
      { ...revoked, invitationVersion: Number.MAX_SAFE_INTEGER },
      actor,
      instance,
    ),
  ).toBe(false);
  expect(
    matchesInstanceInvitationReceipt(
      { ...revoke, expectedVersion: Number.MAX_SAFE_INTEGER - 1 },
      { ...revoked, invitationVersion: Number.MAX_SAFE_INTEGER },
      actor,
      instance,
    ),
  ).toBe(true);
});
it("parses detached values without changing caller intent or committed history", () => {
  const input = structuredClone(issue),
    output = structuredClone(issued);
  const parsed = instanceInvitationCommandSchema.parse(input);
  const confirmed = instanceInvitationReceiptSchema.parse(output);
  parsed.requestId = id(8);
  confirmed.instanceId = id(8);
  expect(input).toEqual(issue);
  expect(output).toEqual(issued);
});

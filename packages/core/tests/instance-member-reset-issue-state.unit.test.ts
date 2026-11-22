import { expect, it } from "vitest";
import {
  instanceMemberResetIssueFromSelection as issue,
  instanceMemberResetIssuedMaterial as material,
  instanceMemberResetTokenMaterialSchema,
} from "../src/instance-member-reset-issue-state.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const selection = {
  status: "found",
  actorId: id(1),
  instanceId: id(3),
  email: "member@example.test",
  target: {
    userId: id(2),
    userVersion: 2,
    membershipVersion: 1,
    email: "member@example.test",
    role: "member",
    active: true,
  },
};
const input = {
    requestId: id(4),
    selection,
    actorId: id(1),
    instanceId: id(3),
    tokenDigest: "ab".repeat(32),
  },
  token = "cd".repeat(32),
  receipt = {
    command: "instance-member-reset.issue",
    requestId: id(4),
    resetId: id(5),
    instanceId: id(3),
    actorId: id(1),
    target: {
      userId: id(2),
      userVersion: 2,
      membershipVersion: 1,
      email: "member@example.test",
    },
    issuedAt: "2026-11-16T12:00:00.000Z",
    expiresAt: "2026-11-16T12:30:00.000Z",
    scopeRevision: 1,
  };
it("captures the eligible member selection as a deeply immutable digest-only command", () => {
  const mutable = structuredClone(input),
    result = issue(mutable);
  mutable.selection.target.userVersion = 9;
  expect(result).toEqual({
    command: receipt.command,
    requestId: input.requestId,
    target: receipt.target,
    tokenDigest: input.tokenDigest,
  });
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result.target)).toBe(true);
});
it.each([
  null,
  {},
  { ...input, token: "private" },
  { ...input, requestId: "bad" },
  { ...input, actorId: "bad" },
  { ...input, instanceId: "bad" },
  { ...input, tokenDigest: "bad" },
  { ...input, selection: null },
  { ...input, selection: { ...selection, email: "other@example.test" } },
])("refuses malformed or private selection input %#", (value) => {
  expect(() => issue(value)).toThrow("invalid_input");
});
it.each([
  { ...selection, actorId: id(9) },
  { ...selection, instanceId: id(9) },
  {
    status: "not-found",
    actorId: id(1),
    instanceId: id(3),
    email: selection.email,
  },
  {
    status: "ambiguous",
    actorId: id(1),
    instanceId: id(3),
    email: selection.email,
  },
  { ...selection, target: { ...selection.target, active: false } },
  { ...selection, target: { ...selection.target, role: "administrator" } },
  { ...selection, target: { ...selection.target, userId: id(1) } },
])(
  "refuses foreign, missing, ambiguous, inactive, administrator or self selection %#",
  (value) => {
    expect(() => issue({ ...input, selection: value })).toThrow("denied");
  },
);
it("returns bounded transient material without claiming active grant authority", () => {
  for (const now of [receipt.issuedAt, "2026-11-16T12:29:59.999Z"]) {
    const result = material(receipt, token, now);
    expect(result).toEqual({
      resetId: receipt.resetId,
      token,
      expiresAt: receipt.expiresAt,
    });
    expect(Object.isFrozen(result)).toBe(true);
  }
});
it.each([
  "2026-11-16T11:59:59.999Z",
  receipt.expiresAt,
  "2026-11-16T13:00:00.000Z",
])("refuses time outside original issuance %s", (now) => {
  expect(() => material(receipt, token, now)).toThrow("denied");
});
it.each([
  [null, token, receipt.issuedAt],
  [receipt, "bad", receipt.issuedAt],
  [receipt, token, "bad"],
])("refuses malformed transient material %#", (value, capability, now) => {
  expect(() => material(value, capability, now)).toThrow("invalid_input");
});
it("validates detached temporary material and refuses extra secret fields", () => {
  const input = { token, tokenDigest: "ab".repeat(32) },
    value = instanceMemberResetTokenMaterialSchema.parse(input);
  input.token = "ef".repeat(32);
  expect(value.token).toBe(token);
  expect(Object.isFrozen(value)).toBe(true);
  for (const invalid of [
    { ...value, password: "private" },
    { ...value, token: "bad" },
    { ...value, tokenDigest: "bad" },
  ])
    expect(
      instanceMemberResetTokenMaterialSchema.safeParse(invalid).success,
    ).toBe(false);
});

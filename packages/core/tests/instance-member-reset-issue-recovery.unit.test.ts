import { describe, expect, it } from "vitest";
import {
  parseInstanceMemberResetIssueRecord as parse,
  mergeInstanceMemberResetIssueRecords as merge,
} from "../src/instance-member-reset-issue-recovery.js";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const scope = {
  projectReference: "a".repeat(20),
  instanceId: id(3),
  actorId: id(1),
};
const intent = {
  command: "instance-member-reset.issue",
  requestId: id(4500),
  target: {
    userId: id(2),
    userVersion: 2,
    membershipVersion: 1,
    email: "member2@example.test",
  },
  tokenDigest: "ab".repeat(32),
};
const receipt = {
  command: intent.command,
  requestId: intent.requestId,
  resetId: id(4501),
  instanceId: scope.instanceId,
  actorId: scope.actorId,
  target: intent.target,
  issuedAt: "2026-11-16T12:00:00.000Z",
  expiresAt: "2026-11-16T12:30:00.000Z",
  scopeRevision: 1,
};
const original = { version: 1, scope, intent, receipt: null },
  observed = { ...original, receipt };

describe("durable member reset issuance originals", () => {
  it("captures deeply immutable exact inputs and historical receipts", () => {
    const input = structuredClone(observed),
      result = parse(input);
    input.intent.target.email = "changed@example.test";
    input.scope.actorId = id(9);
    input.receipt.resetId = id(9);
    expect(result).toEqual(observed);
    for (const value of [
      result,
      result.scope,
      result.intent,
      result.intent.target,
      result.receipt,
      result.receipt?.target,
    ])
      expect(Object.isFrozen(value)).toBe(true);
    expect(parse(original).receipt).toBeNull();
  });
  it.each([
    null,
    {},
    { ...original, version: 2 },
    { ...original, receipt: undefined },
    { ...original, scope: { ...scope, projectReference: "bad" } },
    { ...original, scope: { ...scope, sessionId: id(9) } },
    { ...original, token: "private" },
    { ...original, intent: { ...intent, token: "private" } },
    { ...original, intent: { ...intent, password: "private" } },
    { ...original, intent: { ...intent, tokenDigest: "bad" } },
    {
      ...original,
      intent: { ...intent, target: { ...intent.target, password: "private" } },
    },
    { ...observed, receipt: { ...receipt, token: "private" } },
    { ...observed, receipt: { ...receipt, tokenDigest: intent.tokenDigest } },
    ...["actorId", "instanceId", "requestId"].map((key) => ({
      ...observed,
      receipt: { ...receipt, [key]: id(9) },
    })),
    ...[
      { userId: id(9) },
      { userVersion: 3 },
      { membershipVersion: 2 },
      { email: "other@example.test" },
    ].map((target) => ({
      ...observed,
      receipt: { ...receipt, target: { ...receipt.target, ...target } },
    })),
  ])(
    "refuses malformed, private or mismatched persisted material %#",
    (input) => {
      expect(() => parse(input)).toThrow("invalid_input");
    },
  );
  it("never erases or changes an issuance when a later read is absent", () => {
    expect(merge(original, original)).toEqual(original);
    expect(merge(original, observed)).toEqual(observed);
    expect(merge(observed, original)).toEqual(observed);
    expect(merge(observed, observed)).toEqual(observed);
  });
  it.each(["projectReference", "instanceId", "actorId"])(
    "refuses a different %s",
    (key) => {
      const other = {
        ...original,
        scope: {
          ...scope,
          [key]: key === "projectReference" ? "b".repeat(20) : id(9),
        },
      };
      expect(() => merge(original, other)).toThrow(
        "duplicate_request_mismatch",
      );
    },
  );
  it.each([
    { requestId: id(9) },
    { tokenDigest: "cd".repeat(32) },
    ...[
      { userId: id(9) },
      { userVersion: 3 },
      { membershipVersion: 2 },
      { email: "other@example.test" },
    ].map((target) => ({ target: { ...intent.target, ...target } })),
  ])("refuses changed original intent %#", (change) => {
    expect(() =>
      merge(original, { ...original, intent: { ...intent, ...change } }),
    ).toThrow("duplicate_request_mismatch");
  });
  it.each([
    { resetId: id(9) },
    { scopeRevision: 2 },
    {
      issuedAt: "2026-11-16T12:00:01.000Z",
      expiresAt: "2026-11-16T12:30:01.000Z",
    },
  ])("refuses contradictory historical receipts %#", (change) => {
    expect(() =>
      merge(observed, { ...observed, receipt: { ...receipt, ...change } }),
    ).toThrow("invalid_input");
  });
  it("normalizes field order before comparing identical originals", () => {
    const reversed = Object.fromEntries(Object.entries(observed).reverse());
    expect(
      merge(observed, {
        ...reversed,
        intent: Object.fromEntries(Object.entries(intent).reverse()),
      }),
    ).toEqual(observed);
  });
});

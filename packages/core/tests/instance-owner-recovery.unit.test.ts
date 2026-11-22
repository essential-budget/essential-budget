import { describe, expect, it } from "vitest";
import {
  instanceOwnerRecoveryIntent,
  matchesInstanceOwnerRecoveryLookup,
  matchesInstanceOwnerRecoveryReceipt,
  parseInstanceOwnerRecoveryIntent,
  parseInstanceOwnerRecoveryLookupResult,
  parseInstanceOwnerRecoveryReceipt,
  parseInstanceOwnerRecoveryRequest,
} from "../src/instance-owner-recovery.js";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const projectReference = "a".repeat(20),
  managementToken = "sbp_fc_" + "m".repeat(48);
const target = {
  userId: id(1),
  userVersion: 2,
  membershipVersion: 3,
  email: "owner@example.test",
};
const lookup = {
  command: "instance-owner-recovery.lookup",
  projectReference,
  managementToken,
  requestId: id(2),
  email: target.email,
};
const result = {
  command: lookup.command,
  projectReference,
  requestId: lookup.requestId,
  instanceId: id(3),
  email: target.email,
  status: "found",
  target,
};
const intent = {
  command: "instance-owner-recovery.issue",
  projectReference,
  instanceId: id(3),
  requestId: id(4),
  target,
  tokenDigest: "a".repeat(64),
};
const issue = { ...intent, managementToken };
const read = { ...issue, command: "instance-owner-recovery.read" };
const receipt = {
  command: intent.command,
  projectReference,
  instanceId: id(3),
  requestId: id(4),
  target,
  resetId: id(5),
  issuedAt: "2026-11-16T12:00:00.000Z",
  expiresAt: "2026-11-16T12:30:00.000Z",
  scopeRevision: 6,
};

function safeFailure(call: () => unknown) {
  expect(call).toThrowError("invalid_input");
  try {
    call();
  } catch (error) {
    expect(JSON.stringify(error)).not.toContain(managementToken);
    expect(String(error)).not.toContain(target.email);
  }
}

describe("management-authority recovery portable contract", () => {
  it("normalizes only lookup email and keeps credentials transient and unchanged", () => {
    expect(
      parseInstanceOwnerRecoveryRequest(
        { ...lookup, email: " OWNER@EXAMPLE.TEST " },
        projectReference,
      ),
    ).toEqual(lookup);
    for (const request of [lookup, issue, read]) {
      const input = { ...request },
        parsed = parseInstanceOwnerRecoveryRequest(input, projectReference);
      input.managementToken = "changed";
      expect(parsed).toEqual(request);
      expect(Object.isFrozen(parsed)).toBe(true);
    }
    expect(
      parseInstanceOwnerRecoveryRequest(
        { ...lookup, managementToken: "x".repeat(8192) },
        projectReference,
      ).managementToken,
    ).toHaveLength(8192);
  });

  it.each(
    [
      null,
      {},
      [],
      { ...lookup, command: "instance-owner-recovery.redeem" },
      { ...lookup, projectReference: "b".repeat(20) },
      { ...lookup, requestId: "bad" },
      { ...lookup, email: "bad" },
      { ...lookup, managementToken: "" },
      { ...lookup, managementToken: "x".repeat(8193) },
      { ...lookup, managementToken: " token" },
      { ...lookup, managementToken: "token\r\nInjected: value" },
      { ...lookup, managementToken: "tökén" },
      { ...lookup, managementToken: "token\u007f" },
      { ...lookup, secretKey: "private" },
      { ...issue, password: "private" },
      { ...read, token: "private" },
      { ...issue, actorId: id(8) },
      { ...issue, target: { ...target, email: "OWNER@example.test" } },
      {
        ...issue,
        target: { ...target, userVersion: Number.MAX_SAFE_INTEGER + 1 },
      },
      { ...issue, target: { ...target, membershipVersion: 0 } },
      { ...issue, tokenDigest: "A".repeat(64) },
      { ...issue, instanceId: "bad" },
    ].map((value) => ({ value })),
  )(
    "rejects malformed or private/foreign request input %# without echo",
    ({ value }) => {
      safeFailure(() =>
        parseInstanceOwnerRecoveryRequest(value, projectReference),
      );
    },
  );

  it("requires a validated configured project before accepting any credential", () => {
    for (const expected of [
      null,
      "",
      "A".repeat(20),
      projectReference + "/api-keys",
    ])
      safeFailure(() => parseInstanceOwnerRecoveryRequest(lookup, expected));
  });

  it("captures a detached digest-only original from issuance or an original read", () => {
    for (const request of [issue, read]) {
      const input = { ...request, target: { ...target } },
        original = instanceOwnerRecoveryIntent(input, projectReference);
      input.target.userVersion = 99;
      expect(original).toEqual(intent);
      expect(Object.isFrozen(original)).toBe(true);
      expect(Object.isFrozen(original.target)).toBe(true);
      expect(JSON.stringify(original)).not.toContain(managementToken);
      expect(JSON.stringify(original)).not.toContain("managementToken");
    }
    safeFailure(() => instanceOwnerRecoveryIntent(lookup, projectReference));
    safeFailure(() => instanceOwnerRecoveryIntent(null, projectReference));
    for (const input of [null, issue, read, { ...intent, token: "private" }])
      safeFailure(() => parseInstanceOwnerRecoveryIntent(input));
    expect(parseInstanceOwnerRecoveryIntent(intent)).toEqual(intent);
  });

  it.each(["not-found", "ambiguous", "ineligible"])(
    "keeps %s results free of a guessed identity",
    (status) => {
      const value = {
        command: result.command,
        projectReference,
        requestId: result.requestId,
        instanceId: result.instanceId,
        email: result.email,
        status,
      };
      const parsed = parseInstanceOwnerRecoveryLookupResult(value);
      expect(parsed).toEqual(value);
      expect(Object.isFrozen(parsed)).toBe(true);
      expect(matchesInstanceOwnerRecoveryLookup(lookup, parsed)).toBe(true);
      safeFailure(() =>
        parseInstanceOwnerRecoveryLookupResult({ ...value, target }),
      );
    },
  );

  it("captures an immutable eligible target without inventing an application actor", () => {
    const input = { ...result, target: { ...target } },
      parsed = parseInstanceOwnerRecoveryLookupResult(input);
    input.target.email = "different@example.test";
    expect(parsed).toEqual(result);
    expect(Object.isFrozen(parsed)).toBe(true);
    if (parsed.status !== "found")
      throw new Error("Synthetic eligible result required");
    expect(Object.isFrozen(parsed.target)).toBe(true);
    expect(matchesInstanceOwnerRecoveryLookup(lookup, result)).toBe(true);
    for (const value of [
      null,
      { ...result, actorId: id(9) },
      { ...result, target: { ...target, email: "other@example.test" } },
      { ...result, managementToken },
    ])
      safeFailure(() => parseInstanceOwnerRecoveryLookupResult(value));
  });

  it.each([
    [null, result],
    [issue, result],
    [lookup, null],
    [lookup, { ...result, projectReference: "b".repeat(20) }],
    [lookup, { ...result, requestId: id(99) }],
    [{ ...lookup, email: "other@example.test" }, result],
  ])("rejects uncorrelated lookup pair %#", (input, output) => {
    expect(matchesInstanceOwnerRecoveryLookup(input, output)).toBe(false);
  });

  it("detaches immutable historical issuance with the shared 30-minute lifetime", () => {
    const input = { ...receipt, target: { ...target } },
      parsed = parseInstanceOwnerRecoveryReceipt(input);
    input.target.membershipVersion = 50;
    expect(parsed).toEqual(receipt);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed.target)).toBe(true);
    expect(matchesInstanceOwnerRecoveryReceipt(intent, parsed)).toBe(true);
    expect(
      parseInstanceOwnerRecoveryReceipt({
        ...receipt,
        issuedAt: "2026-11-16T23:45:00.000Z",
        expiresAt: "2026-11-17T00:15:00.000Z",
      }).resetId,
    ).toBe(receipt.resetId);
  });

  it.each([
    null,
    { ...receipt, actorId: id(9) },
    { ...receipt, tokenDigest: intent.tokenDigest },
    { ...receipt, managementToken },
    { ...receipt, secretKey: "private" },
    { ...receipt, expiresAt: "2026-11-16T12:29:59.999Z" },
    { ...receipt, expiresAt: "2026-11-16T12:30:00.001Z" },
    { ...receipt, expiresAt: "2026-11-16T11:30:00.000Z" },
    { ...receipt, scopeRevision: 0 },
  ])("refuses malformed or private historical receipt %#", (value) => {
    safeFailure(() => parseInstanceOwnerRecoveryReceipt(value));
  });

  it.each([
    [null, receipt],
    [intent, null],
    [intent, { ...receipt, projectReference: "b".repeat(20) }],
    [intent, { ...receipt, instanceId: id(99) }],
    [intent, { ...receipt, requestId: id(99) }],
    [intent, { ...receipt, target: { ...target, userId: id(99) } }],
    [intent, { ...receipt, target: { ...target, userVersion: 99 } }],
    [intent, { ...receipt, target: { ...target, membershipVersion: 99 } }],
    [
      intent,
      { ...receipt, target: { ...target, email: "other@example.test" } },
    ],
  ])("rejects uncorrelated original/receipt pair %#", (input, output) => {
    expect(matchesInstanceOwnerRecoveryReceipt(input, output)).toBe(false);
  });
});

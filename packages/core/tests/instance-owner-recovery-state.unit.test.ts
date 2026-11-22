import { describe, expect, it } from "vitest";
import {
  parseInstanceOwnerRecoveryRecord as parse,
  mergeInstanceOwnerRecoveryRecords as merge,
  instanceOwnerRecoveryFromSelection as select,
  instanceOwnerRecoveryReadRequest as read,
  instanceOwnerRecoveryIssuedMaterial as material,
} from "../src/instance-owner-recovery-state.js";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const projectReference = "a".repeat(20),
  scope = { projectReference, connectionId: id(1) },
  target = {
    userId: id(2),
    userVersion: 2,
    membershipVersion: 3,
    email: "owner@example.test",
  },
  intent = {
    command: "instance-owner-recovery.issue",
    projectReference,
    instanceId: id(3),
    requestId: id(4),
    target,
    tokenDigest: "ab".repeat(32),
  },
  receipt = {
    command: intent.command,
    projectReference,
    instanceId: intent.instanceId,
    requestId: intent.requestId,
    target,
    resetId: id(5),
    issuedAt: "2026-11-16T12:00:00.000Z",
    expiresAt: "2026-11-16T12:30:00.000Z",
    scopeRevision: 6,
  },
  original = { version: 1, scope, intent, receipt: null },
  observed = { ...original, receipt },
  credential = {
    projectReference,
    managementToken: "synthetic-transient-proof",
  },
  selection = {
    command: "instance-owner-recovery.lookup",
    projectReference,
    instanceId: intent.instanceId,
    requestId: id(6),
    email: target.email,
    status: "found",
    target,
  },
  selectionInput = {
    projectReference,
    requestId: intent.requestId,
    selection,
    tokenDigest: intent.tokenDigest,
  },
  token = "cd".repeat(32);

function privateFailure(action: () => unknown, code = "invalid_input") {
  expect(action).toThrow(code);
  try {
    action();
  } catch (error) {
    expect(String(error)).not.toContain(target.email);
    expect(JSON.stringify(error)).not.toContain(credential.managementToken);
  }
}

describe("durable owner recovery originals", () => {
  it("captures detached immutable history with no application actor", () => {
    const input = structuredClone(observed),
      result = parse(input);
    input.intent.target.email = "other@example.test";
    input.scope.connectionId = id(9);
    input.receipt.resetId = id(9);
    expect(result).toEqual(observed);
    for (const item of [
      result,
      result.scope,
      result.intent,
      result.intent.target,
      result.receipt,
      result.receipt?.target,
    ])
      expect(Object.isFrozen(item)).toBe(true);
    expect(parse(original).receipt).toBeNull();
    expect(JSON.stringify(result)).not.toContain("actorId");
  });

  it.each([
    null,
    {},
    { ...original, version: 2 },
    { ...original, receipt: undefined },
    { ...original, scope: { ...scope, connectionId: "bad" } },
    { ...original, scope: { ...scope, projectReference: "b".repeat(20) } },
    ...["actorId", "userId", "sessionId"].map((key) => ({
      ...original,
      scope: { ...scope, [key]: id(9) },
    })),
    ...["managementToken", "secretKey", "token", "password"].flatMap((key) => [
      { ...original, [key]: credential.managementToken },
      { ...original, intent: { ...intent, [key]: credential.managementToken } },
      {
        ...observed,
        receipt: { ...receipt, [key]: credential.managementToken },
      },
    ]),
    { ...original, intent: { ...intent, tokenDigest: "bad" } },
    {
      ...original,
      intent: { ...intent, command: "instance-owner-recovery.read" },
    },
    { ...observed, receipt: { ...receipt, tokenDigest: intent.tokenDigest } },
    { ...observed, receipt: { ...receipt, projectReference: "b".repeat(20) } },
    ...["instanceId", "requestId"].map((key) => ({
      ...observed,
      receipt: { ...receipt, [key]: id(9) },
    })),
    ...[
      { userId: id(9) },
      { userVersion: 7 },
      { membershipVersion: 7 },
      { email: "other@example.test" },
    ].map((change) => ({
      ...observed,
      receipt: { ...receipt, target: { ...target, ...change } },
    })),
  ])("refuses malformed, private or foreign history %#", (value) => {
    privateFailure(() => parse(value));
  });

  it("preserves immutable receipts across later absent or duplicate reads", () => {
    expect(merge(original, original)).toEqual(original);
    expect(merge(original, observed)).toEqual(observed);
    expect(merge(observed, original)).toEqual(observed);
    expect(merge(observed, observed)).toEqual(observed);
  });
  it("normalizes property order before exact comparison", () => {
    expect(
      merge(observed, {
        ...Object.fromEntries(Object.entries(observed).toReversed()),
        scope: Object.fromEntries(Object.entries(scope).toReversed()),
        intent: Object.fromEntries(Object.entries(intent).toReversed()),
        receipt: Object.fromEntries(Object.entries(receipt).toReversed()),
      }),
    ).toEqual(observed);
  });
  it.each([
    { ...original, scope: { ...scope, connectionId: id(9) } },
    {
      ...original,
      scope: { ...scope, projectReference: "b".repeat(20) },
      intent: { ...intent, projectReference: "b".repeat(20) },
    },
    ...[
      { instanceId: id(9) },
      { requestId: id(9) },
      { tokenDigest: "ef".repeat(32) },
      ...[
        { userId: id(9) },
        { userVersion: 7 },
        { membershipVersion: 7 },
        { email: "other@example.test" },
      ].map((change) => ({ target: { ...target, ...change } })),
    ].map((change) => ({ ...original, intent: { ...intent, ...change } })),
  ])("refuses conflicting scope or original intent %#", (value) => {
    privateFailure(() => merge(original, value), "duplicate_request_mismatch");
  });
  it.each([
    { resetId: id(9) },
    { scopeRevision: 7 },
    {
      issuedAt: "2026-11-16T12:00:01.000Z",
      expiresAt: "2026-11-16T12:30:01.000Z",
    },
  ])("refuses changed historical receipt %#", (change) => {
    privateFailure(() =>
      merge(observed, { ...observed, receipt: { ...receipt, ...change } }),
    );
  });
  it("validates both sides before merging", () => {
    privateFailure(() => merge(null, observed));
    privateFailure(() => merge(observed, null));
  });
});

describe("transient owner recovery construction", () => {
  it("builds credential-free intent from an eligible selected project lookup", () => {
    const input = structuredClone(selectionInput),
      result = select(input);
    input.selection.target.userVersion = 9;
    expect(result).toEqual(intent);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.target)).toBe(true);
  });
  it.each([
    null,
    {},
    { ...selectionInput, projectReference: "bad" },
    { ...selectionInput, requestId: "bad" },
    { ...selectionInput, tokenDigest: "bad" },
    { ...selectionInput, managementToken: credential.managementToken },
    { ...selectionInput, token },
    { ...selectionInput, selection: null },
    { ...selectionInput, selection: undefined },
    {
      ...selectionInput,
      selection: { ...selection, email: "other@example.test" },
    },
    {
      ...selectionInput,
      selection: { ...selection, target: { ...target, active: true } },
    },
  ])("refuses invalid or secret-bearing selection input %#", (value) => {
    privateFailure(() => select(value));
  });
  it.each([
    { ...selection, projectReference: "b".repeat(20) },
    ...["not-found", "ambiguous", "ineligible"].map((status) => {
      const { target: omitted, ...fields } = selection;
      void omitted;
      return { ...fields, status };
    }),
  ])("refuses foreign or ineligible lookup %#", (value) => {
    privateFailure(
      () => select({ ...selectionInput, selection: value }),
      "denied",
    );
  });

  it("reads the exact original using newly supplied credentials, even after a recorded receipt", () => {
    for (const record of [original, observed]) {
      const result = read(record, credential);
      expect(result).toEqual({
        ...intent,
        command: "instance-owner-recovery.read",
        managementToken: credential.managementToken,
      });
      expect(Object.isFrozen(result)).toBe(true);
      expect(Object.isFrozen(result.target)).toBe(true);
      expect(
        read(record, { ...credential, managementToken: "replacement-proof" }),
      ).toEqual({ ...result, managementToken: "replacement-proof" });
      expect(JSON.stringify(record)).not.toContain(credential.managementToken);
    }
  });
  it.each([
    null,
    {},
    { ...credential, projectReference: "b".repeat(20) },
    { ...credential, managementToken: "" },
    { ...credential, managementToken: "bad\nproof" },
    { ...credential, password: "private" },
  ])(
    "refuses invalid or wrong-project transient read authority %#",
    (value) => {
      privateFailure(() => read(original, value));
    },
  );
  it("refuses a malformed original before constructing a credential-bearing read", () => {
    privateFailure(() => read(null, credential));
  });

  it("returns transient material only within the original issuance interval", () => {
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
  ])("refuses material outside original server times %s", (now) => {
    privateFailure(() => material(receipt, token, now), "denied");
  });
  it.each([
    { receipt: null, token, now: receipt.issuedAt },
    { receipt, token: "bad", now: receipt.issuedAt },
    { receipt, token, now: "bad" },
  ])("refuses malformed receipt, capability or clock %#", (value) => {
    privateFailure(() => material(value.receipt, value.token, value.now));
  });
});

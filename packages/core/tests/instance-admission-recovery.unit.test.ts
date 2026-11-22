import { describe, expect, it } from "vitest";
import {
  instanceAdmissionIntent,
  instanceAdmissionRecoveryRequest,
  matchesPublicInstanceAdmissionReceipt,
  parseInstanceAdmissionIntent,
  sameInstanceAdmissionIntent,
} from "../src/instance-admission-recovery.js";

const requestId = "00000000-0000-4000-8000-000000000001";
const invitationId = "00000000-0000-4000-8000-000000000002";
const userId = "00000000-0000-4000-8000-000000000003";
const instanceId = "00000000-0000-4000-8000-000000000004";
const connection = {
  id: instanceId,
  projectReference: "a".repeat(20),
  name: "Synthetic group",
  publishableKey: "sb_publishable_" + "p".repeat(32),
};
const token = "ab".repeat(32),
  digest = "cd".repeat(32);
const create = {
  command: "instance-invitation.join",
  requestId,
  invitationId,
  token,
  kind: "create-account",
  email: "  JOIN@EXAMPLE.TEST ",
  password: " original password ",
};
const existing = {
  command: "instance-invitation.join",
  requestId,
  invitationId,
  token,
  kind: "existing-account",
};
const intent = {
  version: 1,
  connectionId: instanceId,
  projectReference: connection.projectReference,
  requestId,
  invitationId,
  tokenDigest: digest,
  kind: "create-account",
  email: "join@example.test",
};
const authenticated = {
  version: 1,
  connectionId: instanceId,
  projectReference: connection.projectReference,
  requestId,
  invitationId,
  tokenDigest: digest,
  kind: "existing-account",
  userId,
};
const receipt = {
  command: "instance-invitation.admit",
  requestId,
  invitationId,
  instanceId,
  actorId: userId,
  invitationVersion: 2,
  scopeRevision: 1,
  acceptedAt: "2026-11-15T12:00:00.000Z",
  membershipCreated: true,
};

describe("nonsecret original admission recovery", () => {
  it("normalizes email and retains only exact public scope and digest intent", () => {
    const value = instanceAdmissionIntent(create, connection, digest, null);
    expect(value).toEqual(intent);
    expect(Object.isFrozen(value)).toBe(true);
    expect(JSON.stringify(value)).not.toContain(token);
    expect(JSON.stringify(value)).not.toContain(create.password);
    expect(create.email).toBe("  JOIN@EXAMPLE.TEST ");
    expect(
      instanceAdmissionIntent(existing, connection, digest, userId),
    ).toEqual(authenticated);
  });
  it.each([
    [null, connection, digest, null],
    [create, null, digest, null],
    [
      create,
      { ...connection, publishableKey: "sb_secret_private" },
      digest,
      null,
    ],
    [create, connection, digest, userId],
    [create, connection, digest, undefined],
    [create, connection, "wrong", null],
    [existing, connection, digest, null],
    [existing, connection, digest, "bad"],
  ])(
    "rejects malformed or mismatched intent inputs %j",
    (request, selected, hash, actor) => {
      expect(() =>
        instanceAdmissionIntent(request, selected, hash, actor),
      ).toThrowError("invalid_input");
    },
  );
  it.each([
    null,
    { ...intent, token },
    { ...intent, password: "secret" },
    { ...intent, email: "UPPER@example.test" },
    { ...intent, email: " join@example.test" },
    { ...intent, userId },
    { ...authenticated, sessionId: requestId },
    { ...intent, version: 2 },
    { ...intent, projectReference: "wrong" },
    { ...intent, requestId: "bad" },
  ])("refuses untrusted durable material without leaking it %j", (value) => {
    try {
      parseInstanceAdmissionIntent(value);
      throw new Error("expected refusal");
    } catch (error) {
      expect(error).toMatchObject({ code: "invalid_input" });
      expect(error).not.toHaveProperty("cause");
    }
  });
  it("parses detached frozen values and ignores incoming property order", () => {
    const value = parseInstanceAdmissionIntent(intent);
    expect(value).not.toBe(intent);
    expect(Object.isFrozen(value)).toBe(true);
    expect(
      sameInstanceAdmissionIntent(
        intent,
        Object.fromEntries(Object.entries(intent).reverse()),
      ),
    ).toBe(true);
    expect(sameInstanceAdmissionIntent(authenticated, authenticated)).toBe(
      true,
    );
  });
  it.each([
    [null, intent],
    [intent, null],
    [intent, authenticated],
    [intent, { ...intent, requestId: userId }],
    [intent, { ...intent, invitationId: userId }],
    [intent, { ...intent, connectionId: userId }],
    [intent, { ...intent, projectReference: "b".repeat(20) }],
    [intent, { ...intent, tokenDigest: "ef".repeat(32) }],
    [intent, { ...intent, email: "other@example.test" }],
    [authenticated, { ...authenticated, userId: invitationId }],
  ])("does not replace an original intent %j", (left, right) => {
    expect(sameInstanceAdmissionIntent(left, right)).toBe(false);
  });
  it("reconstitutes the original request with explicitly re-entered transient material", () => {
    const request = instanceAdmissionRecoveryRequest(
      intent,
      { token, password: " re-entered " },
      digest,
    );
    expect(request).toEqual({
      ...create,
      email: "join@example.test",
      password: " re-entered ",
    });
    expect(Object.isFrozen(request)).toBe(true);
    expect(
      instanceAdmissionRecoveryRequest(authenticated, { token }, digest),
    ).toEqual(existing);
  });
  it.each([
    [null, { token }, digest],
    [intent, null, digest],
    [intent, { token }, digest],
    [intent, { token, password: "" }, digest],
    [intent, { token, password: "p", email: "other@example.test" }, digest],
    [intent, { token, password: "p" }, "ef".repeat(32)],
    [intent, { token: "invalid", password: "p" }, digest],
    [authenticated, { token, password: "p" }, digest],
    [authenticated, { token, requestId: userId }, digest],
  ])(
    "requires the original capability and explicit mode-appropriate re-entry %j",
    (value, material, hash) => {
      expect(() =>
        instanceAdmissionRecoveryRequest(value, material, hash),
      ).toThrowError("invalid_input");
    },
  );
  it("correlates a receipt without claiming current membership", () => {
    expect(matchesPublicInstanceAdmissionReceipt(intent, receipt)).toBe(true);
    expect(matchesPublicInstanceAdmissionReceipt(authenticated, receipt)).toBe(
      true,
    );
    expect(
      matchesPublicInstanceAdmissionReceipt(intent, {
        ...receipt,
        membershipCreated: false,
      }),
    ).toBe(true);
  });
  it.each([
    [null, receipt],
    [intent, null],
    [intent, { ...receipt, requestId: userId }],
    [intent, { ...receipt, invitationId: userId }],
    [authenticated, { ...receipt, actorId: invitationId }],
    [intent, { ...receipt, token }],
    [intent, { ...receipt, invitationVersion: 1 }],
  ])("rejects unrelated or malformed receipts %j", (value, result) => {
    expect(matchesPublicInstanceAdmissionReceipt(value, result)).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import {
  acceptedInstanceAdmissionRecord,
  admissionMembershipMatches,
  blocksFreshInstanceAdmission,
  instanceAdmissionRecoverySummary,
  parseInstanceAdmissionRecord,
  sameInstanceAdmissionRecord,
} from "../src/instance-admission-record.js";
const requestId = "00000000-0000-4000-8000-000000000001",
  invitationId = "00000000-0000-4000-8000-000000000002",
  userId = "00000000-0000-4000-8000-000000000003",
  instanceId = "00000000-0000-4000-8000-000000000004",
  other = "00000000-0000-4000-8000-000000000005";
const intent = {
  version: 1,
  connectionId: other,
  projectReference: "a".repeat(20),
  requestId,
  invitationId,
  tokenDigest: "ab".repeat(32),
  kind: "create-account",
  email: "join@example.test",
};
const existing = {
  version: 1,
  connectionId: other,
  projectReference: "a".repeat(20),
  requestId,
  invitationId,
  tokenDigest: "ab".repeat(32),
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
const record = { version: 2, intent, receipt };
const proof = {
  projectReference: intent.projectReference,
  context: {
    connectionId: other,
    generation: 1,
    mode: "hosted",
    instanceId,
    userId,
  },
};
describe("durable admission receipt and current membership correlation", () => {
  it.each([
    [intent, [], false],
    [intent, [intent], true],
    [intent, [record], true],
    [intent, [{ ...intent, requestId: other }], true],
    [intent, [{ ...intent, invitationId: other }], false],
    [intent, [{ ...intent, projectReference: "b".repeat(20) }], false],
    [intent, [{ ...intent, connectionId: requestId }], false],
    [intent, [existing], false],
    [intent, [{ ...intent, email: "another@example.test" }], true],
    [existing, [existing], true],
    [existing, [intent], false],
    [existing, [{ ...existing, userId: other }], false],
    [intent, [{ ...intent, invitationId: other }, record], true],
  ])(
    "blocks only recovery for the same scoped invitation %j",
    (next, records, expected) => {
      expect(blocksFreshInstanceAdmission(next, records)).toBe(expected);
    },
  );
  it.each([
    [null, []],
    [intent, null],
    [intent, [null]],
    [intent, [{ ...record, token: "raw" }]],
  ])("refuses untrusted conflict inputs %j", (next, records) => {
    expect(() => blocksFreshInstanceAdmission(next, records)).toThrowError(
      "invalid_input",
    );
  });
  it("reads legacy originals without manufacturing success", () => {
    expect(parseInstanceAdmissionRecord(intent)).toEqual({
      version: 2,
      intent,
      receipt: null,
    });
    expect(
      parseInstanceAdmissionRecord({ version: 2, intent, receipt: null }),
    ).toEqual({ version: 2, intent, receipt: null });
  });
  it("detaches and freezes confirmed receipt records", () => {
    const parsed = parseInstanceAdmissionRecord(record);
    expect(parsed).toEqual(record);
    expect(parsed.intent).not.toBe(intent);
    expect(parsed.receipt).not.toBe(receipt);
    for (const value of [parsed, parsed.intent, parsed.receipt])
      expect(Object.isFrozen(value)).toBe(true);
    expect(acceptedInstanceAdmissionRecord(intent, receipt)).toEqual(record);
    expect(acceptedInstanceAdmissionRecord(existing, receipt)).toEqual({
      ...record,
      intent: existing,
    });
  });
  it.each([
    null,
    { ...record, version: 3 },
    { ...record, token: "secret" },
    { ...record, intent: { ...intent, password: "secret" } },
    { ...record, receipt: { ...receipt, requestId: other } },
    { ...record, receipt: { ...receipt, invitationId: other } },
    { ...record, intent: existing, receipt: { ...receipt, actorId: other } },
    { ...record, receipt: { ...receipt, token: "secret" } },
  ])(
    "refuses malformed, unrelated or secret-bearing durable records %j",
    (value) => {
      expect(() => parseInstanceAdmissionRecord(value)).toThrowError(
        "invalid_input",
      );
    },
  );
  it.each([
    null,
    undefined,
    { ...receipt, scopeRevision: 0 },
    { ...receipt, requestId: other },
  ])("cannot fabricate accepted state from %j", (result) => {
    expect(() => acceptedInstanceAdmissionRecord(intent, result)).toThrowError(
      "invalid_input",
    );
  });
  it("compares normalized original records without conflating receipt transitions", () => {
    expect(
      sameInstanceAdmissionRecord(intent, {
        version: 2,
        intent,
        receipt: null,
      }),
    ).toBe(true);
    expect(
      sameInstanceAdmissionRecord(
        record,
        Object.fromEntries(Object.entries(record).reverse()),
      ),
    ).toBe(true);
    expect(sameInstanceAdmissionRecord(intent, record)).toBe(false);
    expect(
      sameInstanceAdmissionRecord(record, {
        ...record,
        receipt: { ...receipt, membershipCreated: false },
      }),
    ).toBe(false);
    expect(sameInstanceAdmissionRecord(null, record)).toBe(false);
    expect(sameInstanceAdmissionRecord(record, null)).toBe(false);
  });
  it("requires actual hosted project, selected connection, instance and actor correlation", () => {
    expect(admissionMembershipMatches(record, proof)).toBe(true);
    expect(
      admissionMembershipMatches({ ...record, intent: existing }, proof),
    ).toBe(true);
    expect(
      admissionMembershipMatches(
        { ...record, receipt: { ...receipt, membershipCreated: false } },
        proof,
      ),
    ).toBe(true);
  });
  it.each([
    [null, proof],
    [record, null],
    [{ ...record, receipt: null }, proof],
    [record, { ...proof, projectReference: "b".repeat(20) }],
    [record, { ...proof, context: { ...proof.context, mode: "local" } }],
    [
      record,
      { ...proof, context: { ...proof.context, connectionId: requestId } },
    ],
    [record, { ...proof, context: { ...proof.context, instanceId: other } }],
    [record, { ...proof, context: { ...proof.context, userId: other } }],
    [record, { ...proof, context: { ...proof.context, generation: 0 } }],
    [record, { ...proof, receipt }],
  ])(
    "refuses incomplete or unrelated current-access proof %j",
    (value, current) => {
      expect(admissionMembershipMatches(value, current)).toBe(false);
    },
  );
  it("exposes only detached nonsecret recovery labels", () => {
    const summary = instanceAdmissionRecoverySummary(record);
    expect(summary).toEqual({
      requestId,
      invitationId,
      kind: "create-account",
      email: intent.email,
    });
    expect(Object.isFrozen(summary)).toBe(true);
    expect(instanceAdmissionRecoverySummary(existing)).toEqual({
      requestId,
      invitationId,
      kind: "existing-account",
      userId,
    });
    expect(JSON.stringify(summary)).not.toContain(intent.tokenDigest);
    expect(() => instanceAdmissionRecoverySummary(null)).toThrowError(
      "invalid_input",
    );
  });
});

import { describe, expect, it } from "vitest";
import {
  instanceAdmissionCommand,
  instanceAdmissionCommandSchema,
  instanceAdmissionIdentitySchema,
  instanceAdmissionReceiptSchema,
  instanceAdmissionRequestSchema,
  instanceEnrollmentCommand,
  instanceEnrollmentCommandSchema,
  instanceEnrollmentResultSchema,
  matchesInstanceAdmission,
  matchesInstanceEnrollment,
  parseInstanceAdmissionRequest,
} from "../src/instance-admission.js";
const id = (value: number) =>
  `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
const digest = "cd".repeat(32),
  token = "ab".repeat(32),
  password = "synthetic password with spaces ";
const request = {
  command: "instance-invitation.join",
  kind: "create-account",
  requestId: id(100),
  invitationId: id(200),
  token,
  email: "Person@Example.invalid",
  password,
};
const existing = {
  command: request.command,
  kind: "existing-account",
  requestId: request.requestId,
  invitationId: request.invitationId,
  token,
};
const enrollmentCommand = {
  command: "instance-invitation.enroll",
  requestId: id(100),
  invitationId: id(200),
  tokenDigest: digest,
  email: "person@example.invalid",
};
const enrollment = {
  command: "instance-invitation.enroll",
  requestId: id(100),
  invitationId: id(200),
  instanceId: id(3),
  userId: id(4),
  email: "person@example.invalid",
  createdAt: "2026-11-15T12:00:00.000Z",
};
const identity = {
  actorId: id(5),
  sessionId: id(105),
  instanceId: id(3),
  email: "existing@example.invalid",
};
const command = {
  command: "instance-invitation.admit",
  requestId: id(100),
  invitationId: id(200),
  instanceId: id(3),
  actorId: id(4),
  tokenDigest: digest,
  proof: { kind: "enrolled" },
};
const receipt = {
  command: command.command,
  requestId: id(100),
  invitationId: id(200),
  instanceId: id(3),
  actorId: id(4),
  invitationVersion: 2,
  scopeRevision: 1,
  acceptedAt: "2026-11-15T12:01:00.000Z",
  membershipCreated: true,
};
function invalid(action: () => unknown) {
  let failure: unknown;
  try {
    action();
  } catch (error) {
    failure = error;
  }
  expect(failure).toMatchObject({ code: "invalid_input" });
  expect(JSON.stringify(failure)).not.toContain(token);
  expect(JSON.stringify(failure)).not.toContain(password);
  expect(failure).not.toHaveProperty("cause");
}
describe("transient admission inputs", () => {
  it("normalizes email while preserving password bytes and detaches immutable input", () => {
    const input = { ...request, email: "  Person@Example.invalid  " };
    const parsed = parseInstanceAdmissionRequest(input);
    expect(parsed).toEqual({ ...request, email: "person@example.invalid" });
    expect(Object.isFrozen(parsed)).toBe(true);
    input.email = "changed@example.invalid";
    input.password = "changed";
    expect(parsed).toMatchObject({ email: "person@example.invalid", password });
  });
  it("requires current authentication separately for existing-account input", () => {
    expect(parseInstanceAdmissionRequest(existing)).toEqual(existing);
    expect(
      instanceAdmissionRequestSchema.safeParse({ ...existing, password })
        .success,
    ).toBe(false);
    expect(
      instanceAdmissionRequestSchema.safeParse({
        ...existing,
        email: request.email,
      }).success,
    ).toBe(false);
  });
  it.each([
    null,
    [],
    {},
    { ...request, command: "instance-invitation.admit" },
    { ...request, kind: "reset-password" },
    { ...request, requestId: "bad" },
    { ...request, invitationId: "bad" },
    { ...request, token: token.toUpperCase() },
    { ...request, token: token + "0" },
    { ...request, email: "invalid" },
    { ...request, password: "" },
    { ...request, password: "a".repeat(1025) },
    { ...request, role: "administrator" },
    { ...request, actorId: id(1) },
    { ...request, instanceId: id(3) },
    { ...request, tokenDigest: digest },
    { ...request, expiresAt: "2099-01-01T00:00:00.000Z" },
    { ...request, proof: { kind: "enrolled" } },
  ])(
    "rejects malformed or authority-bearing public input %# without secret-bearing errors",
    (value) => {
      invalid(() => parseInstanceAdmissionRequest(value));
    },
  );
  it("accepts the existing password input bound and canonical token without inferring authority", () => {
    expect(
      parseInstanceAdmissionRequest({ ...request, password: "a".repeat(1024) }),
    ).toMatchObject({ password: "a".repeat(1024) });
  });
});
describe("durable enrollment contracts", () => {
  it("maps only normalized nonsecret intent for the server-owned enrollment", () => {
    const result = instanceEnrollmentCommand(request, digest);
    expect(result).toEqual(enrollmentCommand);
    expect(Object.isFrozen(result)).toBe(true);
    expect(result).not.toHaveProperty("password");
    expect(result).not.toHaveProperty("token");
    expect(instanceEnrollmentCommandSchema.parse(result)).toEqual(
      enrollmentCommand,
    );
  });
  it.each([existing, {}, { ...request, password: "" }])(
    "refuses noncreation or invalid requests %#",
    (value) => invalid(() => instanceEnrollmentCommand(value, digest)),
  );
  it.each([null, "", digest.toUpperCase(), digest + "a"])(
    "refuses invalid supplied digest %#",
    (value) => invalid(() => instanceEnrollmentCommand(request, value)),
  );
  it("matches exact original enrollment identity and email", () => {
    expect(instanceEnrollmentResultSchema.parse(enrollment)).toEqual(
      enrollment,
    );
    expect(matchesInstanceEnrollment(enrollmentCommand, enrollment)).toBe(true);
  });
  it.each([
    [null, enrollment],
    [enrollmentCommand, null],
    [{ ...enrollmentCommand, email: "PERSON@example.invalid" }, enrollment],
    [
      enrollmentCommand,
      { ...enrollment, userId: "00000000-0000-7000-8000-000000000004" },
    ],
    [enrollmentCommand, { ...enrollment, requestId: id(101) }],
    [enrollmentCommand, { ...enrollment, invitationId: id(201) }],
    [enrollmentCommand, { ...enrollment, email: "other@example.invalid" }],
    [enrollmentCommand, { ...enrollment, token }],
    [enrollmentCommand, { ...enrollment, email: "Person@example.invalid" }],
    [enrollmentCommand, { ...enrollment, createdAt: "invalid" }],
  ])("refuses malformed or mismatched enrollment %#", (input, result) =>
    expect(matchesInstanceEnrollment(input, result)).toBe(false),
  );
});
describe("service-only admission mapping", () => {
  it("binds the exact enrolled target without carrying raw material", () => {
    const result = instanceAdmissionCommand(request, digest, {
      kind: "enrolled",
      enrollment,
    });
    expect(result).toEqual(command);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.proof)).toBe(true);
    expect(JSON.stringify(result)).not.toContain(token);
    expect(JSON.stringify(result)).not.toContain(password);
  });
  it("uses only the trusted self-read identity for an existing account", () => {
    const input = { ...identity };
    const result = instanceAdmissionCommand(existing, digest, {
      kind: "authenticated",
      identity: input,
    });
    expect(result).toEqual({
      ...command,
      actorId: identity.actorId,
      proof: { kind: "authenticated", sessionId: identity.sessionId },
    });
    input.actorId = id(6);
    input.sessionId = id(106);
    expect(result.actorId).toBe(id(5));
    expect(result.proof).toEqual({ kind: "authenticated", sessionId: id(105) });
    expect(instanceAdmissionIdentitySchema.parse(identity)).toEqual(identity);
    expect(instanceAdmissionCommandSchema.parse(result)).toEqual(result);
  });
  it.each([
    [request, digest, null],
    [request, digest, { kind: "authenticated", identity }],
    [existing, digest, { kind: "enrolled", enrollment }],
    [
      request,
      digest,
      { kind: "enrolled", enrollment: { ...enrollment, requestId: id(101) } },
    ],
    [
      request,
      digest,
      {
        kind: "enrolled",
        enrollment: { ...enrollment, email: "other@example.invalid" },
      },
    ],
    [existing, "invalid", { kind: "authenticated", identity }],
    [request, "invalid", { kind: "enrolled", enrollment }],
    [
      existing,
      digest,
      {
        kind: "authenticated",
        identity: { ...identity, role: "administrator" },
      },
    ],
    [
      { ...existing, actorId: id(6) },
      digest,
      { kind: "authenticated", identity },
    ],
  ])(
    "refuses substituted or mismatched authority %#",
    (input, hash, authority) =>
      invalid(() => instanceAdmissionCommand(input, hash, authority)),
  );
});
describe("historical admission receipt correlation", () => {
  it("accepts exact safe committed identity without treating it as a current grant", () => {
    expect(instanceAdmissionReceiptSchema.parse(receipt)).toEqual(receipt);
    expect(matchesInstanceAdmission(command, receipt)).toBe(true);
    expect(
      matchesInstanceAdmission(command, {
        ...receipt,
        membershipCreated: false,
        invitationVersion: Number.MAX_SAFE_INTEGER,
        scopeRevision: Number.MAX_SAFE_INTEGER,
      }),
    ).toBe(true);
  });
  it.each([
    [null, receipt],
    [command, null],
    [{ ...command, proof: { kind: "authenticated" } }, receipt],
    [command, { ...receipt, command: "instance-invitation.enroll" }],
    [command, { ...receipt, requestId: id(101) }],
    [command, { ...receipt, invitationId: id(201) }],
    [command, { ...receipt, instanceId: id(99) }],
    [command, { ...receipt, actorId: id(5) }],
    [command, { ...receipt, invitationVersion: 1 }],
    [command, { ...receipt, scopeRevision: 0 }],
    [command, { ...receipt, scopeRevision: Number.MAX_SAFE_INTEGER + 1 }],
    [command, { ...receipt, acceptedAt: "invalid" }],
    [command, { ...receipt, token }],
    [command, { ...receipt, password }],
    [command, { ...receipt, tokenDigest: digest }],
    [command, { ...receipt, role: "administrator" }],
  ])("refuses malformed, foreign or private receipts %#", (input, result) =>
    expect(matchesInstanceAdmission(input, result)).toBe(false),
  );
});

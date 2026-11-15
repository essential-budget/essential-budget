import { describe, expect, it } from "vitest";
import { DomainError } from "@essential-budget/core/primitives";
import {
  admissionAuthAbsent,
  admissionAuthCreation,
  admissionAuthFailure,
  admissionDatabaseFailure,
  admissionFailure,
  matchesAdmissionAuth,
} from "../src/server/instance-admission-policy.js";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const enrollment = {
  command: "instance-invitation.enroll",
  requestId: id(1),
  invitationId: id(2),
  instanceId: id(3),
  userId: id(4),
  email: "person@example.test",
  createdAt: "2026-11-15T12:00:00.000Z",
};
const marker = { requestId: id(1), invitationId: id(2), instanceId: id(3) };
const user = {
  id: id(4),
  email: "person@example.test",
  role: "authenticated",
  email_confirmed_at: "2026-11-15T12:00:00.123456+00:00",
  app_metadata: { essential_budget_enrollment: marker },
};
const request = {
  command: "instance-invitation.join",
  kind: "create-account",
  requestId: id(1),
  invitationId: id(2),
  token: "ab".repeat(32),
  email: "Person@Example.test",
  password: " synthetic password ",
};
describe("privileged admission policy", () => {
  it("requires the exact server-owned account and marker while allowing unrelated Auth response fields", () => {
    expect(
      matchesAdmissionAuth(enrollment, {
        ...user,
        email: "PERSON@example.test",
        unrelated: true,
        app_metadata: { ...user.app_metadata, provider: "email" },
      }),
    ).toBe(true);
    expect(matchesAdmissionAuth(null, user)).toBe(false);
    for (const value of [
      null,
      { ...user, id: id(9) },
      { ...user, email: "other@example.test" },
      { ...user, role: "service_role" },
      { ...user, email_confirmed_at: null },
      { ...user, email_confirmed_at: "bad" },
      { ...user, app_metadata: {} },
      {
        ...user,
        app_metadata: {
          essential_budget_enrollment: { ...marker, extra: true },
        },
      },
    ])
      expect(matchesAdmissionAuth(enrollment, value)).toBe(false);
    for (const key of ["requestId", "invitationId", "instanceId"])
      expect(
        matchesAdmissionAuth(enrollment, {
          ...user,
          app_metadata: {
            essential_budget_enrollment: { ...marker, [key]: id(9) },
          },
        }),
      ).toBe(false);
  });
  it("creates only the reserved identity with the exact transient password and nonsecret marker", () => {
    const body = admissionAuthCreation(request, enrollment);
    expect(body).toEqual({
      id: id(4),
      email: enrollment.email,
      password: request.password,
      email_confirm: true,
      app_metadata: { essential_budget_enrollment: marker },
    });
    body.app_metadata.essential_budget_enrollment.instanceId = id(9);
    expect(enrollment.instanceId).toBe(id(3));
    expect(JSON.stringify(body)).not.toContain(request.token);
  });
  it.each([
    null,
    { ...enrollment, requestId: id(9) },
    { ...enrollment, invitationId: id(9) },
    { ...enrollment, email: "other@example.test" },
  ])("refuses foreign enrollment %#", (value) => {
    expect(() => admissionAuthCreation(request, value)).toThrow(
      "invalid_input",
    );
  });
  it("refuses existing-account mode and malformed public data before Auth creation", () => {
    const rest = {
      command: request.command,
      requestId: request.requestId,
      invitationId: request.invitationId,
      token: request.token,
    };
    expect(() =>
      admissionAuthCreation({ ...rest, kind: "existing-account" }, enrollment),
    ).toThrow("invalid_input");
    expect(() =>
      admissionAuthCreation({ ...request, actorId: id(4) }, enrollment),
    ).toThrow("invalid_input");
  });
  it("requires an explicit missing-user code on the exact 404 response", () => {
    for (const body of [
      { error_code: "user_not_found" },
      { code: "user_not_found" },
    ])
      expect(admissionAuthAbsent(404, body)).toBe(true);
    for (const [status, body] of [
      [200, { error_code: "user_not_found" }],
      [404, null],
      [404, {}],
      [404, { code: "not_found" }],
      [404, { message: "User not found" }],
      [404, { error_code: "other", code: "user_not_found" }],
    ] as const)
      expect(admissionAuthAbsent(status, body)).toBe(false);
  });
  it.each([
    [401, {}, "capability_unavailable"],
    [403, {}, "capability_unavailable"],
    [429, {}, "retry_later"],
    [400, { error_code: "email_exists" }, "duplicate_identity"],
    [422, { code: "user_already_exists" }, "duplicate_identity"],
    [422, { error_code: "weak_password" }, "invalid_input"],
    [400, { code: "email_address_invalid" }, "invalid_input"],
    [400, { error_code: "validation_failed" }, "invalid_input"],
    [400, null, "transport_outcome_unknown"],
    [422, { error_code: "unexpected_failure" }, "transport_outcome_unknown"],
    [500, { error_code: "email_exists" }, "transport_outcome_unknown"],
    [404, { error_code: "user_not_found" }, "transport_outcome_unknown"],
  ] as const)("sanitizes Auth failure %#", (status, body, code) => {
    const failure = admissionAuthFailure(status, body);
    expect(failure.code).toBe(code);
    expect(failure).not.toHaveProperty("cause");
  });
  it.each([
    [403, { code: "42501", message: "EB_DENIED" }, "denied"],
    [403, { code: "42501", message: "EB_UNAUTHENTICATED" }, "unauthenticated"],
    [403, { code: "42501", message: "other" }, "capability_unavailable"],
    [403, { code: "22023", message: "EB_DENIED" }, "capability_unavailable"],
    [403, null, "capability_unavailable"],
    [401, {}, "capability_unavailable"],
    [429, {}, "retry_later"],
    [
      400,
      { code: "P0001", message: "EB_VERSION_CONFLICT" },
      "version_conflict",
    ],
    [
      400,
      { code: "22023", message: "EB_DUPLICATE_REQUEST_MISMATCH" },
      "duplicate_request_mismatch",
    ],
    [409, { code: "23505", message: "private" }, "duplicate_identity"],
    [400, {}, "transport_outcome_unknown"],
    [500, { code: "42501", message: "EB_DENIED" }, "transport_outcome_unknown"],
  ] as const)(
    "distinguishes application refusal from service authorization failure %#",
    (status, body, code) =>
      expect(admissionDatabaseFailure(status, body).code).toBe(code),
  );
  it.each([
    ["unauthenticated", 401],
    ["denied", 403],
    ["invalid_input", 400],
    ["duplicate_identity", 409],
    ["duplicate_request_mismatch", 409],
    ["version_conflict", 409],
    ["transport_outcome_unknown", 503],
    ["capability_unavailable", 503],
    ["retry_later", 503],
  ] as const)("returns a safe %s response", (code, status) => {
    expect(admissionFailure(new DomainError(code))).toMatchObject({
      status,
      body: { code },
    });
  });
  it("omits arbitrary provider failures and sensitive error detail", () => {
    const failure = admissionFailure(
      new Error(request.password + request.token),
    );
    expect(failure).toMatchObject({
      status: 503,
      body: { code: "transport_outcome_unknown" },
    });
    expect(JSON.stringify(failure)).not.toContain(request.token);
    expect(JSON.stringify(failure)).not.toContain(request.password);
  });
});

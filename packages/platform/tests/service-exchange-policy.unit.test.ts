import { describe, expect, it } from "vitest";
import {
  requireServiceDestination,
  requireFunctionRuntimeDestination,
  requireAdmissionAuthDestination,
  requireResetAuthDestination,
  serviceResponsePlan,
  serviceResponsePolicySchema,
} from "../src/server/service-exchange-policy.js";
const reference = "a".repeat(20),
  origin = `https://${reference}.supabase.co`;
describe("privileged service exchange boundaries", () => {
  it("requires an exact canonical own-project URL before attaching credentials", () => {
    expect(
      requireServiceDestination(
        reference,
        origin + "/rest/v1/rpc/fn_job_claim",
      ),
    ).toBe(origin + "/rest/v1/rpc/fn_job_claim");
    for (const value of [
      "not a URL",
      origin.replace("https:", "http:") + "/rpc",
      "https://example.invalid/rpc",
      origin + ":443/rpc",
      origin + "/rpc?token=private",
      origin + "/rpc#fragment",
      `https://user@${reference}.supabase.co/rpc`,
      `https://user:password@${reference}.supabase.co/rpc`,
      `https://:password@${reference}.supabase.co/rpc`,
      origin + "/a/../rpc",
      origin + "/with space",
    ])
      expect(() => requireServiceDestination(reference, value)).toThrow(
        "invalid_input",
      );
    expect(() => requireServiceDestination("bad", origin + "/rpc")).toThrow();
  });
  it("validates fixed response modes and bounded work before network effects", () => {
    for (const policy of [
      { kind: "worker", status: 200, format: "json", maximum: 16384 },
      { kind: "worker", status: 202, format: "empty", maximum: 0 },
      { kind: "storage-read", maximum: 4195512 },
      { kind: "storage-write" },
      { kind: "user-authorization" },
      { kind: "auth-administration" },
      { kind: "auth-reset" },
      { kind: "auth-health" },
      { kind: "reset-database" },
      { kind: "admission-database" },
      { kind: "database-metrics" },
      { kind: "image-read", mimeType: "image/png" },
    ])
      expect(serviceResponsePolicySchema.parse(policy)).toEqual(policy);
    for (const invalid of [
      null,
      { kind: "unknown" },
      { kind: "image-read", mimeType: "image/gif" },
      { kind: "image-read", mimeType: "image/png", maximum: 2097153 },
      { kind: "storage-read", maximum: 4195513 },
      { kind: "storage-read", maximum: 200 },
      { kind: "worker", status: 201, format: "json", maximum: 16384 },
      { kind: "worker", status: 200, format: "html", maximum: 1 },
      { kind: "worker", status: 200, format: "json", maximum: 6291457 },
      { kind: "storage-write", url: "https://example.invalid" },
    ])
      expect(serviceResponsePolicySchema.safeParse(invalid).success).toBe(
        false,
      );
  });
  it("accepts only successful bounded Prometheus text responses", () => {
    const policy = { kind: "database-metrics" as const };
    for (const type of [
      "text/plain",
      "text/plain; version=0.0.4",
      "text/plain;charset=utf-8;version=0.0.4",
      "TEXT/PLAIN; VERSION=0.0.4; CHARSET=UTF-8",
    ])
      expect(serviceResponsePlan(policy, 200, type)).toEqual({
        maximum: 2097152,
        format: "text",
      });
    for (const type of [
      null,
      "application/json",
      "text/plain;version=1.0",
      "text/plain;charset=latin1",
      "text/plain;arbitrary=true",
    ])
      expect(() => serviceResponsePlan(policy, 200, type)).toThrow(
        "transport_outcome_unknown",
      );
    expect(() => serviceResponsePlan(policy, 403, "text/plain")).toThrow(
      "transport_outcome_unknown",
    );
  });
  it("preserves exact worker status, JSON and empty acknowledgement contracts", () => {
    expect(
      serviceResponsePlan(
        { kind: "worker", status: 200, format: "json", maximum: 16384 },
        200,
        "application/json",
      ),
    ).toEqual({ maximum: 16384, format: "json" });
    expect(
      serviceResponsePlan(
        { kind: "worker", status: 202, format: "empty", maximum: 0 },
        202,
        null,
      ),
    ).toEqual({ maximum: 0, format: "empty" });
    expect(() =>
      serviceResponsePlan(
        { kind: "worker", status: 200, format: "json", maximum: 16384 },
        201,
        "application/json",
      ),
    ).toThrow("transport_outcome_unknown");
    expect(() =>
      serviceResponsePlan(
        { kind: "worker", status: 200, format: "json", maximum: 16384 },
        200,
        "text/html",
      ),
    ).toThrow();
  });
  it("bounds binary reads and requires exact binary MIME before reading", () => {
    expect(
      serviceResponsePlan(
        { kind: "storage-read", maximum: 201 },
        200,
        "application/octet-stream",
      ),
    ).toEqual({ maximum: 201, format: "bytes" });
    for (const mime of [
      null,
      "text/html",
      "application/octet-stream; charset=utf-8",
    ])
      expect(() =>
        serviceResponsePlan({ kind: "storage-read", maximum: 201 }, 200, mime),
      ).toThrow("transport_outcome_unknown");
  });
  it("allows only bounded JSON on missing-object or upload acknowledgement statuses", () => {
    for (const status of [400, 404])
      expect(
        serviceResponsePlan(
          { kind: "storage-read", maximum: 201 },
          status,
          "application/json; charset=utf-8",
        ),
      ).toEqual({ maximum: 16384, format: "json" });
    expect(
      serviceResponsePlan({ kind: "storage-write" }, 200, "application/json"),
    ).toEqual({ maximum: 16384, format: "json" });
    for (const status of [200, 400, 404])
      expect(() =>
        serviceResponsePlan(
          status === 200
            ? { kind: "storage-write" }
            : { kind: "storage-read", maximum: 201 },
          status,
          "text/plain",
        ),
      ).toThrow();
    for (const status of [201, 202, 302, 401, 403, 409, 413, 500])
      for (const policy of [
        { kind: "storage-write" } as const,
        { kind: "storage-read", maximum: 201 } as const,
      ])
        expect(() =>
          serviceResponsePlan(policy, status, "application/json"),
        ).toThrow("transport_outcome_unknown");
  });
  it("binds actual live-image MIME to the fixed two MiB read limit", () => {
    for (const mimeType of ["image/png", "image/jpeg", "image/webp"] as const) {
      expect(
        serviceResponsePlan(
          { kind: "image-read", mimeType },
          200,
          mimeType.toUpperCase(),
        ),
      ).toEqual({ maximum: 2097152, format: "bytes" });
      for (const bad of [
        null,
        "text/html",
        "application/octet-stream",
        "image/png; charset=utf-8",
      ])
        expect(() =>
          serviceResponsePlan({ kind: "image-read", mimeType }, 200, bad),
        ).toThrow("transport_outcome_unknown");
      for (const status of [400, 404])
        expect(
          serviceResponsePlan(
            { kind: "image-read", mimeType },
            status,
            "application/json",
          ),
        ).toEqual({ maximum: 16384, format: "json" });
      for (const status of [201, 302, 401, 403, 500])
        expect(() =>
          serviceResponsePlan(
            { kind: "image-read", mimeType },
            status,
            "application/json",
          ),
        ).toThrow("transport_outcome_unknown");
    }
  });
  it("bounds user authorization replies while retaining statuses for the shared error mapper", () => {
    for (const status of [200, 400, 401, 403, 429, 500, 502, 503, 504])
      expect(
        serviceResponsePlan(
          { kind: "user-authorization" },
          status,
          "application/json",
        ),
      ).toEqual({ maximum: 16384, format: "json" });
    for (const status of [201, 204, 301, 404])
      expect(() =>
        serviceResponsePlan(
          { kind: "user-authorization" },
          status,
          "application/json",
        ),
      ).toThrow("transport_outcome_unknown");
    expect(() =>
      serviceResponsePlan({ kind: "user-authorization" }, 200, "text/html"),
    ).toThrow();
  });
});

describe("protected admission exchange modes", () => {
  it("allows only reserved-ID reads and creation, never credential updates or account enumeration", () => {
    const base = origin + "/auth/v1/admin/users",
      id = "00000000-0000-4000-8000-000000000001";
    expect(
      requireAdmissionAuthDestination(reference, "POST", base),
    ).toBeUndefined();
    expect(
      requireAdmissionAuthDestination(reference, "GET", base + "/" + id),
    ).toBeUndefined();
    for (const [method, url] of [
      ["PUT", base + "/" + id],
      ["DELETE", base + "/" + id],
      ["POST", base + "/" + id],
      ["GET", base],
      ["GET", base + "/bad"],
      ["GET", base + "/" + id + "?email=private"],
      ["GET", origin + "/auth/v1/user"],
      ["POST", origin + "/auth/v1/signup"],
    ])
      expect(() =>
        requireAdmissionAuthDestination(reference, method!, url!),
      ).toThrow("invalid_input");
  });
  it.each([
    "auth-administration",
    "admission-database",
    "auth-reset",
    "auth-health",
    "reset-database",
  ] as const)(
    "bounds %s responses and preserves only known status envelopes",
    (kind) => {
      for (const status of [
        200, 400, 401, 403, 404, 409, 422, 429, 500, 502, 503, 504,
      ])
        expect(
          serviceResponsePlan({ kind }, status, "application/json"),
        ).toEqual({ maximum: 16384, format: "json" });
      expect(() =>
        serviceResponsePlan({ kind }, 201, "application/json"),
      ).toThrow("transport_outcome_unknown");
      expect(() => serviceResponsePlan({ kind }, 200, "text/html")).toThrow();
    },
  );
  it("keeps reset writes and compatibility reads on separate exact Auth routes", () => {
    const user = "00000000-0000-4000-8000-000000000004";
    const url = origin + "/auth/v1/admin/users/" + user;
    expect(
      requireResetAuthDestination(reference, "auth-reset", "PUT", url),
    ).toBeUndefined();
    expect(
      requireResetAuthDestination(
        reference,
        "auth-health",
        "GET",
        origin + "/auth/v1/health",
      ),
    ).toBeUndefined();
    for (const method of ["GET", "POST", "DELETE"])
      expect(() =>
        requireResetAuthDestination(reference, "auth-reset", method, url),
      ).toThrow("invalid_input");
    for (const wrong of [
      origin + "/auth/v1/admin/users",
      origin + "/auth/v1/admin/users/bad",
      url + "?password=private",
      url + "/",
      origin + "/auth/v1/user",
    ])
      expect(() =>
        requireResetAuthDestination(reference, "auth-reset", "PUT", wrong),
      ).toThrow("invalid_input");
    expect(() =>
      requireResetAuthDestination(
        reference,
        "auth-health",
        "POST",
        origin + "/auth/v1/health",
      ),
    ).toThrow("invalid_input");
    expect(() =>
      requireResetAuthDestination(
        reference,
        "auth-health",
        "GET",
        origin + "/auth/v1/health?version=private",
      ),
    ).toThrow("invalid_input");
  });
});

it("bounds protected configuration JSON separately for valid maximum-length Unicode credentials", () => {
  expect(
    serviceResponsePlan(
      { kind: "configuration-database" },
      200,
      "application/json",
    ),
  ).toEqual({ maximum: 32768, format: "json" });
  expect(
    serviceResponsePlan(
      { kind: "configuration-database" },
      403,
      "application/json",
    ),
  ).toEqual({ maximum: 32768, format: "json" });
  expect(() =>
    serviceResponsePlan(
      { kind: "configuration-database" },
      302,
      "application/json",
    ),
  ).toThrow("transport_outcome_unknown");
  expect(() =>
    serviceResponsePlan({ kind: "configuration-database" }, 200, "text/html"),
  ).toThrow("invalid_input");
});

it("runtime exchanges use only their fixed service GET route", () => {
  const url = origin + "/functions/v1/eb-images/__eb_runtime";
  expect(() =>
    requireFunctionRuntimeDestination(reference, "images", "GET", url),
  ).not.toThrow();
  for (const [method, target] of [
    ["POST", url],
    ["GET", origin + "/functions/v1/job-dispatch/__eb_runtime"],
    ["GET", url + "?nonce=bad"],
    ["GET", url + "/"],
    ["GET", "https://example.invalid/functions/v1/eb-images/__eb_runtime"],
  ])
    expect(() =>
      requireFunctionRuntimeDestination(reference, "images", method!, target!),
    ).toThrow("invalid_input");
});
it("runtime observations require a known service, a strict nonce and bounded JSON response", () => {
  const policy = {
    kind: "function-runtime" as const,
    service: "images" as const,
    nonce: "00000000-0000-4000-8000-000000000001",
  };
  expect(serviceResponsePolicySchema.parse(policy)).toEqual(policy);
  for (const invalid of [
    { ...policy, nonce: "bad" },
    { ...policy, service: "unknown" },
    { ...policy, maximum: 8192 },
  ])
    expect(serviceResponsePolicySchema.safeParse(invalid).success).toBe(false);
  for (const status of [
    200, 400, 401, 403, 404, 405, 409, 429, 500, 502, 503, 504,
  ])
    expect(serviceResponsePlan(policy, status, "application/json")).toEqual({
      maximum: 4096,
      format: "json",
    });
  expect(() => serviceResponsePlan(policy, 201, "application/json")).toThrow(
    "transport_outcome_unknown",
  );
  expect(() => serviceResponsePlan(policy, 200, "text/html")).toThrow(
    "invalid_input",
  );
});

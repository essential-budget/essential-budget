import { describe, expect, it } from "vitest";
import {
  hostedFileConfiguration,
  hostedUserToken,
  authenticatedFileUser,
  hostedFileDestination,
  fileResponseLength,
  fileHttpFailure,
  storedImageAbsent,
  storageDeletionFor,
} from "../src/server/hosted-file-policy.js";
const reference = "a".repeat(20);
const objectId = "00000000-0000-4000-8000-000000000001";
const config = {
  projectReference: reference,
  publishableKey: "sb_publishable_" + "p".repeat(32),
  secretKey: "sb_secret_" + "s".repeat(32),
};
describe("trusted hosted file request policy", () => {
  it("validates fixed configuration without leaking rejected values", () => {
    expect(hostedFileConfiguration(config)).toEqual({
      ...config,
      timeoutMs: 10000,
    });
    expect(hostedFileConfiguration({ ...config, timeoutMs: 1 }).timeoutMs).toBe(
      1,
    );
    for (const patch of [
      { projectReference: "https://example.invalid" },
      { projectReference: reference + ".evil" },
      { publishableKey: config.secretKey },
      { secretKey: config.publishableKey },
      { secretKey: "legacy.jwt.token" },
      { timeoutMs: 0 },
      { timeoutMs: 10001 },
      { timeoutMs: 0.5 },
      { url: "https://example.invalid" },
    ])
      expect(() => hostedFileConfiguration({ ...config, ...patch })).toThrow(
        /^invalid_input$/,
      );
  });
  it("requires actual current Auth user results after token shape screening", () => {
    expect(hostedUserToken("a.b.c")).toBe("a.b.c");
    for (const value of [
      null,
      config.secretKey,
      "Bearer a.b.c",
      "a.b.c\n",
      "a.b.c.d",
      "a".repeat(16385),
    ])
      expect(() => hostedUserToken(value)).toThrow(/^unauthenticated$/);
    expect(
      authenticatedFileUser({
        id: objectId,
        role: "authenticated",
        email: "synthetic@example.invalid",
      }),
    ).toBeUndefined();
    for (const value of [
      null,
      { id: objectId, role: "service_role" },
      { id: "foreign", role: "authenticated" },
    ])
      expect(() => authenticatedFileUser(value)).toThrow(/^unauthenticated$/);
  });
  it("admits only fixed RPC and image namespace destinations", () => {
    for (const path of [
      "/auth/v1/user",
      "/rest/v1/rpc/fn_image_confirm",
      "/storage/v1/object/eb-images",
      `/storage/v1/object/sign/eb-images/${objectId}`,
      `/storage/v1/object/authenticated/eb-images/${objectId}`,
    ])
      expect(hostedFileDestination(reference, path)).toBe(
        `https://${reference}.supabase.co${path}`,
      );
    for (const path of [
      "https://example.invalid/",
      "//example.invalid/",
      "/auth/v1/user?redirect=elsewhere",
      "/rest/v1/rpc/arbitrary",
      `/storage/v1/object/sign/other/${objectId}`,
      `/storage/v1/object/sign/eb-images/${objectId}/..`,
    ])
      expect(() => hostedFileDestination(reference, path)).toThrow(
        /^invalid_input$/,
      );
    expect(() => hostedFileDestination("foreign", "/auth/v1/user")).toThrow(
      /^invalid_input$/,
    );
  });
  it("rejects malformed and oversized declared lengths without requiring that header", () => {
    expect(fileResponseLength(null, 10)).toBeUndefined();
    expect(fileResponseLength("0", 10)).toBeUndefined();
    expect(fileResponseLength("10", 10)).toBeUndefined();
    for (const value of [
      "11",
      "10000000000",
      "-1",
      "1.5",
      "1e1",
      " 1",
      "01",
      "invalid",
    ])
      expect(() => fileResponseLength(value, 10)).toThrow(/^file_unavailable$/);
  });
  it("maps only known status and SQL messages without returning raw diagnostics", () => {
    expect(fileHttpFailure(401, null, false, "user").code).toBe(
      "unauthenticated",
    );
    expect(fileHttpFailure(403, null, false, "user").code).toBe("denied");
    expect(fileHttpFailure(429, null, true, "user").code).toBe("retry_later");
    expect(fileHttpFailure(401, null, false, "service").code).toBe(
      "capability_unavailable",
    );
    expect(fileHttpFailure(403, null, false, "service").code).toBe(
      "capability_unavailable",
    );

    expect(
      fileHttpFailure(
        403,
        { code: "42501", message: "EB_UNAUTHENTICATED" },
        false,
        "user",
      ).code,
    ).toBe("unauthenticated");
    expect(
      fileHttpFailure(
        403,
        { code: "22023", message: "EB_UNAUTHENTICATED" },
        false,
        "user",
      ).code,
    ).toBe("denied");
    expect(
      fileHttpFailure(
        403,
        { code: "42501", message: "EB_DENIED" },
        false,
        "user",
      ).code,
    ).toBe("denied");
    for (const [state, message, code] of [
      ["22023", "EB_INVALID_INPUT", "invalid_input"],
      ["P0001", "EB_UPLOAD_EXPIRED", "upload_expired"],
      ["P0001", "EB_IMAGE_UNVERIFIED", "image_unverified"],
      ["22023", "EB_IMAGE_MISMATCH", "image_mismatch"],
      ["P0001", "EB_FILE_UNAVAILABLE", "file_unavailable"],
      ["P0001", "EB_FILE_IN_USE", "file_in_use"],
      ["23514", "EB_IMMUTABLE_FILE", "immutable_file"],
    ])
      expect(
        fileHttpFailure(400, { code: state, message }, true, "user").code,
      ).toBe(code);
    expect(
      fileHttpFailure(
        400,
        { code: "22023", message: "EB_INVALID_INPUT" },
        false,
        "user",
      ).code,
    ).toBe("invalid_input");
    for (const body of [null, { code: "42501", message: "EB_INVALID_INPUT" }])
      expect(fileHttpFailure(400, body, false, "user").code).toBe(
        "retry_later",
      );
    for (const message of [
      "EB_INVALID_INPUT",
      "EB_IMMUTABLE_FILE",
      "private diagnostic",
      "__proto__",
      "constructor",
    ])
      expect(
        fileHttpFailure(400, { code: "P0001", message }, true, "user").code,
      ).toBe("capability_unavailable");
    expect(
      fileHttpFailure(
        400,
        { code: "22023", message: "EB_INVALID_INPUT" },
        false,
        "service",
      ).code,
    ).toBe("invalid_input");
    expect(fileHttpFailure(500, null, true, "user").code).toBe(
      "transport_outcome_unknown",
    );
    expect(fileHttpFailure(500, null, false, "user").code).toBe("retry_later");
    expect(fileHttpFailure(409, null, true, "user").code).toBe("retry_later");
  });
  it("recognizes session and token failures only from the current-user Auth endpoint", () => {
    for (const code of [
      "bad_jwt",
      "no_authorization",
      "session_not_found",
      "session_expired",
      "user_not_found",
    ]) {
      for (const body of [
        { code, message: "private" },
        { code: 403, error_code: code, msg: "private" },
      ]) {
        for (const status of [400, 403])
          expect(fileHttpFailure(status, body, false, "auth").code).toBe(
            "unauthenticated",
          );
        expect(fileHttpFailure(403, body, false, "user").code).toBe("denied");
        expect(fileHttpFailure(403, body, false, "service").code).toBe(
          "capability_unavailable",
        );
      }
    }
    expect(fileHttpFailure(401, null, false, "auth").code).toBe(
      "unauthenticated",
    );
    expect(
      fileHttpFailure(403, { code: "user_banned" }, false, "auth").code,
    ).toBe("denied");
    expect(fileHttpFailure(403, null, false, "auth").code).toBe("denied");
    expect(
      fileHttpFailure(500, { code: "session_not_found" }, false, "auth").code,
    ).toBe("retry_later");
  });
  it("requires exact missing-object evidence instead of treating every 400 or 404 as absence", () => {
    const absent = {
      statusCode: "404",
      error: "not_found",
      message: "Object not found",
    };
    expect(storedImageAbsent(400, absent)).toBe(true);
    expect(
      storedImageAbsent(404, { ...absent, statusCode: 404, code: "NoSuchKey" }),
    ).toBe(true);
    for (const status of [200, 401, 403, 500])
      expect(storedImageAbsent(status, absent)).toBe(false);
    for (const body of [
      null,
      { ...absent, code: "NoSuchBucket" },
      { ...absent, error: "Unauthorized" },
      { ...absent, statusCode: 400 },
    ])
      expect(storedImageAbsent(400, body)).toBe(false);
  });
  it("accepts an exact or already absent deletion result, refusing foreign names", () => {
    expect(storageDeletionFor(objectId, [])).toBeUndefined();
    expect(
      storageDeletionFor(objectId, [
        { name: objectId, bucket_id: "eb-images" },
      ]),
    ).toBeUndefined();
    for (const body of [
      null,
      [{ name: "00000000-0000-4000-8000-000000000002" }],
      [{ name: objectId, bucket_id: "foreign" }],
      [{ name: objectId }, { name: objectId }],
    ])
      expect(() => storageDeletionFor(objectId, body)).toThrow(
        /^file_unavailable$/,
      );
  });
});

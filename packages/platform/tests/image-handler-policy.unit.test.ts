import { describe, expect, it } from "vitest";
import {
  imageServiceEnvironment,
  imageUserAuthorization,
  requireImageServiceKey,
  requireImageJson,
  emptyImageCleanupRequest,
} from "../src/server/image-handler-policy.js";
const reference = "a".repeat(20);
const publishableKey = "sb_publishable_" + "p".repeat(32);
const secretKey = "sb_secret_" + "s".repeat(32);
const environment = {
  url: `https://${reference}.supabase.co`,
  publishableKeys: JSON.stringify({ default: publishableKey }),
  secretKeys: JSON.stringify({ default: secretKey }),
};
describe("image service runtime and caller policy", () => {
  it("selects only the configured modern default keys and exact project origin", () => {
    expect(imageServiceEnvironment(environment)).toEqual({
      projectReference: reference,
      publishableKey,
      secretKey,
      timeoutMs: 10000,
    });
    for (const patch of [
      { url: "https://example.invalid" },
      { url: environment.url + "/" },
      { publishableKeys: "private invalid JSON" },
      { secretKeys: JSON.stringify({ other: secretKey }) },
      { secretKeys: JSON.stringify({ default: publishableKey }) },
    ])
      expect(() =>
        imageServiceEnvironment({ ...environment, ...patch }),
      ).toThrow(/^capability_unavailable$/);
    expect(() => imageServiceEnvironment(null)).toThrow(
      /^capability_unavailable$/,
    );
  });
  it("separates user bearer tokens from a trusted service API key", () => {
    expect(imageUserAuthorization("Bearer a.b.c")).toBe("a.b.c");
    for (const value of [null, "Basic a.b.c", "Bearer " + secretKey])
      expect(() => imageUserAuthorization(value)).toThrow(/^unauthenticated$/);
    expect(requireImageServiceKey(secretKey, secretKey)).toBeUndefined();
    for (const value of [
      null,
      "a".repeat(513),
      "short",
      secretKey.slice(0, -1) + "x",
      publishableKey,
      "s".repeat(secretKey.length - 1) + "é",
    ])
      expect(() => requireImageServiceKey(value, secretKey)).toThrow(
        /^unauthenticated$/,
      );
  });
  it("requires bounded JSON protocol input and an empty cleanup request", () => {
    for (const value of ["application/json", "application/json; charset=utf-8"])
      expect(requireImageJson(value)).toBeUndefined();
    for (const value of [null, "text/html", "application/json; charset=utf-16"])
      expect(() => requireImageJson(value)).toThrow(/^invalid_input$/);
    expect(emptyImageCleanupRequest({})).toBeUndefined();
    for (const value of [null, [], { objectId: "forged" }])
      expect(() => emptyImageCleanupRequest(value)).toThrow(/^invalid_input$/);
  });
});

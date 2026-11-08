import { describe, expect, it } from "vitest";
import {
  authDestination,
  authFailure,
  authIdentity,
  storedAuthSession,
} from "../src/hosted-auth-policy.js";
import {
  authSession,
  browserConnection,
  browserOrigin,
} from "./browser-auth-fixture.js";
describe("browser authentication boundary policy", () => {
  it("publishes only immutable identity metadata for the selected project", () => {
    const session = authSession();
    expect(authIdentity(null, browserConnection.projectReference)).toBeNull();
    const identity = authIdentity(session, browserConnection.projectReference);
    expect(identity).toEqual({
      userId: session.user.id,
      email: session.user.email,
      sessionId: "00000000-0000-4000-8000-000000000020",
    });
    expect(Object.isFrozen(identity)).toBe(true);
    expect(
      authIdentity(
        { ...session, user: { id: session.user.id } },
        browserConnection.projectReference,
      )?.email,
    ).toBeNull();
    for (const input of [
      undefined,
      {},
      { ...session, user: { id: "bad" } },
      { ...session, access_token: "invalid" },
      authSession("b".repeat(20)),
    ])
      expect(() =>
        authIdentity(input, browserConnection.projectReference),
      ).toThrow(expect.objectContaining({ code: "unauthenticated" }));
  });
  it("sanitizes provider failures without exposing diagnostics", () => {
    for (const input of [
      { status: 429 },
      { name: "AuthRetryableFetchError" },
      { status: 500 },
      { status: 503 },
    ])
      expect(authFailure(input).code).toBe("retry_later");
    for (const input of [
      { status: 401 },
      { status: 403 },
      ...[
        "invalid_credentials",
        "refresh_token_not_found",
        "refresh_token_already_used",
        "session_not_found",
      ].map((code) => ({ code })),
    ])
      expect(authFailure(input).code).toBe("unauthenticated");
    for (const input of [
      null,
      { status: 400, message: "private details" },
      {},
      { status: "500" },
    ])
      expect(authFailure(input).code).toBe("capability_unavailable");
  });
  it("permits only the selected project's password, refresh, user and local logout endpoints", () => {
    for (const path of [
      "/auth/v1/token?grant_type=password",
      "/auth/v1/token?grant_type=refresh_token",
      "/auth/v1/logout?scope=local",
    ])
      expect(authDestination(browserOrigin + path, browserOrigin, "POST")).toBe(
        browserOrigin + path,
      );
    expect(
      authDestination(browserOrigin + "/auth/v1/user", browserOrigin, "GET"),
    ).toBe(browserOrigin + "/auth/v1/user");
    for (const [url, method] of [
      ["https://example.invalid/auth/v1/token?grant_type=password", "POST"],
      [
        browserOrigin.replace("https://", "https://user@") + "/auth/v1/user",
        "GET",
      ],
      [
        browserOrigin.replace("https://", "https://:pass@") + "/auth/v1/user",
        "GET",
      ],
      [browserOrigin + "/auth/v1/user#secret", "GET"],
      [browserOrigin + "/auth/v1/user?x=1", "GET"],
      [browserOrigin + "/auth/v1/user", "POST"],
      [browserOrigin + "/auth/v1/token?grant_type=client_credentials", "POST"],
      [browserOrigin + "/auth/v1/token?grant_type=password", "GET"],
      [browserOrigin + "/auth/v1/logout?scope=global", "POST"],
      [browserOrigin + "/auth/v1/admin/users", "POST"],
    ])
      expect(() => authDestination(url!, browserOrigin, method!)).toThrow();
  });
});

it("checks stored credentials before refresh and rejects malformed or oversized storage", () => {
  const raw = JSON.stringify(authSession());
  expect(
    storedAuthSession(null, browserConnection.projectReference),
  ).toBeNull();
  expect(storedAuthSession(raw, browserConnection.projectReference)).toBe(raw);
  for (const input of [
    "null",
    "{}",
    "invalid",
    "x".repeat(256 * 1024 + 1),
    JSON.stringify({ ...authSession(), refresh_token: "" }),
    JSON.stringify(authSession("b".repeat(20))),
  ])
    expect(() =>
      storedAuthSession(input, browserConnection.projectReference),
    ).toThrow(expect.objectContaining({ code: "unauthenticated" }));
});

import { describe, expect, it } from "vitest";
import { browserAdmissionIdentity } from "../src/browser-instance-admission-policy.js";
const identity = {
  userId: "00000000-0000-4000-8000-000000000001",
  sessionId: "00000000-0000-4000-8000-000000000002",
  email: "member@example.test",
};
describe("Auth admission identity", () => {
  it("exposes a frozen anonymous identity only for signed-out Auth", () => {
    const value = browserAdmissionIdentity({ status: "signed-out" });
    expect(value).toEqual({ userId: null, sessionId: null });
    expect(Object.isFrozen(value)).toBe(true);
  });
  it.each([null, "member@example.test"])(
    "detaches authenticated identity without retaining email %s",
    (email) => {
      const input = {
        status: "authenticated",
        identity: { ...identity, email },
      };
      const value = browserAdmissionIdentity(input);
      input.identity.userId = identity.sessionId;
      expect(value).toEqual({
        userId: identity.userId,
        sessionId: identity.sessionId,
      });
      expect(Object.isFrozen(value)).toBe(true);
    },
  );
  it.each([
    null,
    {},
    { status: "checking" },
    { status: "error" },
    { status: "signed-out", identity },
    {
      status: "authenticated",
      identity: { ...identity, sessionId: "invalid" },
    },
    { status: "authenticated", identity: { ...identity, email: "invalid" } },
    { status: "authenticated", identity: { ...identity, extra: true } },
  ])("refuses unavailable or malformed identity %#", (input) => {
    expect(browserAdmissionIdentity(input)).toBeNull();
  });
});

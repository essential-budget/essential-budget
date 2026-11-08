import { describe, expect, it } from "vitest";
import { matchesChangeRead } from "../src/change-read-policy.js";
const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const request = { scope: { kind: "personal", id }, afterRevision: 0 };
const response = {
  ...request,
  state: "changes",
  scopeRevision: 0,
  minimumRetainedRevision: 0,
  changes: [],
};
describe("cursor response correlation", () => {
  it("requires the exact validated scope and requested cursor", () => {
    expect(matchesChangeRead(request, response)).toBe(true);
    expect(matchesChangeRead(null, response)).toBe(false);
    expect(matchesChangeRead(request, null)).toBe(false);
    expect(
      matchesChangeRead(request, {
        ...response,
        scope: { kind: "budget", id },
      }),
    ).toBe(false);
    expect(
      matchesChangeRead(request, {
        ...response,
        scope: { kind: "personal", id: other },
      }),
    ).toBe(false);
    expect(
      matchesChangeRead(request, {
        ...response,
        afterRevision: 1,
        scopeRevision: 1,
      }),
    ).toBe(false);
    expect(
      matchesChangeRead(request, {
        ...request,
        state: "resync",
        scopeRevision: 2,
        minimumRetainedRevision: 1,
        reason: "history-pruned",
      }),
    ).toBe(true);
  });
});

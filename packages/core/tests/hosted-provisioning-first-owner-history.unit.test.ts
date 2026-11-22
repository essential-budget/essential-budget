import { expect, it } from "vitest";
import {
  parseProvisioningFirstOwnerHistoryCursor as cursor,
  provisioningFirstOwnerHistoryPage as page,
  provisioningFirstOwnerHistoryPageSize,
} from "../src/hosted-provisioning-first-owner-history.js";
const setup = {
  runId: "00000000-0000-4000-8000-000000000001",
  organizationSlug: "synthetic-org",
  region: "us-east-1",
  groupName: "Synthetic group",
  requestedAt: "2026-11-17T12:00:00.000Z",
  buildId: "a".repeat(64),
};
const project = {
  reference: "abcdefghijklmnopqrst",
  organizationSlug: setup.organizationSlug,
  name: "essential-budget-" + setup.runId,
  region: setup.region,
  createdAt: setup.requestedAt,
};
function entry(index: number, retiredAt = "2026-11-17T12:00:02.000Z") {
  const requestId =
    "00000000-0000-4000-8000-" + String(index).padStart(12, "0");
  return {
    format: 1,
    retiredAt,
    owner: {
      format: 1,
      intent: {
        requestId,
        originId: "00000000-0000-4000-8000-000000000002",
        originCreatedAt: setup.requestedAt,
        setup,
        project,
        email: "owner@example.invalid",
      },
      instanceId: "00000000-0000-4000-8000-000000000005",
      userId:
        "00000000-0000-4000-8000-" + String(index + 100).padStart(12, "0"),
      createdAt: "2026-11-17T12:00:01.000Z",
      dispatched: true,
      provisionedAt: null,
    },
  };
}
it("parses only canonical nullable history coordinates and captures an immutable cursor", () => {
  expect(cursor(null)).toBeNull();
  const input = {
      retiredAt: entry(40).retiredAt,
      requestId: entry(40).owner.intent.requestId,
    },
    parsed = cursor(input);
  expect(parsed).toEqual(input);
  expect(Object.isFrozen(parsed)).toBe(true);
  input.retiredAt = "changed";
  expect(parsed!.retiredAt).toBe("2026-11-17T12:00:02.000Z");
  for (const input of [
    undefined,
    {},
    { ...parsed, requestId: "bad" },
    { ...parsed, retiredAt: "2026-11-17T12:00:02Z" },
    { ...parsed, offset: 30 },
  ])
    expect(() => cursor(input)).toThrow(/^invalid_input$/);
});
it("returns a bounded immutable page and a cursor only when a sentinel exists", () => {
  expect(provisioningFirstOwnerHistoryPageSize).toBe(30);
  expect(page([], null)).toEqual({ entries: [], nextCursor: null });
  const rows = Array.from({ length: 31 }, (_, index) => entry(40 - index)),
    first = page(rows, null);
  expect(first.entries).toEqual(rows.slice(0, 30));
  expect(first.nextCursor).toEqual({
    retiredAt: entry(11).retiredAt,
    requestId: entry(11).owner.intent.requestId,
  });
  expect(Object.isFrozen(first)).toBe(true);
  expect(Object.isFrozen(first.entries)).toBe(true);
  expect(page([entry(10)], first.nextCursor)).toEqual({
    entries: [entry(10)],
    nextCursor: null,
  });
  expect(page(rows.slice(0, 30), null).nextCursor).toBeNull();
});
it("requires strict timestamp and UUID descent below the supplied cursor", () => {
  const boundary = {
    retiredAt: entry(40).retiredAt,
    requestId: entry(40).owner.intent.requestId,
  };
  expect(
    page([entry(39), entry(99, "2026-11-17T12:00:01.000Z")], boundary).entries,
  ).toHaveLength(2);
  for (const rows of [
    [entry(40)],
    [entry(41)],
    [entry(39, "2026-11-17T12:00:03.000Z")],
    [entry(39), entry(40)],
    [entry(39, "2026-11-17T12:00:01.000Z"), entry(38)],
    [entry(39), entry(39, "2026-11-17T12:00:01.000Z")],
  ])
    expect(() => page(rows, boundary)).toThrow("capability_unavailable");
});
it("rejects malformed, oversized and completed archival observations instead of skipping them", () => {
  for (const rows of [
    null,
    {},
    Array.from({ length: 32 }, (_, index) => entry(50 - index)),
    [{}],
    [
      {
        ...entry(40),
        owner: {
          ...entry(40).owner,
          provisionedAt: "2026-11-17T12:00:02.000Z",
        },
      },
    ],
  ])
    expect(() => page(rows, null)).toThrow("capability_unavailable");
  expect(() => page([], {})).toThrow("invalid_input");
});

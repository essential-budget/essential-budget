import { describe, expect, it } from "vitest";
import {
  advanceInstanceInvitationsPage,
  instanceInvitationItemSchema,
  instanceInvitationsPageSchema,
  instanceInvitationsRequestSchema,
  matchesInstanceInvitationsPage,
  type InstanceInvitationItem,
  type InstanceInvitationsPage,
} from "../src/instance-invitations.js";
import { id } from "./fixtures.js";

const stamp = "2026-11-15T00:00:00.000Z";
const earlier = "2026-11-14T00:00:00.000Z";
const request = { after: null, expectedScopeRevision: null };
const cursor = (n: number) => ({ id: id(n), createdAt: stamp });
function item(n = 10): InstanceInvitationItem {
  return {
    id: id(n),
    createdBy: id(1),
    createdAt: stamp,
    expiresAt: "2026-11-22T00:00:00.000Z",
    acceptedAt: null,
    revokedAt: null,
    declinedAt: null,
    version: 1,
  };
}
function page(): InstanceInvitationsPage {
  return {
    actorId: id(1),
    instanceId: id(3),
    scopeRevision: 7,
    after: null,
    nextAfter: null,
    totalCount: 1,
    items: [item()],
  };
}

describe("current instance invitation lifecycle contract", () => {
  it("retains pending, expired and terminal lifecycle without asserting link authority", () => {
    for (const row of [
      item(),
      { ...item(), createdAt: "2020-01-01T00:00:00.000Z", expiresAt: earlier },
      { ...item(), acceptedAt: stamp, version: 2 },
      { ...item(), revokedAt: stamp, version: 2 },
      { ...item(), declinedAt: stamp, version: 2 },
    ]) {
      expect(instanceInvitationItemSchema.parse(row)).toEqual(row);
    }
  });
  it.each([
    { expiresAt: stamp },
    { expiresAt: earlier },
    { expiresAt: null },
    { createdAt: "2026-02-30T00:00:00.000Z" },
    { createdAt: "0000-01-01T00:00:00.000Z" },
    { acceptedAt: stamp, revokedAt: stamp },
    { declinedAt: stamp, revokedAt: stamp },
    { declinedAt: stamp, acceptedAt: stamp },
    { version: 0 },
    { version: Number.MAX_SAFE_INTEGER + 1 },
    { createdBy: "invalid" },
    { tokenDigest: "ab".repeat(32) },
    { token: "cd".repeat(32) },
    { role: "administrator" },
    { budgetId: id(20) },
    { email: "synthetic@example.invalid" },
  ])("rejects invalid, contradictory or expanded lifecycle %#", (patch) => {
    expect(
      instanceInvitationItemSchema.safeParse({ ...item(), ...patch }).success,
    ).toBe(false);
  });
  it("detaches every parsed page row from input", () => {
    const input = page();
    const output = instanceInvitationsPageSchema.parse(input);
    input.items[0]!.version = 2;
    input.items.length = 0;
    expect(output.items).toEqual([item()]);
  });
  it("requires an observed revision on continuation and allows an initial revision pin", () => {
    for (const input of [
      request,
      { ...request, expectedScopeRevision: 0 },
      { after: cursor(10), expectedScopeRevision: 7 },
    ])
      expect(instanceInvitationsRequestSchema.parse(input)).toEqual(input);
  });
  it.each([
    null,
    {},
    { ...request, actorId: id(1) },
    { ...request, instanceId: id(3) },
    { ...request, limit: 1000 },
    { ...request, status: "pending" },
    { ...request, after: cursor(10) },
    { ...request, expectedScopeRevision: -1 },
    { ...request, expectedScopeRevision: 0.5 },
    { ...request, expectedScopeRevision: Number.MAX_SAFE_INTEGER + 1 },
    { after: { ...cursor(10), token: "secret" }, expectedScopeRevision: 7 },
  ])("refuses malformed or authority-bearing requests %#", (input) => {
    expect(instanceInvitationsRequestSchema.safeParse(input).success).toBe(
      false,
    );
  });
  it("allows descending timestamps with ascending IDs only within each timestamp", () => {
    expect(
      instanceInvitationsPageSchema.parse({
        ...page(),
        totalCount: 3,
        items: [item(10), item(11), { ...item(9), createdAt: earlier }],
      }).items,
    ).toHaveLength(3);
    expect(
      instanceInvitationsPageSchema.parse({
        ...page(),
        after: cursor(9),
        nextAfter: cursor(10),
        totalCount: 3,
      }).nextAfter,
    ).toEqual(cursor(10));
  });
  it.each([
    { items: [item(10), item(10)], totalCount: 2 },
    { items: [item(11), item(10)], totalCount: 2 },
    { items: [{ ...item(10), createdAt: earlier }, item(11)], totalCount: 2 },
    { after: cursor(10) },
    { after: cursor(11) },
    { after: { ...cursor(9), createdAt: earlier } },
    { totalCount: 0 },
    { totalCount: -1 },
    { nextAfter: cursor(10) },
    { nextAfter: cursor(10), totalCount: 2, items: [] },
    { nextAfter: cursor(11), totalCount: 2 },
    { nextAfter: { ...cursor(10), createdAt: earlier }, totalCount: 2 },
    {
      items: Array.from({ length: 101 }, (_, n) => item(n + 10)),
      totalCount: 101,
    },
    { tokenDigest: "ab".repeat(32) },
    { actorId: "invalid" },
    { instanceId: "invalid" },
    { scopeRevision: Number.MAX_SAFE_INTEGER + 1 },
  ])(
    "refuses reordered, oversized, contradictory or expanded pages %#",
    (patch) => {
      expect(
        instanceInvitationsPageSchema.safeParse({ ...page(), ...patch })
          .success,
      ).toBe(false);
    },
  );
  it("binds actor, instance, cursor and explicit revision", () => {
    expect(matchesInstanceInvitationsPage(request, page(), id(1), id(3))).toBe(
      true,
    );
    expect(
      matchesInstanceInvitationsPage(
        { ...request, expectedScopeRevision: 7 },
        page(),
        id(1),
        id(3),
      ),
    ).toBe(true);
    expect(
      matchesInstanceInvitationsPage(
        { after: cursor(9), expectedScopeRevision: 7 },
        { ...page(), after: cursor(9), totalCount: 2 },
        id(1),
        id(3),
      ),
    ).toBe(true);
  });
  it.each([
    [null, page(), id(1), id(3)],
    [request, null, id(1), id(3)],
    [request, page(), "invalid", id(3)],
    [request, page(), id(1), "invalid"],
    [request, page(), id(2), id(3)],
    [request, page(), id(1), id(4)],
    [{ ...request, expectedScopeRevision: 6 }, page(), id(1), id(3)],
    [request, { ...page(), after: cursor(9), totalCount: 2 }, id(1), id(3)],
    [{ after: cursor(9), expectedScopeRevision: 7 }, page(), id(1), id(3)],
    [
      { after: cursor(8), expectedScopeRevision: 7 },
      { ...page(), after: cursor(9), totalCount: 2 },
      id(1),
      id(3),
    ],
    [
      { after: { ...cursor(9), createdAt: earlier }, expectedScopeRevision: 7 },
      { ...page(), after: cursor(9), totalCount: 2 },
      id(1),
      id(3),
    ],
  ])("rejects mismatched envelope %#", (input, output, actor, instance) => {
    expect(matchesInstanceInvitationsPage(input, output, actor, instance)).toBe(
      false,
    );
  });
  it("advances exact page progress and terminates only at the advertised total", () => {
    const first = advanceInstanceInvitationsPage(
      request,
      { ...page(), nextAfter: cursor(10), totalCount: 2 },
      id(1),
      id(3),
      { received: 0, totalCount: null },
    );
    expect(first).toEqual({
      progress: { received: 1, totalCount: 2 },
      next: { after: cursor(10), expectedScopeRevision: 7 },
    });
    expect(
      advanceInstanceInvitationsPage(
        first.next,
        { ...page(), after: cursor(10), items: [item(11)], totalCount: 2 },
        id(1),
        id(3),
        first.progress,
      ),
    ).toEqual({
      progress: { received: 2, totalCount: 2 },
      next: null,
    });
    expect(
      advanceInstanceInvitationsPage(
        request,
        { ...page(), items: [], totalCount: 0 },
        id(1),
        id(3),
        { received: 0, totalCount: null },
      ),
    ).toEqual({
      progress: { received: 0, totalCount: 0 },
      next: null,
    });
  });
  it("refuses wrong identity, incomplete terminal history and changed traversal totals", () => {
    expect(() =>
      advanceInstanceInvitationsPage(request, page(), id(1), id(4), {
        received: 0,
        totalCount: null,
      }),
    ).toThrow("invalid_input");
    expect(() =>
      advanceInstanceInvitationsPage(
        request,
        { ...page(), totalCount: 2 },
        id(1),
        id(3),
        { received: 0, totalCount: null },
      ),
    ).toThrow("invalid_input");
    expect(() =>
      advanceInstanceInvitationsPage(
        { after: cursor(9), expectedScopeRevision: 7 },
        { ...page(), after: cursor(9), totalCount: 2 },
        id(1),
        id(3),
        { received: 1, totalCount: 3 },
      ),
    ).toThrow("invalid_input");
  });
});

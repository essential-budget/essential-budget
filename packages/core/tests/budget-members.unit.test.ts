import { describe, expect, it } from "vitest";
import {
  budgetMemberSchema,
  budgetMembersRequestSchema,
  budgetMembersResultSchema,
  budgetMembersSnapshot,
  matchesBudgetMembersRequest,
  type BudgetMembersResult,
} from "../src/budget-members.js";
import { id } from "./fixtures.js";

function result(): BudgetMembersResult {
  return {
    budgetId: id(20),
    actorId: id(1),
    budgetVersion: 1,
    scopeRevision: 0,
    shareDetailsVisibleToAll: false,
    members: [
      {
        userId: id(1),
        email: "owner@example.invalid",
        role: "owner",
        version: 1,
        createdAt: "2026-01-02T03:04:05.678Z",
        active: true,
      },
      {
        userId: id(2),
        email: "reader@example.invalid",
        role: "view",
        version: 2,
        createdAt: "2026-01-02T03:04:05.678Z",
        active: true,
      },
      {
        userId: id(3),
        email: null,
        role: "edit",
        version: 3,
        createdAt: "2026-01-02T03:04:05.678Z",
        active: false,
      },
    ],
  };
}

describe("accepted budget-member read contracts", () => {
  it("requires a safe revision independent of budget and member row versions", () => {
    for (const scopeRevision of [
      undefined,
      -1,
      0.5,
      "1",
      Number.MAX_SAFE_INTEGER + 1,
    ])
      expect(
        budgetMembersResultSchema.safeParse({ ...result(), scopeRevision })
          .success,
      ).toBe(false);
    for (const scopeRevision of [0, 1, Number.MAX_SAFE_INTEGER])
      expect(
        budgetMembersResultSchema.parse({ ...result(), scopeRevision })
          .scopeRevision,
      ).toBe(scopeRevision);
  });
  it("accepts hidden owner details, nullable email and every retained role", () => {
    const value = result();
    expect(budgetMembersResultSchema.parse(value)).toEqual(value);
  });
  it.each(["view", "edit"] as const)(
    "%s can read only when sharing details are visible",
    (role) => {
      const value = result();
      value.actorId = id(2);
      value.members[1]!.role = role;
      expect(budgetMembersResultSchema.safeParse(value).success).toBe(false);
      value.shareDetailsVisibleToAll = true;
      expect(budgetMembersResultSchema.parse(value)).toEqual(value);
    },
  );
  it("refuses a missing or inactive caller even with visible details", () => {
    const value = result();
    value.shareDetailsVisibleToAll = true;
    for (const actorId of [id(3), id(99)]) {
      expect(
        budgetMembersResultSchema.safeParse({ ...value, actorId }).success,
      ).toBe(false);
    }
  });
  it("requires a nonempty roster with unique members", () => {
    const value = result();
    expect(
      budgetMembersResultSchema.safeParse({ ...value, members: [] }).success,
    ).toBe(false);
    expect(
      budgetMembersResultSchema.safeParse({
        ...value,
        members: [...value.members, value.members[0]],
      }).success,
    ).toBe(false);
  });
  it("represents unavailable owners without granting their authority to a viewer", () => {
    const value = result();
    value.members[0]!.active = false;
    value.actorId = id(2);
    value.shareDetailsVisibleToAll = true;
    expect(budgetMembersResultSchema.parse(value)).toEqual(value);
    expect(
      value.members.find((member) => member.userId === value.actorId)?.role,
    ).toBe("view");
  });
  it.each([
    null,
    {},
    { budgetId: "invalid" },
    { budgetId: id(20), actorId: id(2) },
    { budgetId: id(20), includeInvitations: true },
  ])("rejects malformed or authority-expanding input %#", (input) => {
    expect(budgetMembersRequestSchema.safeParse(input).success).toBe(false);
  });
  it.each([
    { userId: "invalid" },
    { email: "private diagnostic" },
    { role: "administrator" },
    { version: 0 },
    { version: Number.MAX_SAFE_INTEGER + 1 },
    { createdAt: "2026-02-30T00:00:00.000Z" },
    { active: "true" },
    { username: "unrequested profile" },
    { tokenDigest: "a".repeat(64) },
  ])("rejects malformed or private member fields %#", (patch) => {
    expect(
      budgetMemberSchema.safeParse({ ...result().members[0], ...patch })
        .success,
    ).toBe(false);
  });
  it("rejects extra envelope fields and unsafe budget versions", () => {
    expect(
      budgetMembersResultSchema.safeParse({ ...result(), invitations: [] })
        .success,
    ).toBe(false);
    expect(
      budgetMembersResultSchema.safeParse({
        ...result(),
        budgetVersion: Number.MAX_SAFE_INTEGER + 1,
      }).success,
    ).toBe(false);
  });
  it("binds validated responses to both requested budget and authenticated actor", () => {
    const value = result();
    const request = { budgetId: id(20) };
    expect(matchesBudgetMembersRequest(request, value, id(1))).toBe(true);
    expect(matchesBudgetMembersRequest({}, value, id(1))).toBe(false);
    expect(matchesBudgetMembersRequest(request, {}, id(1))).toBe(false);
    expect(matchesBudgetMembersRequest(request, value, "invalid")).toBe(false);
    expect(
      matchesBudgetMembersRequest({ budgetId: id(21) }, value, id(1)),
    ).toBe(false);
    expect(matchesBudgetMembersRequest(request, value, id(2))).toBe(false);
  });
  it("publishes detached immutable state without freezing the caller's objects", () => {
    const value = result();
    const snapshot = budgetMembersSnapshot(value);
    expect(snapshot).toEqual(value);
    expect(snapshot).not.toBe(value);
    expect(snapshot.members).not.toBe(value.members);
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.members)).toBe(true);
    snapshot.members.forEach((member, index) => {
      expect(member).not.toBe(value.members[index]);
      expect(Object.isFrozen(member)).toBe(true);
      expect(Object.isFrozen(value.members[index])).toBe(false);
    });
    expect(() => snapshot.members.pop()).toThrow();
    expect(() =>
      budgetMembersSnapshot({ ...value, actorId: id(99) }),
    ).toThrow();
  });
  it("does not recreate a commercial member cap", () => {
    const value = result();
    for (let index = 4; index <= 504; index++)
      value.members.push({ ...value.members[1]!, userId: id(index) });
    expect(budgetMembersSnapshot(value).members).toHaveLength(504);
  });
});

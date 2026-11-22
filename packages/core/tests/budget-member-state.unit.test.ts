import { describe, expect, it } from "vitest";
import {
  budgetMemberSubject,
  budgetMemberActions,
  optimisticBudgetMembers,
} from "../src/budget-member-state.js";
import {
  budgetMemberCommandSchema,
  type BudgetMemberCommand,
} from "../src/budget-member-mutations.js";
import { budgetMembersResultSchema } from "../src/budget-members.js";
import { id } from "./fixtures.js";

const role = budgetMemberCommandSchema.parse({
  command: "budget-member.role.set",
  requestId: id(10),
  budgetId: id(20),
  userId: id(2),
  expectedVersion: 1,
  role: "edit",
});
const remove: BudgetMemberCommand = {
  command: "budget-member.remove",
  requestId: id(11),
  budgetId: id(20),
  userId: id(2),
  expectedVersion: 1,
};
const leave: BudgetMemberCommand = {
  command: "budget-member.leave",
  requestId: id(12),
  budgetId: id(20),
};
function roster() {
  return budgetMembersResultSchema.parse({
    budgetId: id(20),
    actorId: id(1),
    budgetVersion: 1,
    scopeRevision: 2,
    shareDetailsVisibleToAll: true,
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
        email: null,
        role: "view",
        version: 1,
        createdAt: "2026-01-02T03:04:05.678Z",
        active: true,
      },
      {
        userId: id(3),
        email: "coowner@example.invalid",
        role: "owner",
        version: 1,
        createdAt: "2026-01-02T03:04:05.678Z",
        active: true,
      },
    ],
  });
}
describe("member presentation and request resource policy", () => {
  it("keys versioned targets separately from identity-derived leave", () => {
    expect(budgetMemberSubject(role, id(1))).toBe(id(2));
    expect(budgetMemberSubject(remove, id(1))).toBe(id(2));
    expect(budgetMemberSubject(leave, id(1))).toBe(id(1));
    expect(() => budgetMemberSubject({}, id(1))).toThrow();
    expect(() => budgetMemberSubject(leave, "invalid")).toThrow();
  });
  it("projects exact role and removal intent without changing confirmed rows or versions", () => {
    const input = roster();
    const edited = optimisticBudgetMembers(input, [role]);
    expect(edited[1]).toMatchObject({
      userId: id(2),
      role: "edit",
      version: 1,
    });
    expect(input.members[1]!.role).toBe("view");
    expect(
      optimisticBudgetMembers(input, [remove]).map((member) => member.userId),
    ).toEqual([id(1), id(3)]);
    expect(Object.isFrozen(edited)).toBe(true);
    for (const member of edited) expect(Object.isFrozen(member)).toBe(true);
    expect(edited).not.toBe(input.members);
    expect(Object.isFrozen(input.members[0])).toBe(false);
  });
  it("never overlays another budget, a stale membership, a co-owner or self-loss", () => {
    const input = roster();
    for (const command of [
      leave,
      { ...remove, budgetId: id(21) },
      { ...remove, expectedVersion: 2 },
      { ...remove, userId: id(3) },
      { ...remove, userId: id(1) },
      { ...role, userId: id(1) },
    ])
      expect(optimisticBudgetMembers(input, [command])).toEqual(input.members);
  });
  it("does not project owner-only changes for a visible non-owner roster", () => {
    const input = roster();
    input.actorId = id(2);
    expect(optimisticBudgetMembers(input, [remove])).toEqual(input.members);
  });
  it("returns immutable current rows with no pending changes and rejects malformed state", () => {
    const input = roster();
    expect(optimisticBudgetMembers(input, [])).toEqual(input.members);
    expect(() => optimisticBudgetMembers({}, [])).toThrow();
    expect(() =>
      optimisticBudgetMembers(input, [{ ...remove, requestId: "invalid" }]),
    ).toThrow();
  });
});

describe("current member controls", () => {
  it("allows an active ordinary member's roles and removal without modifying the input", () => {
    const input = roster(),
      before = structuredClone(input);
    const result = budgetMemberActions(input, id(2));
    expect(result).toEqual({
      roleOptions: ["view", "edit", "owner"],
      canRemove: true,
      reason: null,
    });
    expect(input).toEqual(before);
    expect(Object.isFrozen(input.members[0])).toBe(false);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.roleOptions)).toBe(true);
  });
  it("protects another owner even when that account is inactive", () => {
    const input = roster();
    expect(budgetMemberActions(input, id(3))).toEqual({
      roleOptions: [],
      canRemove: false,
      reason: "co-owner",
    });
    input.members[2]!.active = false;
    expect(budgetMemberActions(input, id(3))).toEqual({
      roleOptions: [],
      canRemove: false,
      reason: "co-owner",
    });
  });
  it("allows self-demotion or self-removal while another active owner remains", () => {
    expect(budgetMemberActions(roster(), id(1))).toEqual({
      roleOptions: ["view", "edit", "owner"],
      canRemove: true,
      reason: null,
    });
  });
  it("protects the last active owner without counting inactive owners or ordinary members", () => {
    const input = roster();
    input.members[2]!.active = false;
    expect(budgetMemberActions(input, id(1))).toEqual({
      roleOptions: ["owner"],
      canRemove: false,
      reason: "last-owner",
    });
    input.members = input.members.filter((member) => member.userId !== id(3));
    expect(budgetMemberActions(input, id(1)).reason).toBe("last-owner");
  });
  it("permits removal but not role changes for an inactive ordinary member", () => {
    const input = roster();
    input.members[1]!.active = false;
    expect(budgetMemberActions(input, id(2))).toEqual({
      roleOptions: [],
      canRemove: true,
      reason: "inactive",
    });
  });
  it("keeps a visible nonowner roster read-only", () => {
    const input = roster();
    input.actorId = id(2);
    expect(budgetMemberActions(input, id(2))).toEqual({
      roleOptions: [],
      canRemove: false,
      reason: "not-owner",
    });
    expect(budgetMemberActions(input, id(1)).reason).toBe("not-owner");
  });
  it("refuses missing targets and malformed snapshots or identities", () => {
    expect(budgetMemberActions(roster(), id(9))).toEqual({
      roleOptions: [],
      canRemove: false,
      reason: "unavailable",
    });
    expect(() => budgetMemberActions({}, id(1))).toThrow();
    expect(() => budgetMemberActions(roster(), "invalid")).toThrow();
  });
});

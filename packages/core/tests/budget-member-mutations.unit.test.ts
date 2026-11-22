import { expect, it } from "vitest";
import {
  budgetMemberCommandSchema,
  budgetMemberReceiptSchema,
  matchesBudgetMemberReceipt,
} from "../src/budget-member-mutations.js";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const command = {
  command: "budget-member.role.set",
  requestId: id(100),
  budgetId: id(20),
  userId: id(2),
  expectedVersion: 2,
  role: "view",
};
const receipt = {
  command: command.command,
  requestId: command.requestId,
  budgetId: command.budgetId,
  actorId: id(1),
  userId: id(2),
  previousRole: "edit",
  role: "view",
  memberVersion: 3,
  scopeRevision: 10,
};
const removal = { ...command, command: "budget-member.remove" };
const remove = {
  command: removal.command,
  requestId: removal.requestId,
  budgetId: removal.budgetId,
  userId: removal.userId,
  expectedVersion: removal.expectedVersion,
};
const removed = { ...receipt, command: remove.command, role: null };
const leave = {
  command: "budget-member.leave",
  requestId: id(100),
  budgetId: id(20),
};
const left = { ...removed, command: leave.command, userId: id(1) };

it("accepts strict role changes, owner-managed removals and identity-derived leave", () => {
  for (const [input, output] of [
    [command, receipt],
    [remove, removed],
    [leave, left],
  ]) {
    expect(budgetMemberCommandSchema.parse(input)).toEqual(input);
    expect(budgetMemberReceiptSchema.parse(output)).toEqual(output);
    expect(matchesBudgetMemberReceipt(input, output, id(1))).toBe(true);
  }
});
it.each(["view", "edit", "owner"])(
  "binds exact %s results and no-op versus changed versions",
  (role) => {
    for (const previousRole of ["view", "edit", "owner"]) {
      const userId = previousRole === "owner" ? id(1) : id(2);
      const input = { ...command, role, userId },
        output = {
          ...receipt,
          role,
          userId,
          previousRole,
          memberVersion: previousRole === role ? 2 : 3,
        };
      expect(matchesBudgetMemberReceipt(input, output, id(1))).toBe(true);
      for (const memberVersion of [1, 2, 3, 4].filter(
        (value) => value !== output.memberVersion,
      ))
        expect(
          matchesBudgetMemberReceipt(
            input,
            { ...output, memberVersion },
            id(1),
          ),
        ).toBe(false);
    }
  },
);
it("rejects forged identities, payload expansion and invalid command variants", () => {
  for (const input of [
    null,
    {},
    { ...command, command: "budget-member.grant" },
    { ...command, role: "administrator" },
    { ...command, actorId: id(1) },
    { ...command, email: "extra@example.invalid" },
    { ...leave, userId: id(2) },
    { ...leave, expectedVersion: 1 },
    { ...remove, role: "view" },
  ]) {
    expect(budgetMemberCommandSchema.safeParse(input).success).toBe(false);
    expect(matchesBudgetMemberReceipt(input, receipt, id(1))).toBe(false);
  }
});
it("rejects private or malformed receipts, foreign self-leave and owner leave", () => {
  for (const output of [
    null,
    {},
    { ...receipt, email: "private@example.invalid" },
    { ...receipt, role: null },
    { ...removed, role: "view" },
    { ...left, previousRole: "owner" },
    { ...left, userId: id(2) },
    { ...left, memberVersion: 1 },
    { ...removed, memberVersion: 1 },
  ]) {
    expect(budgetMemberReceiptSchema.safeParse(output).success).toBe(false);
    expect(matchesBudgetMemberReceipt(command, output, id(1))).toBe(false);
  }
});
it("binds request, budget, actor, target and command independently", () => {
  for (const output of [
    removed,
    { ...receipt, requestId: id(101) },
    { ...receipt, budgetId: id(21) },
    { ...receipt, actorId: id(3) },
    { ...receipt, userId: id(3) },
    { ...receipt, role: "owner" },
  ])
    expect(matchesBudgetMemberReceipt(command, output, id(1))).toBe(false);
  expect(matchesBudgetMemberReceipt(command, receipt, "invalid")).toBe(false);
  expect(
    matchesBudgetMemberReceipt(
      leave,
      { ...left, actorId: id(2), userId: id(2) },
      id(1),
    ),
  ).toBe(false);
});
it("requires adjacent removal versions while leave has no hidden-roster version prerequisite", () => {
  for (const memberVersion of [2, 4, Number.MAX_SAFE_INTEGER])
    expect(
      matchesBudgetMemberReceipt(remove, { ...removed, memberVersion }, id(1)),
    ).toBe(false);
  for (const memberVersion of [2, 3, Number.MAX_SAFE_INTEGER])
    expect(
      matchesBudgetMemberReceipt(leave, { ...left, memberVersion }, id(1)),
    ).toBe(true);
});
it("validates integer bounds without rounding or wrapping", () => {
  for (const value of [
    0,
    -1,
    0.5,
    NaN,
    Infinity,
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    expect(
      budgetMemberCommandSchema.safeParse({
        ...command,
        expectedVersion: value,
      }).success,
    ).toBe(false);
    for (const key of ["memberVersion", "scopeRevision"])
      expect(
        budgetMemberReceiptSchema.safeParse({ ...receipt, [key]: value })
          .success,
      ).toBe(false);
  }
  const max = { ...command, expectedVersion: Number.MAX_SAFE_INTEGER };
  expect(
    matchesBudgetMemberReceipt(
      max,
      {
        ...receipt,
        previousRole: "view",
        memberVersion: Number.MAX_SAFE_INTEGER,
      },
      id(1),
    ),
  ).toBe(true);
  expect(
    matchesBudgetMemberReceipt(
      max,
      { ...receipt, memberVersion: Number.MAX_SAFE_INTEGER },
      id(1),
    ),
  ).toBe(false);
});
it("does not mutate caller-owned command or receipt data", () => {
  const input = structuredClone(command),
    output = structuredClone(receipt);
  matchesBudgetMemberReceipt(input, output, id(1));
  const parsed = budgetMemberReceiptSchema.parse(output);
  parsed.scopeRevision = 99;
  expect(input).toEqual(command);
  expect(output).toEqual(receipt);
});
it.each([
  ["budget-member.role.set", id(2), "owner"],
  ["budget-member.role.set", id(1), "edit"],
  ["budget-member.remove", id(2), "owner"],
  ["budget-member.remove", id(1), "view"],
] as const)(
  "rejects impossible co-owner action history %s / %s / %s",
  (name, userId, previousRole) => {
    const input = {
      ...(name === "budget-member.role.set" ? command : remove),
      userId,
    };
    const output = {
      ...receipt,
      command: name,
      userId,
      previousRole,
      role: name === "budget-member.role.set" ? "view" : null,
    };
    expect([
      budgetMemberReceiptSchema.safeParse(output).success,
      matchesBudgetMemberReceipt(input, output, id(1)),
    ]).toEqual([false, false]);
  },
);

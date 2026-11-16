import { expect, it } from "vitest";
import {
  budgetSharingModeCommandSchema,
  budgetSharingModeReceiptSchema,
  matchesBudgetSharingModeReceipt,
} from "../src/budget-sharing-mode.js";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const command = {
  command: "budget-sharing-mode.set",
  requestId: id(100),
  budgetId: id(20),
  expectedVersion: 2,
  expectedScopeRevision: 9,
  mode: "personal",
};
const receipt = {
  command: command.command,
  requestId: command.requestId,
  budgetId: command.budgetId,
  actorId: id(1),
  previousMode: "shared",
  mode: "personal",
  budgetVersion: 3,
  removedMembers: 2,
  cancelledInvitations: 3,
  committedAt: "2026-11-16T12:00:00.000Z",
  scopeRevision: 10,
};

it("accepts only explicit strict Personal/Shared commands without client authority", () => {
  for (const mode of ["personal", "shared"])
    expect(budgetSharingModeCommandSchema.parse({ ...command, mode })).toEqual({
      ...command,
      mode,
    });
  for (const input of [
    null,
    {},
    { ...command, mode: "public" },
    { ...command, mode: "owner" },
    { ...command, actorId: id(1) },
    { ...command, removedMembers: 2 },
    { ...command, expectedVersion: 0 },
    { ...command, expectedScopeRevision: -1 },
    { ...command, requestId: "invalid" },
    { ...command, budgetId: "invalid" },
    { ...command, command: "budget.update" },
  ]) {
    expect(budgetSharingModeCommandSchema.safeParse(input).success).toBe(false);
    expect(matchesBudgetSharingModeReceipt(input, receipt, id(1))).toBe(false);
  }
});

it("requires a result bound to the actor, request, budget, mode and reviewed revision", () => {
  expect(budgetSharingModeReceiptSchema.parse(receipt)).toEqual(receipt);
  expect(matchesBudgetSharingModeReceipt(command, receipt, id(1))).toBe(true);
  for (const patch of [
    { actorId: id(2) },
    { requestId: id(101) },
    { budgetId: id(21) },
    { mode: "shared", removedMembers: 0, cancelledInvitations: 0 },
    { scopeRevision: 9 },
    { scopeRevision: 11 },
    { budgetVersion: 2 },
    { budgetVersion: 4 },
  ])
    expect(
      matchesBudgetSharingModeReceipt(command, { ...receipt, ...patch }, id(1)),
    ).toBe(false);
  expect(matchesBudgetSharingModeReceipt(command, receipt, "invalid")).toBe(
    false,
  );
  for (const output of [
    null,
    {},
    { ...receipt, email: "private@example.test" },
  ])
    expect(matchesBudgetSharingModeReceipt(command, output, id(1))).toBe(false);
});

it("distinguishes a mode change, grant cleanup and a true unchanged result", () => {
  for (const [
    mode,
    previousMode,
    removedMembers,
    cancelledInvitations,
    budgetVersion,
  ] of [
    ["personal", "personal", 0, 0, 2],
    ["personal", "personal", 1, 0, 3],
    ["personal", "personal", 0, 1, 3],
    ["personal", "personal", 1, 1, 3],
    ["personal", "shared", 0, 0, 3],
    ["personal", "shared", 1, 0, 3],
    ["personal", "shared", 0, 1, 3],
    ["personal", "shared", 1, 1, 3],
    ["shared", "personal", 0, 0, 3],
    ["shared", "personal", 1, 0, null],
    ["shared", "personal", 0, 1, null],
    ["shared", "personal", 1, 1, null],
    ["shared", "shared", 0, 0, 2],
    ["shared", "shared", 1, 0, null],
    ["shared", "shared", 0, 1, null],
    ["shared", "shared", 1, 1, null],
  ] as const) {
    const input = { ...command, mode },
      output = {
        ...receipt,
        mode,
        previousMode,
        removedMembers,
        cancelledInvitations,
        budgetVersion: budgetVersion ?? 3,
      };
    expect(matchesBudgetSharingModeReceipt(input, output, id(1))).toBe(
      budgetVersion !== null,
    );
    for (const wrongVersion of [1, 2, 3, 4].filter(
      (value) => value !== budgetVersion,
    ))
      expect(
        matchesBudgetSharingModeReceipt(
          input,
          { ...output, budgetVersion: wrongVersion },
          id(1),
        ),
      ).toBe(false);
  }
});

it("refuses malformed or unsafe counts, versions, instants and revisions", () => {
  for (const field of ["removedMembers", "cancelledInvitations"])
    for (const value of [-1, 0.5, "1", null, Number.MAX_SAFE_INTEGER + 1])
      expect(
        budgetSharingModeReceiptSchema.safeParse({ ...receipt, [field]: value })
          .success,
      ).toBe(false);
  for (const field of ["budgetVersion", "scopeRevision"])
    for (const value of [0, -1, 0.5, "1", null, Number.MAX_SAFE_INTEGER + 1])
      expect(
        budgetSharingModeReceiptSchema.safeParse({ ...receipt, [field]: value })
          .success,
      ).toBe(false);
  for (const field of ["expectedVersion", "expectedScopeRevision"])
    for (const value of [-1, 0.5, "1", null, Number.MAX_SAFE_INTEGER + 1])
      expect(
        budgetSharingModeCommandSchema.safeParse({ ...command, [field]: value })
          .success,
      ).toBe(false);
  for (const committedAt of ["invalid", "2026-11-16", null])
    expect(
      budgetSharingModeReceiptSchema.safeParse({ ...receipt, committedAt })
        .success,
    ).toBe(false);
});

it("binds the first scope cursor and the safe upper boundary without arithmetic overflow", () => {
  const first = { ...command, expectedScopeRevision: 0 };
  expect(
    matchesBudgetSharingModeReceipt(
      first,
      { ...receipt, scopeRevision: 1 },
      id(1),
    ),
  ).toBe(true);
  const upper = Number.MAX_SAFE_INTEGER;
  expect(
    matchesBudgetSharingModeReceipt(
      {
        ...command,
        expectedVersion: upper - 1,
        expectedScopeRevision: upper - 1,
      },
      { ...receipt, budgetVersion: upper, scopeRevision: upper },
      id(1),
    ),
  ).toBe(true);
  expect(
    matchesBudgetSharingModeReceipt(
      { ...command, expectedVersion: upper, expectedScopeRevision: upper },
      { ...receipt, budgetVersion: upper, scopeRevision: upper },
      id(1),
    ),
  ).toBe(false);
});

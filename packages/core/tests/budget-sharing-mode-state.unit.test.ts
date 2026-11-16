import { expect, it } from "vitest";
import { budgetSharingModeCommandSchema } from "../src/budget-sharing-mode.js";
import {
  matchesBudgetSharingModeReview,
  optimisticBudgetSharingMode,
} from "../src/budget-sharing-mode-state.js";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const command = budgetSharingModeCommandSchema.parse({
  command: "budget-sharing-mode.set",
  requestId: id(100),
  budgetId: id(20),
  mode: "personal",
  expectedVersion: 2,
  expectedScopeRevision: 7,
});
const review = {
  budgetId: id(20),
  actorId: id(1),
  currentMode: "shared",
  expectedVersion: 2,
  expectedScopeRevision: 7,
  removedMembers: 2,
  cancelledInvitations: 3,
  retainedOwners: 2,
  retainedOwnerInvitations: 1,
};
it("matches only strict intent for the exact reviewed budget and clocks", () => {
  expect(matchesBudgetSharingModeReview(command, review)).toBe(true);
  for (const input of [
    null,
    { ...command, mode: "public" },
    { ...command, budgetId: id(21) },
    { ...command, expectedVersion: 3 },
    { ...command, expectedScopeRevision: 8 },
  ])
    expect(matchesBudgetSharingModeReview(input, review)).toBe(false);
  for (const current of [null, { ...review, extra: true }])
    expect(matchesBudgetSharingModeReview(command, current)).toBe(false);
  expect(
    matchesBudgetSharingModeReview({ ...command, mode: "shared" }, review),
  ).toBe(true);
});
it("shows only a current provisional mode without mutating review or commands", () => {
  const before = structuredClone({ command, review });
  expect(optimisticBudgetSharingMode(null, command)).toBeNull();
  expect(optimisticBudgetSharingMode(review, null)).toBe("shared");
  expect(optimisticBudgetSharingMode(review, command)).toBe("personal");
  expect(
    optimisticBudgetSharingMode(review, {
      ...command,
      expectedScopeRevision: 6,
    }),
  ).toBe("shared");
  expect({ command, review }).toEqual(before);
  expect(() => optimisticBudgetSharingMode({}, command)).toThrow();
  expect(() =>
    optimisticBudgetSharingMode(review, { ...command, expectedVersion: 0 }),
  ).toThrow();
});

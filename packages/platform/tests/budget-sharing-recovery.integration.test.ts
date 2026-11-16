import { expect, it, vi } from "vitest";
import { createBrowserBudgetSharingRecovery } from "../src/budget-sharing-recovery.js";
import { createBrowserBudgetSharingModeJournal } from "../src/budget-sharing-mode-journal.js";
import { modeCommand } from "./budget-sharing-mode-session-fixture.js";
import { createBrowserBudgetMemberJournal } from "../src/budget-member-journal.js";
import { createBrowserBudgetInvitationCancelJournal } from "../src/budget-invitation-cancel-journal.js";
import {
  createBrowserBudgetInvitationIssueJournal,
  createBrowserBudgetInvitationRoleJournal,
  createBrowserBudgetInvitationBindJournal,
} from "../src/budget-invitation-write-journals.js";
import { memoryStorage } from "./restore-setup-fixture.js";
import {
  memberContext,
  memberLeave,
} from "./budget-member-mutation-fixture.js";
import { memberId as id } from "./budget-members-fixture.js";
import {
  invitationIssueCommand,
  invitationRoleCommand,
  invitationBindCommand,
} from "./budget-invitation-writes-fixture.js";
import { invitationCancelCommand } from "./budget-sharing-invitations-fixture.js";

const reference = "a".repeat(20);
it("discovers exact member, issue, role, bind, cancellation and mode recovery without exposing command details", () => {
  const storage = memoryStorage(),
    budgetId = memberLeave.budgetId;
  createBrowserBudgetMemberJournal(
    storage,
    reference,
    memberContext,
    budgetId,
  ).put(memberLeave);
  createBrowserBudgetInvitationIssueJournal(
    storage,
    reference,
    memberContext,
    budgetId,
  ).put(invitationIssueCommand);
  createBrowserBudgetInvitationRoleJournal(
    storage,
    reference,
    memberContext,
    budgetId,
  ).put(invitationRoleCommand);
  createBrowserBudgetInvitationBindJournal(
    storage,
    reference,
    memberContext,
    budgetId,
  ).put(invitationBindCommand);
  createBrowserBudgetInvitationCancelJournal(
    storage,
    reference,
    memberContext,
    budgetId,
  ).put(invitationCancelCommand);
  createBrowserBudgetSharingModeJournal(
    storage,
    reference,
    memberContext,
    budgetId,
  ).put(modeCommand);
  expect(
    createBrowserBudgetSharingRecovery(
      storage,
      reference,
      memberContext,
    ).read(),
  ).toEqual({
    budgets: [{ budgetId, requests: 6, recoveryError: false }],
    recoveryError: false,
  });
  expect(storage.length).toBe(6);
});
it("ignores another project, instance or person and unrelated storage", () => {
  const storage = memoryStorage();
  for (const [project, context] of [
    ["b".repeat(20), memberContext],
    [reference, { ...memberContext, instanceId: id(991) }],
    [reference, { ...memberContext, userId: id(992) }],
  ] as const)
    createBrowserBudgetMemberJournal(
      storage,
      project,
      context,
      memberLeave.budgetId,
    ).put(memberLeave);
  storage.setItem("unrelated", "not JSON");
  expect(
    createBrowserBudgetSharingRecovery(
      storage,
      reference,
      memberContext,
    ).read(),
  ).toEqual({ budgets: [], recoveryError: false });
});
it("uses existing durable scope across generations and does not require current budget access", () => {
  const storage = memoryStorage(),
    journal = createBrowserBudgetMemberJournal(
      storage,
      reference,
      memberContext,
      memberLeave.budgetId,
    );
  journal.put(memberLeave);
  const discovery = createBrowserBudgetSharingRecovery(storage, reference, {
    ...memberContext,
    generation: 9,
  });
  expect(discovery.read().budgets).toEqual([
    { budgetId: memberLeave.budgetId, requests: 1, recoveryError: false },
  ]);
  journal.remove(memberLeave.requestId);
  expect(discovery.read().budgets).toEqual([]);
});
it("reports corrupt commands without deleting them or hiding other budgets", () => {
  const storage = memoryStorage(),
    second = { ...memberLeave, budgetId: id(21), requestId: id(1101) };
  createBrowserBudgetMemberJournal(
    storage,
    reference,
    memberContext,
    memberLeave.budgetId,
  ).put(memberLeave);
  const corrupt = storage.key(0)!;
  storage.setItem(corrupt, "not JSON");
  createBrowserBudgetMemberJournal(
    storage,
    reference,
    memberContext,
    second.budgetId,
  ).put(second);
  const result = createBrowserBudgetSharingRecovery(
    storage,
    reference,
    memberContext,
  ).read();
  expect(result).toEqual({
    budgets: [
      { budgetId: memberLeave.budgetId, requests: 0, recoveryError: true },
      { budgetId: second.budgetId, requests: 1, recoveryError: false },
    ],
    recoveryError: true,
  });
  expect(storage.getItem(corrupt)).toBe("not JSON");
});
it.each(["extra:tail", "invalid-request", "invalid-budget"])(
  "reports a malformed current namespace key: %s",
  (invalid) => {
    const storage = memoryStorage();
    createBrowserBudgetMemberJournal(
      storage,
      reference,
      memberContext,
      memberLeave.budgetId,
    ).put(memberLeave);
    const valid = storage.key(0)!;
    const key =
      invalid === "extra:tail"
        ? valid + ":tail"
        : invalid === "invalid-request"
          ? valid.replace(memberLeave.requestId, "bad")
          : valid.replace(memberLeave.budgetId, "bad");
    storage.setItem(key, JSON.stringify(memberLeave));
    const result = createBrowserBudgetSharingRecovery(
      storage,
      reference,
      memberContext,
    ).read();
    expect(result.recoveryError).toBe(true);
    expect(result.budgets).toEqual([
      {
        budgetId: memberLeave.budgetId,
        requests: invalid === "invalid-budget" ? 1 : 0,
        recoveryError: invalid !== "invalid-budget",
      },
    ]);
    expect(storage.getItem(valid)).toBe(JSON.stringify(memberLeave));
    expect(storage.getItem(key)).toBe(JSON.stringify(memberLeave));
    expect(storage.length).toBe(2);
  },
);
it("refuses a command stored under a different budget identity", () => {
  const storage = memoryStorage();
  createBrowserBudgetMemberJournal(
    storage,
    reference,
    memberContext,
    memberLeave.budgetId,
  ).put(memberLeave);
  const key = storage.key(0)!;
  storage.setItem(key, JSON.stringify({ ...memberLeave, budgetId: id(21) }));
  expect(
    createBrowserBudgetSharingRecovery(
      storage,
      reference,
      memberContext,
    ).read(),
  ).toEqual({
    budgets: [
      { budgetId: memberLeave.budgetId, requests: 0, recoveryError: true },
    ],
    recoveryError: true,
  });
});
it("captures storage methods and detached context before callers replace them", () => {
  const storage = memoryStorage(),
    context = { ...memberContext };
  createBrowserBudgetMemberJournal(
    storage,
    reference,
    context,
    memberLeave.budgetId,
  ).put(memberLeave);
  const discovery = createBrowserBudgetSharingRecovery(
    storage,
    reference,
    context,
  );
  storage.getItem = vi.fn(() => {
    throw new Error("Unexpected replacement read");
  });
  context.userId = id(555);
  expect(discovery.read().budgets).toEqual([
    { budgetId: memberLeave.budgetId, requests: 1, recoveryError: false },
  ]);
  expect(storage.getItem).not.toHaveBeenCalled();
});
it("distinguishes inaccessible storage from an empty recovery list", () => {
  const storage = memoryStorage();
  Object.defineProperty(storage, "length", {
    get() {
      throw new Error("Synthetic storage unavailable");
    },
  });
  expect(
    createBrowserBudgetSharingRecovery(
      storage,
      reference,
      memberContext,
    ).read(),
  ).toEqual({ budgets: [], recoveryError: true });
});
it("returns detached immutable discovery results and stable budget ordering", () => {
  const storage = memoryStorage();
  for (const budgetId of [id(22), id(20)])
    createBrowserBudgetMemberJournal(
      storage,
      reference,
      memberContext,
      budgetId,
    ).put({ ...memberLeave, budgetId });
  const result = createBrowserBudgetSharingRecovery(
    storage,
    reference,
    memberContext,
  ).read();
  expect(result.budgets.map((row) => row.budgetId)).toEqual([id(20), id(22)]);
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result.budgets)).toBe(true);
  expect(Object.isFrozen(result.budgets[0])).toBe(true);
});

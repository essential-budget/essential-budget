import { budgetMembersSnapshot, type BudgetMember } from "./budget-members.js";
import {
  budgetMemberCommandSchema,
  type BudgetMemberCommand,
} from "./budget-member-mutations.js";
import { uuidSchema } from "./primitives.js";

/** A hidden roster does not change the identity-derived subject of leave. */
export function budgetMemberSubject(input: unknown, actorId: unknown): string {
  const command = budgetMemberCommandSchema.parse(input);
  const actor = uuidSchema.parse(actorId);
  return command.command === "budget-member.leave" ? actor : command.userId;
}

/** Presentation only: pending changes never grant authority or replace current receipts. */
export function optimisticBudgetMembers(
  input: unknown,
  pending: readonly BudgetMemberCommand[],
): ReadonlyArray<Readonly<BudgetMember>> {
  const roster = budgetMembersSnapshot(input);
  let rows = roster.members;
  if (rows.find((member) => member.userId === roster.actorId)!.role !== "owner")
    return rows;
  for (const raw of pending) {
    const command = budgetMemberCommandSchema.parse(raw);
    if (
      command.command === "budget-member.leave" ||
      command.budgetId !== roster.budgetId ||
      command.userId === roster.actorId
    )
      continue;
    rows = rows.flatMap((member) => {
      if (
        member.userId !== command.userId ||
        member.version !== command.expectedVersion ||
        member.role === "owner"
      )
        return [member];
      return command.command === "budget-member.remove"
        ? []
        : [Object.freeze({ ...member, role: command.role })];
    });
  }
  return Object.freeze(rows);
}

/** Explain current member controls; the database independently authorizes every write. */
export function budgetMemberActions(input: unknown, targetId: unknown) {
  const roster = budgetMembersSnapshot(input),
    id = uuidSchema.parse(targetId);
  const actor = roster.members.find(
      (member) => member.userId === roster.actorId,
    )!,
    target = roster.members.find((member) => member.userId === id);
  const roleOptions: BudgetMember["role"][] = [];
  let canRemove = false;
  let reason:
    | "unavailable"
    | "not-owner"
    | "co-owner"
    | "last-owner"
    | "inactive"
    | null = null;
  if (!target) reason = "unavailable";
  else if (actor.role !== "owner") reason = "not-owner";
  else if (target.role === "owner" && target.userId !== actor.userId)
    reason = "co-owner";
  else if (
    target.role === "owner" &&
    !roster.members.some(
      (member) =>
        member.userId !== target.userId &&
        member.role === "owner" &&
        member.active,
    )
  ) {
    roleOptions.push("owner");
    reason = "last-owner";
  } else {
    canRemove = true;
    if (target.active) roleOptions.push("view", "edit", "owner");
    else reason = "inactive";
  }
  return Object.freeze({
    roleOptions: Object.freeze(roleOptions),
    canRemove,
    reason,
  });
}

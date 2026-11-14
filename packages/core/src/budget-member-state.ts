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

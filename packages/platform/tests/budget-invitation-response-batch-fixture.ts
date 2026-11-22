import {
  budgetInvitationResponseCommandSchema,
  budgetInvitationResponseReceiptSchema,
  type BudgetInvitationResponseCommand,
} from "@essential-budget/core";
import {
  responseSessionFixture,
  responseInboxFixture,
} from "./budget-invitation-response-session-fixture.js";
import {
  responseCommand,
  responseReceipt,
} from "./budget-invitation-response-fixture.js";
import { memberId as id } from "./budget-members-fixture.js";

export function responseBatchFixture(
  action: "accept" | "decline" = "accept",
  count = 5,
) {
  const f = responseSessionFixture();
  const commands = Array.from({ length: count }, (_, index) =>
    budgetInvitationResponseCommandSchema.parse({
      ...responseCommand,
      requestId: id(1100 + index),
      invitationId: id(1300 + index),
      budgetId: id(1200 + index),
      action,
      blockInviter: false,
    }),
  );
  const initial = responseInboxFixture();
  initial.invitations = commands.map((command) => ({
    ...initial.invitations[0]!,
    id: command.invitationId,
    budgetId: command.budgetId,
  }));
  f.setCurrent(initial);
  function commit(command: BudgetInvitationResponseCommand) {
    const current = f.getCurrent(),
      scopeRevision = current.scopeRevision + 1;
    f.setCurrent({
      ...current,
      scopeRevision,
      invitations: current.invitations.filter(
        (row) => row.id !== command.invitationId,
      ),
    });
    return budgetInvitationResponseReceiptSchema.parse({
      ...responseReceipt,
      requestId: command.requestId,
      invitationId: command.invitationId,
      budgetId: command.budgetId,
      action: command.action,
      blockInviter: command.blockInviter,
      role: command.expectedRole,
      invitationVersion: command.expectedVersion + 1,
      memberVersion: command.action === "accept" ? 1 : null,
      scopeRevision,
    });
  }
  f.respond(async (call) =>
    call.operation === "pending-budget-invitations.read"
      ? f.getCurrent()
      : commit(budgetInvitationResponseCommandSchema.parse(call.request)),
  );
  return { ...f, commands, commit };
}

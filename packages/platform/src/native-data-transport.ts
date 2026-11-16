import { platformError } from "@essential-budget/core/errors";
import type { DataTransport } from "./data-adapter.js";
import {
  encodeNativeDataRequest,
  decodeNativeDataReply,
} from "./native-data-policy.js";

/** Composition supplies the native invocation; features keep using DataAdapter. */
export function createNativeDataTransport(effects: {
  callId(): string;
  invoke(
    command: "data_execute",
    arguments_: { payload: string },
  ): Promise<unknown>;
}): DataTransport {
  return {
    async execute(call) {
      // Browser reads and job capabilities are outside the deferred native protocol.
      if (
        [
          "budget.list",
          "home-dashboard.read",
          "budget-members.read",
          "notifications.read",
          "notification-read.mutate",
          "instance-invitation.mutate",
          "instance-invitations.read",
          "instance-member.lookup",
          "instance-member-reset-issue.mutate",
          "instance-member-reset-issue.read",
          "pending-budget-invitations.read",
          "invitation-blocks.read",
          "invitation-block.mutate",
          "budget-sharing-invitations.read",
          "budget-invitation-cancel.mutate",
          "budget-invitation-issue.mutate",
          "budget-invitation-role.mutate",
          "budget-invitation-bind.mutate",
          "budget-invitation-response.mutate",
          "budget-member.mutate",
          "budget-sharing-mode.mutate",
          "account.list",
          "account-deletion.read",
          "budget-deletion.read",
          "category-deletion.read",
          "flow-deletion.read",
          "schedule-deletion.read",
          "schedule-timing.read",
          "flow-schedule-overview.read",
          "budget-occurrences.read",
          "history-transactions.read",
          "history-search.read",
          "occurrence-save.mutate",
          "occurrence-move.mutate",
          "occurrence-batch.mutate",
          "history-deletion.mutate",
          "flow-category-replacement.mutate",
          "flow-account-replacement.mutate",
          "category.list",
          "flow.list",
          "job.read",
          "job.mutate",
          "search.mutate",
          "backup.read",
          "backup.mutate",
          "backup.list",
          "backup.retained.list",
          "backup.jobs",
          "backup.download.mutate",
          "backup.export.read",
        ].includes(call.operation)
      )
        throw platformError("capability_unavailable");
      const callId = effects.callId();
      const payload = encodeNativeDataRequest({
        protocolVersion: 1,
        callId,
        operation: call.operation,
        context: call.context,
        request: call.operation === "bootstrap" ? null : call.request,
      });
      call.dispatched();
      const raw = await effects.invoke("data_execute", { payload });
      call.signal.throwIfAborted();
      const reply = decodeNativeDataReply(raw, callId);
      if (reply.status === "error") throw reply.error;
      return reply.value;
    },
  };
}

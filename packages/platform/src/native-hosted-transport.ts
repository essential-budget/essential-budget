import { platformError } from "@essential-budget/core/errors";
import type { DataTransport } from "./data-adapter.js";
import { createHostedDataTransport } from "./hosted-data-transport.js";
import { hostedDataConfiguration } from "./hosted-data-policy.js";
import {
  encodeNativeHostedRequest,
  decodeNativeHostedReply,
} from "./native-hosted-policy.js";

/** Desktop composition changes only HTTP IO; hosted financial orchestration is shared. */
export function createNativeHostedDataTransport(
  input: unknown,
  effects: {
    callId(): string;
    credentials(signal: AbortSignal): Promise<unknown>;
    invoke(
      command: "hosted_data_execute",
      arguments_: { payload: string },
    ): Promise<unknown>;
  },
): DataTransport {
  const configuration = hostedDataConfiguration(input);
  const transport = createHostedDataTransport(configuration, {
    credentials: effects.credentials,
    async fetch(url, init) {
      const callId = effects.callId();
      const authorization = new Headers(init.headers).get("Authorization");
      const payload = encodeNativeHostedRequest({
        callId,
        configuration,
        url,
        body: init.body,
        accessToken: authorization?.slice("Bearer ".length),
      });
      const raw = await effects.invoke("hosted_data_execute", { payload });
      init.signal?.throwIfAborted();
      const reply = decodeNativeHostedReply(raw, callId);
      const response = new Response(
        reply.body.byteLength === 0 ? null : reply.body,
        {
          status: reply.status,
          headers:
            reply.contentType === null
              ? {}
              : { "content-type": reply.contentType },
        },
      );
      Object.defineProperty(response, "url", { value: url });
      return response;
    },
  });
  return {
    async execute(call) {
      if (
        call.operation === "home-dashboard.read" ||
        call.operation === "budget-members.read" ||
        call.operation === "notifications.read" ||
        call.operation === "notification-read.mutate" ||
        call.operation === "instance-invitation.mutate" ||
        call.operation === "instance-invitations.read" ||
        call.operation === "instance-member.lookup" ||
        call.operation.startsWith("instance-member-reset-issue.") ||
        call.operation === "pending-budget-invitations.read" ||
        call.operation === "invitation-blocks.read" ||
        call.operation === "invitation-block.mutate" ||
        call.operation === "budget-sharing-invitations.read" ||
        call.operation === "budget-invitation-cancel.mutate" ||
        call.operation === "budget-invitation-issue.mutate" ||
        call.operation === "budget-invitation-role.mutate" ||
        call.operation === "budget-invitation-bind.mutate" ||
        call.operation === "budget-invitation-response.mutate" ||
        call.operation === "budget-member.mutate" ||
        call.operation === "budget-sharing-mode.mutate" ||
        call.operation === "occurrence-save.mutate" ||
        call.operation === "occurrence-move.mutate" ||
        call.operation === "occurrence-batch.mutate" ||
        call.operation === "history-deletion.mutate" ||
        call.operation === "flow-category-replacement.mutate" ||
        call.operation === "flow-account-replacement.mutate"
      )
        throw platformError("capability_unavailable");
      return transport.execute(call);
    },
  };
}

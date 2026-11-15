import { vi } from "vitest";
import {
  budgetInvitationResponseCommandSchema,
  budgetInvitationResponseReceiptSchema,
  invitationBlockCommandSchema,
} from "@essential-budget/core";
import type { DataTransport } from "../src/data-adapter.js";
import { createPersonalSharingSession } from "../src/personal-sharing-session.js";
import { createReadBatches } from "../src/read-batches.js";
import { memberAdapter } from "./budget-members-fixture.js";
import { responseInboxFixture } from "./budget-invitation-response-session-fixture.js";
import { responseReceipt } from "./budget-invitation-response-fixture.js";
import {
  blockFixture,
  blockAdded,
  blockRemoved,
} from "./invitation-blocks-fixture.js";
import { memoryStorage } from "./restore-setup-fixture.js";

export function personalSharingFixture(storage = memoryStorage()) {
  let revision = 0;
  let invitations = responseInboxFixture().invitations,
    blocks = blockFixture().blocks;
  const receipts = new Map<string, unknown>();
  const execute: DataTransport["execute"] = async (call) => {
    call.dispatched();
    if (call.operation === "pending-budget-invitations.read")
      return {
        ...responseInboxFixture(),
        scopeRevision: revision,
        invitations,
      };
    if (call.operation === "invitation-blocks.read")
      return { ...blockFixture(), scopeRevision: revision, blocks };
    if (call.operation === "budget-invitation-response.mutate") {
      const command = budgetInvitationResponseCommandSchema.parse(call.request);
      if (receipts.has(command.requestId))
        return receipts.get(command.requestId);
      revision += 1;
      invitations = invitations.filter(
        (row) => row.id !== command.invitationId,
      );
      const receipt = budgetInvitationResponseReceiptSchema.parse({
        ...responseReceipt,
        requestId: command.requestId,
        budgetId: command.budgetId,
        invitationId: command.invitationId,
        role: command.expectedRole,
        invitationVersion: command.expectedVersion + 1,
        action: command.action,
        blockInviter: command.blockInviter,
        memberVersion: command.action === "accept" ? 1 : null,
        scopeRevision: revision,
      });
      receipts.set(command.requestId, receipt);
      return receipt;
    }
    const command = invitationBlockCommandSchema.parse(call.request);
    if (receipts.has(command.requestId)) return receipts.get(command.requestId);
    revision += 1;
    if (command.command === "invitation-block.remove") blocks = [];
    const receipt =
      command.command === "invitation-block.remove"
        ? {
            ...blockRemoved,
            requestId: command.requestId,
            scopeRevision: revision,
          }
        : {
            ...blockAdded,
            requestId: command.requestId,
            created: false,
            scopeRevision: revision,
          };
    receipts.set(command.requestId, receipt);
    return receipt;
  };
  const f = memberAdapter(execute),
    lifetime = new AbortController(),
    scheduler = createReadBatches();
  const refreshAccess = vi.fn(async () => {}),
    invalidated = vi.fn();
  const options = {
    context: { ...f.context },
    lifetime: lifetime.signal,
    projectReference: "a".repeat(20),
    storage,
    data: {
      readPendingBudgetInvitations: f.data.readPendingBudgetInvitations,
      respondBudgetInvitation: f.data.respondBudgetInvitation,
      readInvitationBlocks: f.data.readInvitationBlocks,
      mutateInvitationBlock: f.data.mutateInvitationBlock,
    },
    readBatches: scheduler,
    refreshAccess,
    invalidated,
  };
  const owner = createPersonalSharingSession(options);
  return {
    ...f,
    owner,
    options,
    storage,
    lifetime,
    scheduler,
    refreshAccess,
    invalidated,
    execute,
    receipts,
    setRevision(value: number) {
      revision = value;
    },
    getRevision: () => revision,
    dispose() {
      owner.dispose();
      lifetime.abort();
      f.scope.clear();
    },
  };
}

import { vi } from "vitest";
import {
  instanceInvitationCommandSchema,
  instanceInvitationReceiptSchema,
  type InstanceInvitationCommand,
  type InstanceInvitationReceipt,
  type InstanceInvitationsPage,
} from "@essential-budget/core";
import { platformError } from "@essential-budget/core/errors";
import { createInstanceInvitationSession } from "../src/instance-invitation-session.js";
import { createBrowserInstanceInvitationJournal } from "../src/instance-invitation-journal.js";
import { instanceInvitationTokenDigest } from "../src/instance-invitation-digest.js";
import type { DataTransport } from "../src/data-adapter.js";
import {
  instanceInvitationsAdapter,
  instanceInvitationsFixture,
  instanceInvitationsId as id,
} from "./instance-invitations-fixture.js";
import {
  instanceIssueReceipt,
  instanceRevokeReceipt,
} from "./instance-invitation-fixture.js";
import { memoryStorage } from "./restore-setup-fixture.js";

export { instanceInvitationsId as invitationStateId } from "./instance-invitations-fixture.js";
export const invitationStateToken = "ef".repeat(32);
export const invitationStateMaterial = {
  token: invitationStateToken,
  tokenDigest: instanceInvitationTokenDigest(invitationStateToken),
};
export const invitationStateIssue = instanceInvitationCommandSchema.parse({
  command: "instance-invitation.issue",
  requestId: id(3100),
  tokenDigest: invitationStateMaterial.tokenDigest,
});
export const invitationStateRevoke = instanceInvitationCommandSchema.parse({
  command: "instance-invitation.revoke",
  requestId: id(3101),
  invitationId: id(501),
  expectedVersion: 1,
});

export function invitationSessionFixture(
  recovered: readonly InstanceInvitationCommand[] = [],
  retired = false,
) {
  let page: InstanceInvitationsPage = instanceInvitationsFixture();
  const receipts = new Map<
    string,
    { command: InstanceInvitationCommand; receipt: InstanceInvitationReceipt }
  >();
  let nextId = 900;
  function commit(raw: unknown) {
    const command = instanceInvitationCommandSchema.parse(raw);
    const prior = receipts.get(command.requestId);
    if (prior) {
      if (JSON.stringify(prior.command) !== JSON.stringify(command))
        throw platformError("duplicate_request_mismatch");
      return structuredClone(prior.receipt);
    }
    let receipt: InstanceInvitationReceipt;
    if (command.command === "instance-invitation.issue") {
      receipt = instanceInvitationReceiptSchema.parse({
        ...instanceIssueReceipt,
        requestId: command.requestId,
        invitationId: id(nextId++),
        scopeRevision: page.scopeRevision + 1,
      });
      if (receipt.command !== "instance-invitation.issue")
        throw new Error("Invalid synthetic issue receipt");
      page.items.push({
        id: receipt.invitationId,
        createdBy: receipt.actorId,
        createdAt: receipt.createdAt,
        expiresAt: receipt.expiresAt,
        acceptedAt: null,
        revokedAt: null,
        declinedAt: null,
        version: 1,
      });
    } else {
      const row = page.items.find((row) => row.id === command.invitationId);
      if (!row || row.revokedAt || row.acceptedAt || row.declinedAt)
        throw platformError("denied");
      if (row.version !== command.expectedVersion)
        throw platformError("version_conflict");
      receipt = instanceInvitationReceiptSchema.parse({
        ...instanceRevokeReceipt,
        requestId: command.requestId,
        invitationId: command.invitationId,
        invitationVersion: row.version + 1,
        scopeRevision: page.scopeRevision + 1,
      });
      row.revokedAt = instanceRevokeReceipt.revokedAt;
      row.version++;
    }
    page.scopeRevision = receipt.scopeRevision;
    page.totalCount = page.items.length;
    page.items.sort(
      (a, b) =>
        b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id),
    );
    receipts.set(command.requestId, { command, receipt });
    return structuredClone(receipt);
  }
  const original: DataTransport["execute"] = async (call) => {
    if (call.operation === "instance-invitations.read")
      return structuredClone(page);
    if (call.operation === "instance-invitation.mutate")
      return commit(call.request);
    throw new Error("Unexpected synthetic invitation operation");
  };
  let reply = original;
  const f = instanceInvitationsAdapter(async (call) => {
    call.dispatched();
    return reply(call);
  });
  const storage = memoryStorage();
  const journal = createBrowserInstanceInvitationJournal(
    storage,
    "a".repeat(20),
    f.context,
  );
  for (const command of recovered) journal.put(command);
  const originalJournal = {
    read: journal.read.bind(journal),
    put: journal.put.bind(journal),
    remove: journal.remove.bind(journal),
  };
  const read = vi.spyOn(journal, "read"),
    put = vi.spyOn(journal, "put"),
    remove = vi.spyOn(journal, "remove");
  const lifetime = new AbortController();
  if (retired) lifetime.abort();
  const generate = vi.fn((signal: AbortSignal): unknown => {
    signal.throwIfAborted();
    return { ...invitationStateMaterial };
  });
  const input: Parameters<typeof createInstanceInvitationSession>[0] = {
    context: { ...f.context },
    lifetime: lifetime.signal,
    data: {
      readInstanceInvitations: f.data.readInstanceInvitations,
      mutateInstanceInvitation: f.data.mutateInstanceInvitation,
    },
    journal,
    tokens: { generate },
  };
  const owner = createInstanceInvitationSession(input);
  return {
    ...f,
    input,
    owner,
    storage,
    journal,
    originalJournal,
    read,
    put,
    remove,
    generate,
    lifetime,
    commit,
    receipts,
    original,
    setReply(value: DataTransport["execute"]) {
      reply = value;
    },
    getPage: () => page,
    setPage(value: InstanceInvitationsPage) {
      page = value;
    },
    cleanup() {
      owner.dispose();
      lifetime.abort();
      f.scope.clear();
    },
  };
}

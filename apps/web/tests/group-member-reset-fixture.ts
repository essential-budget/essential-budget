import { vi } from "vitest";
import {
  createBrowserInstanceMemberReset,
  createReadBatches,
  instanceMemberLookupRequestSchema,
  instanceMemberResetIssueSchema,
  instanceMemberResetIssueReceiptSchema,
  instanceInvitationTokenDigest,
  platformError,
  type DataAdapter,
  type InstanceMemberLookupResult,
} from "@essential-budget/platform";
import { joinMemoryStorage, joinConnection } from "./group-join-fixture.js";
export { joinConnection as resetConnection } from "./group-join-fixture.js";
export const resetId = (n: number): ReturnType<Crypto["randomUUID"]> =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export function groupMemberResetFixture() {
  const memory = joinMemoryStorage(),
    lifetime = new AbortController();
  const context = {
    mode: "hosted" as const,
    connectionId: joinConnection.id,
    instanceId: resetId(3),
    userId: resetId(1),
    generation: 1,
  };
  const target = {
    userId: resetId(2),
    userVersion: 2,
    membershipVersion: 1,
    email: "member@example.test",
    active: true,
    role: "member" as const,
  };
  const server: { lost: boolean; result: InstanceMemberLookupResult | null } = {
    lost: false,
    result: null,
  };
  const receipts = new Map<
    string,
    ReturnType<typeof instanceMemberResetIssueReceiptSchema.parse>
  >();
  const lookup = vi.fn<DataAdapter["lookupInstanceMember"]>(
    async (_context, input) => {
      const request = instanceMemberLookupRequestSchema.parse(input);
      return (
        server.result ?? {
          actorId: context.userId,
          instanceId: context.instanceId,
          status: "found",
          email: request.email,
          target: { ...target, email: request.email },
        }
      );
    },
  );
  const issue = vi.fn<DataAdapter["issueInstanceMemberReset"]>(
    async (_context, input) => {
      const request = instanceMemberResetIssueSchema.parse(input),
        issuedAt = new Date().toISOString(),
        expiresAt = new Date(Date.parse(issuedAt) + 1800000).toISOString();
      const receipt = instanceMemberResetIssueReceiptSchema.parse({
        command: request.command,
        requestId: request.requestId,
        actorId: context.userId,
        instanceId: context.instanceId,
        resetId: resetId(50),
        target: request.target,
        issuedAt,
        expiresAt,
        scopeRevision: 1,
      });
      receipts.set(request.requestId, receipt);
      if (server.lost) {
        server.lost = false;
        throw platformError("transport_outcome_unknown");
      }
      return receipt;
    },
  );
  const read = vi.fn<DataAdapter["readInstanceMemberResetIssue"]>(
    async (_context, input) =>
      receipts.get(instanceMemberResetIssueSchema.parse(input).requestId) ??
      null,
  );
  const raw = "ab".repeat(32),
    generate = vi.fn(() => ({
      token: raw,
      tokenDigest: instanceInvitationTokenDigest(raw),
    }));
  const owner = createBrowserInstanceMemberReset({
    context,
    projectReference: joinConnection.projectReference,
    lifetime: lifetime.signal,
    storage: memory.storage,
    data: {
      lookupInstanceMember: lookup,
      issueInstanceMemberReset: issue,
      readInstanceMemberResetIssue: read,
    },
    readBatches: createReadBatches(),
    tokens: { generate },
    invalidated: vi.fn(),
  });
  return {
    ...memory,
    lifetime,
    context,
    target,
    server,
    owner,
    lookup,
    issue,
    read,
    generate,
    receipts,
    raw,
    dispose: owner.dispose,
  };
}

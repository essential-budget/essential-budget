import { vi } from "vitest";
import {
  bootstrapSchema,
  createAdapterScope,
  createDataAdapter,
  createBrowserInstanceInvitationSession,
  instanceInvitationCommandSchema,
  instanceInvitationReceiptSchema,
  instanceInvitationTokenDigest,
  platformError,
  type DataTransport,
  type InstanceInvitationItem,
} from "@essential-budget/platform";
import {
  joinId as id,
  joinMemoryStorage,
  joinConnection,
} from "./group-join-fixture.js";

export { joinConnection as invitationConnection } from "./group-join-fixture.js";
export function groupInvitationsFixture() {
  const memory = joinMemoryStorage(),
    lifetime = new AbortController(),
    scope = createAdapterScope();
  const connection = scope.select({
    connectionId: joinConnection.id,
    mode: "hosted",
  });
  const context = scope.bind(
    connection,
    bootstrapSchema.parse({
      state: "ready",
      mode: "hosted",
      instanceId: id(3),
      user: { id: id(1), email: null },
      instanceRole: "administrator",
      preferences: {
        language: "en",
        formatLocale: "en-US",
        appearance: "device",
      },
      timezone: "UTC",
      selectedBudgetId: null,
      localRecoveryRequired: false,
      welcomeComplete: true,
      scopeRevision: 0,
      budgets: [],
    }),
  );
  const rows: InstanceInvitationItem[] = [],
    receipts = new Map<string, unknown>();
  const writes: ReturnType<typeof instanceInvitationCommandSchema.parse>[] = [];
  let revision = 0,
    next = 100;
  const server = { lost: false, denied: false, readFailure: false };
  const execute: DataTransport["execute"] = async (call) => {
    call.dispatched();
    if (server.denied) throw platformError("denied");
    if (call.operation === "instance-invitations.read") {
      if (server.readFailure) throw platformError("retry_later");
      return {
        actorId: id(1),
        instanceId: id(3),
        scopeRevision: revision,
        after: null,
        nextAfter: null,
        totalCount: rows.length,
        items: structuredClone(rows),
      };
    }
    if (call.operation !== "instance-invitation.mutate")
      throw new Error("Unexpected synthetic invitation operation");
    const command = instanceInvitationCommandSchema.parse(call.request);
    writes.push(command);
    const previous = receipts.get(command.requestId);
    if (previous) return previous;
    revision += 1;
    let receipt: unknown;
    if (command.command === "instance-invitation.issue") {
      const createdAt = new Date().toISOString(),
        expiresAt = new Date(Date.parse(createdAt) + 604800000).toISOString();
      const row = {
        id: id(next++),
        createdBy: id(1),
        createdAt,
        expiresAt,
        version: 1,
        acceptedAt: null,
        revokedAt: null,
        declinedAt: null,
      };
      rows.unshift(row);
      receipt = {
        command: command.command,
        requestId: command.requestId,
        actorId: id(1),
        instanceId: id(3),
        invitationId: row.id,
        invitationVersion: 1,
        role: "member",
        createdAt,
        expiresAt,
        scopeRevision: revision,
      };
    } else {
      const row = rows.find((row) => row.id === command.invitationId);
      if (
        !row ||
        row.version !== command.expectedVersion ||
        row.revokedAt ||
        row.acceptedAt
      )
        throw platformError("version_conflict");
      row.revokedAt = new Date().toISOString();
      row.version += 1;
      receipt = {
        command: command.command,
        requestId: command.requestId,
        actorId: id(1),
        instanceId: id(3),
        invitationId: row.id,
        invitationVersion: row.version,
        revokedAt: row.revokedAt,
        scopeRevision: revision,
      };
    }
    receipt = instanceInvitationReceiptSchema.parse(receipt);
    receipts.set(command.requestId, receipt);
    if (server.lost) throw platformError("transport_outcome_unknown");
    return receipt;
  };
  const transport = { execute: vi.fn(execute) },
    data = createDataAdapter({ connection, scope, transport, timeoutMs: 1000 });
  const raw = "ab".repeat(32),
    generate = vi.fn(() => ({
      token: raw,
      tokenDigest: instanceInvitationTokenDigest(raw),
    }));
  const owners: ReturnType<typeof createBrowserInstanceInvitationSession>[] =
      [],
    invalidated = vi.fn();
  const create = () => {
    const owner = createBrowserInstanceInvitationSession({
      context,
      lifetime: lifetime.signal,
      projectReference: joinConnection.projectReference,
      storage: memory.storage,
      data,
      tokens: { generate },
      readBatches: {
        run: async (read, signal) => {
          signal.throwIfAborted();
          return read();
        },
      },
      invalidated,
    });
    owners.push(owner);
    return owner;
  };
  const owner = create();
  return {
    ...memory,
    owner,
    create,
    raw,
    generate,
    rows,
    receipts,
    writes,
    server,
    transport,
    invalidated,
    bump: () => {
      revision += 1;
    },
    dispose() {
      owners.forEach((owner) => owner.dispose());
      lifetime.abort();
      scope.clear();
    },
  };
}

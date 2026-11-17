import { vi } from "vitest";
import {
  bootstrapSchema,
  createAdapterScope,
  createDataAdapter,
  createBrowserInstanceInvitationSession,
  instanceInvitationCommandSchema,
  instanceInvitationReceiptSchema,
  instanceInvitationTokenDigest,
  instanceInvitationEmailRequestSchema,
  instanceInvitationEmailIntentSchema,
  instanceInvitationEmailReceiptSchema,
  instanceEmailConfigurationOperationSchema,
  instanceEmailConfigurationStatusSchema,
  instanceEmailConfigurationReceiptSchema,
  instanceEmailConfigurationIntent,
  platformError,
  type DataTransport,
  type InstanceInvitationItem,
} from "@essential-budget/platform";
import {
  joinId as id,
  joinMemoryStorage,
  joinConnection,
  joinResponse,
} from "./group-join-fixture.js";

export { joinConnection as invitationConnection } from "./group-join-fixture.js";
export function groupInvitationsFixture(options: { email?: boolean } = {}) {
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
  const emailRequests: ReturnType<
      typeof instanceInvitationEmailRequestSchema.parse
    >[] = [],
    emailReads: ReturnType<typeof instanceInvitationEmailIntentSchema.parse>[] =
      [],
    emailReceipts = new Map<
      string,
      ReturnType<typeof instanceInvitationEmailReceiptSchema.parse>
    >();
  const emailServer: {
    outcome: "accepted" | "rejected" | "unknown" | "attempting";
    lost: boolean;
    absent: boolean;
  } = { outcome: "accepted", lost: false, absent: false };
  const configurationOperations: ReturnType<
    typeof instanceEmailConfigurationOperationSchema.parse
  >[] = [];
  const configurationReceipts = new Map<
    string,
    ReturnType<typeof instanceEmailConfigurationReceiptSchema.parse>
  >();
  const configurationServer = {
    lost: false,
    absent: false,
    denied: false,
    readFailure: false,
    status: instanceEmailConfigurationStatusSchema.parse({
      actorId: context.userId,
      instanceId: context.instanceId,
      version: 0,
      source: "none",
      configuration: null,
      updatedAt: null,
    }),
  };
  const emailFetch = vi.fn(async (url: string, init: RequestInit) => {
    const body: unknown = JSON.parse(String(init.body));
    if (url.endsWith("/functions/v1/instance-email-configuration")) {
      const operation = instanceEmailConfigurationOperationSchema.parse(body);
      configurationOperations.push(operation);
      if (configurationServer.denied)
        return joinResponse(url, platformError("denied"), 403);
      if (operation.command === "instance-email.status") {
        if (configurationServer.readFailure)
          return joinResponse(url, platformError("retry_later"), 503);
        return joinResponse(url, configurationServer.status);
      }
      if (operation.command === "instance-email.read")
        return joinResponse(
          url,
          configurationServer.absent
            ? null
            : (configurationReceipts.get(operation.intent.requestId) ?? null),
        );
      if (operation.expectedVersion !== configurationServer.status.version)
        return joinResponse(url, platformError("version_conflict"), 409);
      const intent = instanceEmailConfigurationIntent(operation);
      const receipt = instanceEmailConfigurationReceiptSchema.parse({
        ...intent,
        actorId: context.userId,
        instanceId: context.instanceId,
        version: intent.expectedVersion + 1,
        configuration:
          intent.command === "instance-email.configure"
            ? intent.configuration
            : null,
        committedAt: new Date().toISOString(),
      });
      configurationReceipts.set(receipt.requestId, receipt);
      configurationServer.status = instanceEmailConfigurationStatusSchema.parse(
        {
          actorId: receipt.actorId,
          instanceId: receipt.instanceId,
          version: receipt.version,
          source: "instance",
          configuration: receipt.configuration,
          updatedAt: receipt.committedAt,
        },
      );
      if (configurationServer.lost) {
        configurationServer.lost = false;
        throw new Error("Synthetic lost configuration response");
      }
      return joinResponse(url, receipt);
    }
    if (url.endsWith("/functions/v1/instance-invitation-email")) {
      const request = instanceInvitationEmailRequestSchema.parse(body);
      emailRequests.push(request);
      const now = new Date().toISOString();
      const receipt = instanceInvitationEmailReceiptSchema.parse({
        command: request.command,
        requestId: request.requestId,
        invitationId: request.invitationId,
        expectedVersion: request.expectedVersion,
        recipient: request.recipient,
        language: request.language,
        actorId: context.userId,
        instanceId: context.instanceId,
        state: emailServer.outcome,
        attemptedAt: now,
        completedAt: emailServer.outcome === "attempting" ? null : now,
      });
      emailReceipts.set(request.requestId, receipt);
      if (emailServer.lost) {
        emailServer.lost = false;
        throw new Error("Synthetic lost email reply");
      }
      return joinResponse(url, receipt);
    }
    if (
      !url.endsWith("/rest/v1/rpc/fn_instance_invitation_email_read") ||
      !body ||
      typeof body !== "object" ||
      !("request" in body)
    )
      throw new Error("Unexpected synthetic email read");
    const intent = instanceInvitationEmailIntentSchema.parse(body.request);
    emailReads.push(intent);
    return joinResponse(
      url,
      emailServer.absent ? null : (emailReceipts.get(intent.requestId) ?? null),
    );
  });
  const emailSessionId = id(20),
    emailOrigin = `https://${joinConnection.projectReference}.supabase.co`;
  const emailToken =
    "e30." +
    btoa(
      JSON.stringify({
        sub: context.userId,
        session_id: emailSessionId,
        role: "authenticated",
        iss: emailOrigin + "/auth/v1",
        aud: "authenticated",
      }),
    )
      .replaceAll("=", "")
      .replaceAll("+", "-")
      .replaceAll("/", "_") +
    ".synthetic";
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
      ...(options.email
        ? {
            email: {
              connection: joinConnection,
              sessionId: emailSessionId,
              credentials: async () => ({
                userId: context.userId,
                accessToken: emailToken,
              }),
              fetch: emailFetch,
              now: () => new Date().toISOString(),
            },
          }
        : {}),
    });
    owners.push(owner);
    return owner;
  };
  const owner = create();
  return {
    ...memory,
    emailRequests,
    configurationOperations,
    configurationReceipts,
    configurationServer,
    emailReads,
    emailReceipts,
    emailServer,
    emailFetch,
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

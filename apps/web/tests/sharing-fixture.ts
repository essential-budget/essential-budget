import { expect, vi } from "vitest";
import {
  bootstrapSchema,
  budgetInvitationResponseCommandSchema,
  invitationBlockCommandSchema,
  createAdapterScope,
  createDataAdapter,
  createPersonalSharingSession,
  createBrowserSession,
  type DataTransport,
} from "@essential-budget/platform";
export const memberId = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const id = memberId;
const timestamp = "2026-11-14T12:00:00.000Z";
export const responseInboxFixture = () => ({
  actorId: id(1),
  scopeRevision: 0,
  invitations: [
    {
      id: id(30),
      budgetId: id(20),
      budgetName: "Synthetic response offer",
      inviterId: id(4),
      inviterEmail: null,
      role: "view" as const,
      version: 1,
      createdAt: timestamp,
      expiresAt: null,
    },
  ],
});
export const blockFixture = () => ({
  actorId: id(1),
  scopeRevision: 0,
  blocks: [
    {
      id: id(800),
      blockedUserId: id(2),
      blockedEmail: "blocked@example.invalid",
      reason: "manual" as const,
      createdAt: timestamp,
      version: 1,
    },
  ],
});
function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
    clear: () => values.clear(),
  };
}
function bootstrap(revision = 0) {
  return bootstrapSchema.parse({
    state: "ready",
    mode: "hosted",
    instanceId: id(3),
    user: { id: id(1), email: null },
    instanceRole: "member",
    preferences: {
      language: "en",
      formatLocale: "en-US",
      appearance: "device",
    },
    timezone: "UTC",
    selectedBudgetId: null,
    localRecoveryRequired: false,
    welcomeComplete: true,
    scopeRevision: revision,
    budgets: [],
  });
}
/** Component fixtures exercise public owners and adapters without private package imports. */
export function personalSharingFixture() {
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
      const receipt = {
        command: command.command,
        requestId: command.requestId,
        budgetId: command.budgetId,
        invitationId: command.invitationId,
        actorId: id(1),
        role: command.expectedRole,
        invitationVersion: command.expectedVersion + 1,
        action: command.action,
        blockInviter: command.blockInviter,
        memberVersion: command.action === "accept" ? 1 : null,
        scopeRevision: revision,
        repliedAt: timestamp,
      };
      receipts.set(command.requestId, receipt);
      return receipt;
    }
    const command = invitationBlockCommandSchema.parse(call.request);
    if (receipts.has(command.requestId)) return receipts.get(command.requestId);
    revision += 1;
    if (command.command === "invitation-block.remove") blocks = [];
    const identity = {
      command: command.command,
      requestId: command.requestId,
      actorId: id(1),
      blockedUserId: command.blockedUserId,
      blockId: id(800),
      scopeRevision: revision,
    };
    const receipt =
      command.command === "invitation-block.remove"
        ? {
            ...identity,
            blockVersion: command.expectedVersion + 1,
            removedAt: timestamp,
            restoredNotices: 1,
          }
        : {
            ...identity,
            blockVersion: 1,
            created: false,
            reason: command.reason,
            createdAt: timestamp,
          };
    receipts.set(command.requestId, receipt);
    return receipt;
  };
  const scope = createAdapterScope(),
    connection = scope.select({ connectionId: id(10), mode: "hosted" });
  const context = scope.bind(connection, bootstrap());
  const transport = { execute: vi.fn(execute) },
    data = createDataAdapter({ connection, scope, transport, timeoutMs: 1000 });
  const lifetime = new AbortController(),
    storage = memoryStorage();
  const refreshAccess = vi.fn(async () => {}),
    invalidated = vi.fn();
  const owner = createPersonalSharingSession({
    context,
    lifetime: lifetime.signal,
    projectReference: "a".repeat(20),
    storage,
    data,
    readBatches: { run: (read) => read() },
    refreshAccess,
    invalidated,
  });
  return {
    owner,
    data,
    context,
    transport,
    execute,
    storage,
    receipts,
    refreshAccess,
    getRevision: () => revision,
    dispose() {
      owner.dispose();
      lifetime.abort();
      scope.clear();
    },
  };
}
export function browserPersonalSharingFixture(
  options: { missingStorage?: boolean } = {},
) {
  const backend = personalSharingFixture();
  const reference = "a".repeat(20),
    origin = `https://${reference}.supabase.co`;
  const connection = {
    id: id(10),
    name: "Synthetic group",
    projectReference: reference,
    publishableKey: "sb_publishable_" + "p".repeat(32),
  };
  const session = {
    access_token:
      "e30." +
      Buffer.from(
        JSON.stringify({
          sub: id(1),
          role: "authenticated",
          session_id: id(101),
          iss: `${origin}/auth/v1`,
          aud: "authenticated",
          exp: 4102444800,
        }),
      ).toString("base64url") +
      ".synthetic",
    refresh_token: "synthetic-refresh-token",
    expires_in: 3600,
    expires_at: 4102444800,
    token_type: "bearer",
    user: {
      id: id(1),
      email: "member@example.invalid",
      aud: "authenticated",
      role: "authenticated",
      app_metadata: {},
      user_metadata: {},
      created_at: timestamp,
    },
  };
  const server = { responseCalls: 0, lostResponse: false };
  const reply = (url: string, value: unknown, status = 200) => {
    const response = new Response(
      status === 204 ? null : JSON.stringify(value),
      {
        status,
        headers: {
          "content-type": "application/json",
          "x-supabase-api-version": "2024-01-01",
        },
      },
    );
    Object.defineProperty(response, "url", { value: url });
    return response;
  };
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    if (url.includes("/token?")) return reply(url, session);
    if (url.includes("/logout?")) return reply(url, null, 204);
    const name = new URL(url).pathname.split("/").at(-1);
    if (name === "fn_session_bootstrap")
      return reply(url, bootstrap(backend.getRevision()));
    if (name === "fn_budgets_read")
      return reply(url, { scopeRevision: backend.getRevision(), budgets: [] });
    if (name === "fn_pending_budget_invitations_read")
      return reply(
        url,
        await backend.data.readPendingBudgetInvitations(backend.context, {}),
      );
    if (name === "fn_invitation_blocks_read")
      return reply(
        url,
        await backend.data.readInvitationBlocks(backend.context, {}),
      );
    if (name === "fn_budget_invitation_respond") {
      const raw: unknown =
        typeof init.body === "string" ? JSON.parse(init.body) : null;
      if (typeof raw !== "object" || raw === null || !("request" in raw))
        throw new Error("Synthetic request required");
      const command = budgetInvitationResponseCommandSchema.parse(raw.request);
      server.responseCalls += 1;
      const receipt = await backend.data.respondBudgetInvitation(
        backend.context,
        command,
      );
      if (server.lostResponse) {
        server.lostResponse = false;
        throw new Error("Synthetic lost response");
      }
      return reply(url, receipt);
    }
    throw new Error("Unexpected synthetic sharing endpoint");
  });
  const controller = createBrowserSession({
    storage: memoryStorage(),
    fetch,
    ...(options.missingStorage ? {} : { mutationStorage: memoryStorage() }),
  });
  async function signIn() {
    await controller.signIn({
      email: "member@example.invalid",
      password: "synthetic-password",
    });
    await expect.poll(() => controller.getSnapshot().status).toBe("ready");
  }
  return {
    controller,
    server,
    signIn,
    async start() {
      controller.select(connection);
      await expect
        .poll(() => controller.getSnapshot().status)
        .toBe("signed-out");
      await signIn();
    },
    dispose() {
      controller.dispose();
      backend.dispose();
    },
  };
}

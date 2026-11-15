import { expect, vi } from "vitest";
import {
  createBrowserSession,
  createBrowserGroupLinks,
  parseInstanceAdmissionRequest,
} from "@essential-budget/platform";

export const joinId = (value: number) =>
  `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
export const joinConnection = {
  id: joinId(10),
  name: "Synthetic group",
  projectReference: "a".repeat(20),
  publishableKey: "sb_publishable_" + "p".repeat(32),
};
export const joinInvitation = {
  version: 1 as const,
  connection: joinConnection,
  invitationId: joinId(20),
  token: "ab".repeat(32),
};
const origin = `https://${joinConnection.projectReference}.supabase.co`;
export function joinMemoryStorage() {
  const values = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return values.size;
    },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => {
      values.set(key, value);
    }),
    removeItem: vi.fn((key: string) => {
      values.delete(key);
    }),
    clear: () => values.clear(),
  };
  return { values, storage };
}
export function joinResponse(url: string, body: unknown, status = 200) {
  const response = new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      "x-supabase-api-version": "2024-01-01",
    },
  });
  Object.defineProperty(response, "url", { value: url });
  return response;
}
export function groupJoinFixture() {
  const persistent = joinMemoryStorage(),
    credentials = joinMemoryStorage();
  const joins: ReturnType<typeof parseInstanceAdmissionRequest>[] = [],
    signIns: unknown[] = [];
  const receipts = new Map<string, unknown>();
  const hooks: { beforeBootstrap?: () => Promise<void> } = {};
  const server = {
    member: false,
    lost: false,
    signInFailure: false,
    actor: joinId(1),
    bootstrapReads: 0,
  };
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    if (url.includes("/auth/v1/token?")) {
      signIns.push(JSON.parse(String(init.body)) as unknown);
      if (server.signInFailure)
        return joinResponse(
          url,
          { code: "invalid_credentials", msg: "Synthetic failure" },
          400,
        );
      return joinResponse(url, {
        access_token:
          "e30." +
          Buffer.from(
            JSON.stringify({
              sub: server.actor,
              session_id: joinId(2),
              role: "authenticated",
              aud: "authenticated",
              iss: origin + "/auth/v1",
              exp: 4102444800,
            }),
          ).toString("base64url") +
          ".synthetic",
        refresh_token: "synthetic-refresh-token",
        token_type: "bearer",
        expires_in: 3600,
        expires_at: 4102444800,
        user: {
          id: server.actor,
          email: "join@example.test",
          aud: "authenticated",
          role: "authenticated",
          app_metadata: {},
          user_metadata: {},
          created_at: "2026-01-01T00:00:00.000Z",
        },
      });
    }
    if (url.includes("/auth/v1/logout?")) return joinResponse(url, null, 204);
    if (url.endsWith("/functions/v1/instance-admission")) {
      const request = parseInstanceAdmissionRequest(
        JSON.parse(String(init.body)) as unknown,
      );
      joins.push(request);
      let receipt = receipts.get(request.requestId);
      if (!receipt) {
        receipt = {
          command: "instance-invitation.admit",
          requestId: request.requestId,
          invitationId: request.invitationId,
          instanceId: joinId(3),
          actorId: joinId(1),
          invitationVersion: 2,
          scopeRevision: 1,
          membershipCreated: !server.member,
          acceptedAt: "2026-11-15T12:00:00.000Z",
        };
        server.member = true;
        receipts.set(request.requestId, receipt);
      }
      if (server.lost) {
        server.lost = false;
        throw new Error("Synthetic lost admission reply");
      }
      return joinResponse(url, receipt);
    }
    if (url.endsWith("/rest/v1/rpc/fn_session_bootstrap")) {
      server.bootstrapReads += 1;
      await hooks.beforeBootstrap?.();
      return joinResponse(
        url,
        server.member
          ? {
              state: "ready",
              mode: "hosted",
              instanceId: joinId(3),
              user: { id: server.actor, email: null },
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
              scopeRevision: 1,
              budgets: [],
            }
          : {
              state: "membership-required",
              mode: "hosted",
              instanceId: joinId(3),
              userId: server.actor,
            },
      );
    }
    throw new Error("Unexpected synthetic join endpoint");
  });
  const controller = createBrowserSession({
    storage: credentials.storage,
    mutationStorage: persistent.storage,
    fetch,
  });
  const links = createBrowserGroupLinks();
  return {
    controller,
    links,
    server,
    hooks,
    joins,
    signIns,
    receipts,
    fetch,
    ...persistent,
    async select() {
      controller.select(joinConnection);
      await expect
        .poll(() => controller.getSnapshot().status)
        .toBe("signed-out");
      return links.begin(joinInvitation);
    },
    async authenticate() {
      await controller.signIn({
        email: "join@example.test",
        password: "original password",
      });
      await expect
        .poll(() => controller.getSnapshot().status)
        .toBe(server.member ? "ready" : "required");
    },
    dispose() {
      links.dispose();
      controller.dispose();
    },
  };
}

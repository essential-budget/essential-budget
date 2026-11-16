import { z } from "zod";
import { expect, vi } from "vitest";
import {
  budgetInvitationResponseCommandSchema,
  budgetInvitationResponseReceiptSchema,
  invitationBlockCommandSchema,
  subscriptionRequestSchema,
  type ChangeHint,
} from "@essential-budget/core";
import { createBrowserSession } from "../src/browser-session.js";
import { readyBootstrap, sessionUser } from "./bootstrap-fixture.js";
import {
  authResponse,
  authSession,
  browserConnection,
  memoryBrowserStorage,
} from "./browser-auth-fixture.js";
import { memoryStorage } from "./restore-setup-fixture.js";
import { SyntheticSocket } from "./synthetic-realtime-fixture.js";
import { responseInboxFixture } from "./budget-invitation-response-session-fixture.js";
import { responseReceipt } from "./budget-invitation-response-fixture.js";
import {
  blockFixture,
  blockAdded,
  blockRemoved,
} from "./invitation-blocks-fixture.js";

export function browserPersonalSharingFixture(
  options: {
    realtime?: boolean;
    missingStorage?: boolean;
    now?: () => number;
  } = {},
) {
  const baseline = readyBootstrap();
  if (baseline.state !== "ready")
    throw new Error("Synthetic ready bootstrap required");
  const mutationStorage = memoryStorage(),
    storage = memoryBrowserStorage();
  const server = {
    revision: 4,
    offer: true,
    accepted: false,
    blocked: true,
    lostResponse: false,
    lostBlock: false,
    responseCalls: 0,
    blockCalls: 0,
  };
  const receipts = new Map<string, unknown>();
  const overrides = new Map<
    string,
    (url: string, init: RequestInit) => Response | Promise<Response>
  >();
  let hint: ChangeHint | undefined;
  const budgets = () => [
    ...baseline.budgets,
    ...(server.accepted
      ? [
          {
            id: responseReceipt.budgetId,
            name: "Synthetic accepted budget",
            currency: "USD",
            permission: "view",
            version: 1,
          },
        ]
      : []),
  ];
  const execute = async (url: string, init: RequestInit) => {
    const name = new URL(url).pathname.split("/").at(-1) ?? "";
    if (url.includes("/token?")) return authResponse(url, authSession());
    if (url.includes("/logout?")) return authResponse(url, null, 204);
    if (name === "fn_session_bootstrap")
      return authResponse(url, {
        ...baseline,
        budgets: budgets(),
        scopeRevision: server.revision,
      });
    if (name === "fn_budgets_read")
      return authResponse(url, {
        scopeRevision: server.revision,
        budgets: budgets().map((budget) => ({
          ...budget,
          receiptsFirst: false,
          shareDetailsVisibleToAll: false,
          sharingMode: "personal",
          isAiGenerated: false,
          themeId: null,
          iconSetId: null,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        })),
      });
    if (name === "fn_pending_budget_invitations_read")
      return authResponse(url, {
        ...responseInboxFixture(),
        scopeRevision: server.revision,
        invitations: server.offer ? responseInboxFixture().invitations : [],
      });
    if (name === "fn_invitation_blocks_read")
      return authResponse(url, {
        ...blockFixture(),
        scopeRevision: server.revision,
        blocks: server.blocked ? blockFixture().blocks : [],
      });
    const body: unknown =
      typeof init.body === "string" ? JSON.parse(init.body) : null;
    if (name === "fn_changes_read") {
      const request = z
        .object({ request: subscriptionRequestSchema })
        .parse(body).request;
      return authResponse(url, {
        ...request,
        state: "changes",
        scopeRevision: server.revision,
        minimumRetainedRevision: 0,
        changes:
          hint && hint.scopeRevision > request.afterRevision ? [hint] : [],
      });
    }
    if (name === "fn_budget_invitation_respond") {
      const command = z
        .object({ request: budgetInvitationResponseCommandSchema })
        .parse(body).request;
      server.responseCalls += 1;
      let receipt = receipts.get(command.requestId);
      if (!receipt) {
        server.revision += 1;
        server.offer = false;
        server.accepted = command.action === "accept";
        receipt = budgetInvitationResponseReceiptSchema.parse({
          ...responseReceipt,
          requestId: command.requestId,
          budgetId: command.budgetId,
          invitationId: command.invitationId,
          action: command.action,
          blockInviter: command.blockInviter,
          role: command.expectedRole,
          invitationVersion: command.expectedVersion + 1,
          memberVersion: command.action === "accept" ? 1 : null,
          scopeRevision: server.revision,
        });
        receipts.set(command.requestId, receipt);
      }
      if (server.lostResponse) {
        server.lostResponse = false;
        throw new Error("Synthetic response lost after commit");
      }
      return authResponse(url, receipt);
    }
    if (name === "fn_invitation_block_mutate") {
      const command = z
        .object({ request: invitationBlockCommandSchema })
        .parse(body).request;
      server.blockCalls += 1;
      let receipt = receipts.get(command.requestId);
      if (!receipt) {
        server.revision += 1;
        server.blocked = command.command === "invitation-block.add";
        receipt =
          command.command === "invitation-block.remove"
            ? {
                ...blockRemoved,
                requestId: command.requestId,
                scopeRevision: server.revision,
              }
            : {
                ...blockAdded,
                requestId: command.requestId,
                created: false,
                scopeRevision: server.revision,
              };
        receipts.set(command.requestId, receipt);
      }
      if (server.lostBlock) {
        server.lostBlock = false;
        throw new Error("Synthetic block reply lost after commit");
      }
      return authResponse(url, receipt);
    }
    throw new Error("Unexpected synthetic sharing RPC");
  };
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const name = new URL(url).pathname.split("/").at(-1) ?? "";
    const override = overrides.get(name);
    return override ? override(url, init) : execute(url, init);
  });
  const controller = createBrowserSession({
    storage,
    fetch,
    ...(options.now ? { now: options.now } : {}),
    ...(options.missingStorage ? {} : { mutationStorage }),
    ...(options.realtime ? { realtime: { transport: SyntheticSocket } } : {}),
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
    receipts,
    overrides,
    mutationStorage,
    storage,
    fetch,
    execute,
    signIn,
    async start() {
      controller.select(browserConnection);
      await expect
        .poll(() => controller.getSnapshot().status)
        .toBe("signed-out");
      await signIn();
    },
    broadcast(kind: "budget" | "settings" = "budget") {
      hint = {
        entityKind: kind,
        entityId: kind === "settings" ? sessionUser : responseReceipt.budgetId,
        entityVersion: 2,
        operation: "invalidate",
        scopeRevision: server.revision,
        requestId: null,
      };
      const socket = SyntheticSocket.sockets[0];
      if (!socket) throw new Error("Synthetic sharing subscription required");
      socket.receive({
        topic: `realtime:eb:v1:personal:${sessionUser}`,
        event: "broadcast",
        ref: null,
        join_ref: null,
        payload: {
          event: "change",
          payload: {
            id: sessionUser,
            protocolVersion: 1,
            scope: { kind: "personal", id: sessionUser },
            changes: [hint],
          },
        },
      });
    },
    dispose() {
      controller.dispose();
    },
  };
}

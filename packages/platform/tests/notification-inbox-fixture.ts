import { vi } from "vitest";
import { notificationInboxPageSchema } from "@essential-budget/core";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createDataAdapter, type DataTransport } from "../src/data-adapter.js";
import { readyBootstrap } from "./bootstrap-fixture.js";

export const notificationId = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const notificationRequest = { after: null, expectedScopeRevision: null };
export const notificationStamp = "2026-11-15T00:00:00.000Z";
export function notificationFixture(actorId = notificationId(1)) {
  return notificationInboxPageSchema.parse({
    actorId,
    scopeRevision: 17,
    after: null,
    nextAfter: null,
    totalCount: 1,
    unreadCount: 1,
    items: [
      {
        id: notificationId(501),
        content: {
          kind: "system",
          parameters: { version: 1, title: "Synthetic notice" },
        },
        budgetId: null,
        historicalBudgetId: notificationId(20),
        invitationId: null,
        historicalInvitationId: null,
        readAt: null,
        actionedAt: null,
        response: null,
        createdAt: notificationStamp,
        updatedAt: notificationStamp,
        version: 1,
      },
    ],
  });
}
export function notificationAdapter(
  execute: DataTransport["execute"],
  mode: "hosted" | "local" = "hosted",
) {
  const scope = createAdapterScope();
  const connection = scope.select({ connectionId: notificationId(1), mode });
  const context = scope.bind(connection, { ...readyBootstrap(), mode });
  const transport = { execute: vi.fn(execute) };
  const data = createDataAdapter({
    connection,
    scope,
    transport,
    timeoutMs: 1000,
  });
  return { scope, connection, context, transport, data };
}

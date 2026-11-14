import { vi } from "vitest";
import { pendingBudgetInvitationsResultSchema } from "@essential-budget/core";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createDataAdapter, type DataTransport } from "../src/data-adapter.js";
import { readyBootstrap } from "./bootstrap-fixture.js";
export const invitationId = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const invitationRequest = {};
export function invitationFixture(actorId = invitationId(1)) {
  return pendingBudgetInvitationsResultSchema.parse({
    actorId,
    scopeRevision: 0,
    invitations: [
      {
        id: invitationId(100),
        budgetId: invitationId(20),
        budgetName: "Synthetic invitation",
        inviterId: invitationId(9),
        inviterEmail: "owner@example.invalid",
        role: "view",
        createdAt: "2026-01-01T00:00:00.000Z",
        expiresAt: "2026-12-01T00:00:00.000Z",
        version: 1,
      },
    ],
  });
}
export function invitationAdapter(
  execute: DataTransport["execute"],
  mode: "hosted" | "local" = "hosted",
  identities?: { connectionId: string; userId: string },
) {
  const scope = createAdapterScope();
  const connection = scope.select({
    connectionId: identities?.connectionId ?? invitationId(1),
    mode,
  });
  const context = scope.bind(connection, {
    ...readyBootstrap(),
    mode,
    user: { id: identities?.userId ?? invitationId(1), email: null },
  });
  const transport = { execute: vi.fn(execute) };
  const data = createDataAdapter({
    connection,
    scope,
    transport,
    timeoutMs: 1000,
  });
  return { scope, connection, context, transport, data };
}

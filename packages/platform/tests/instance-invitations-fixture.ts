import { vi } from "vitest";
import { instanceInvitationsPageSchema } from "@essential-budget/core";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createDataAdapter, type DataTransport } from "../src/data-adapter.js";
import { readyBootstrap } from "./bootstrap-fixture.js";

export const instanceInvitationsId = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const instanceInvitationsRequest = {
  after: null,
  expectedScopeRevision: null,
};
export const instanceInvitationsStamp = "2026-11-15T00:00:00.000Z";
export function instanceInvitationsFixture(actorId = instanceInvitationsId(1)) {
  return instanceInvitationsPageSchema.parse({
    actorId,
    instanceId: instanceInvitationsId(3),
    scopeRevision: 17,
    after: null,
    nextAfter: null,
    totalCount: 1,
    items: [
      {
        id: instanceInvitationsId(501),
        createdBy: instanceInvitationsId(1),
        createdAt: instanceInvitationsStamp,
        expiresAt: "2026-11-22T00:00:00.000Z",
        acceptedAt: null,
        revokedAt: null,
        declinedAt: null,
        version: 1,
      },
    ],
  });
}
export function instanceInvitationsAdapter(
  execute: DataTransport["execute"],
  mode: "hosted" | "local" = "hosted",
) {
  const scope = createAdapterScope();
  const connection = scope.select({
    connectionId: instanceInvitationsId(1),
    mode,
  });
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

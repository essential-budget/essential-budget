import { vi } from "vitest";
import { budgetMembersResultSchema } from "@essential-budget/core";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createDataAdapter, type DataTransport } from "../src/data-adapter.js";
import { readyBootstrap } from "./bootstrap-fixture.js";

export const memberId = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const memberRequest = { budgetId: memberId(20) };
export function memberFixture(actorId = memberId(1), budgetId = memberId(20)) {
  return budgetMembersResultSchema.parse({
    budgetId,
    actorId,
    budgetVersion: 1,
    scopeRevision: 0,
    shareDetailsVisibleToAll: false,
    members: [
      {
        userId: actorId,
        email: "owner@example.invalid",
        role: "owner",
        version: 1,
        createdAt: "2026-01-02T03:04:05.678Z",
        active: true,
      },
      {
        userId: memberId(900),
        email: null,
        role: "edit",
        version: 2,
        createdAt: "2026-01-02T03:04:05.678Z",
        active: false,
      },
    ],
  });
}
export function memberAdapter(
  execute: DataTransport["execute"],
  mode: "hosted" | "local" = "hosted",
  identities?: { connectionId: string; userId: string },
) {
  const scope = createAdapterScope();
  const connection = scope.select({
    connectionId: identities?.connectionId ?? memberId(1),
    mode,
  });
  const context = scope.bind(connection, {
    ...readyBootstrap(),
    mode,
    user: { id: identities?.userId ?? memberId(1), email: null },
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

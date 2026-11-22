import { vi } from "vitest";
import { instanceMemberLookupResultSchema } from "@essential-budget/core/instance-member-lookup";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createDataAdapter, type DataTransport } from "../src/data-adapter.js";
import { readyBootstrap } from "./bootstrap-fixture.js";

export const memberLookupId = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const memberLookupRequest = { email: "member2@example.test" };
export function memberLookupResult(email = memberLookupRequest.email) {
  const result = instanceMemberLookupResultSchema.parse({
    actorId: memberLookupId(1),
    instanceId: memberLookupId(3),
    email,
    status: "found",
    target: {
      userId: memberLookupId(2),
      userVersion: 2,
      membershipVersion: 1,
      email,
      role: "member",
      active: true,
    },
  });
  if (result.status !== "found") throw new Error("Expected synthetic member");
  return result;
}
export function memberLookupAdapter(
  execute: DataTransport["execute"],
  mode: "hosted" | "local" = "hosted",
) {
  const scope = createAdapterScope();
  const connection = scope.select({ connectionId: memberLookupId(1), mode });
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

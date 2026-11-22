import { vi } from "vitest";
import { homeDashboardResultSchema } from "@essential-budget/core";
import { createAdapterScope } from "../src/adapter-scope.js";
import { createDataAdapter, type DataTransport } from "../src/data-adapter.js";
import { readyBootstrap } from "./bootstrap-fixture.js";
export const homeId = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const homeRequest = { recentLimit: 10 };
export function homeFixture() {
  return homeDashboardResultSchema.parse({
    recentReceipts: [
      {
        id: homeId(10),
        budgetId: homeId(20),
        budgetName: "Synthetic budget",
        label: null,
      },
    ],
    recentShoppingLists: [
      {
        id: homeId(11),
        budgetId: homeId(20),
        budgetName: "Synthetic budget",
        label: "Synthetic list",
      },
    ],
    recentRecipes: [
      {
        id: homeId(12),
        budgetId: homeId(20),
        budgetName: "Synthetic budget",
        label: "Synthetic recipe",
      },
    ],
    themes: [{ id: homeId(13), name: "Synthetic theme" }],
    iconSets: [{ id: homeId(14), name: "Synthetic icons" }],
  });
}
export function homeAdapter(
  execute: DataTransport["execute"],
  mode: "hosted" | "local" = "hosted",
  identities?: { connectionId: string; userId: string },
) {
  const scope = createAdapterScope();
  const connection = scope.select({
    connectionId: identities?.connectionId ?? homeId(1),
    mode,
  });
  const bootstrap = readyBootstrap();
  const context = scope.bind(connection, {
    ...bootstrap,
    mode,
    ...(identities ? { user: { id: identities.userId, email: null } } : {}),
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

import { bootstrapSchema } from "@essential-budget/core";

export const sessionUser = "00000000-0000-4000-8000-000000000001";
export const sessionBudget = "00000000-0000-4000-8000-000000000002";
export function readyBootstrap() {
  return bootstrapSchema.parse({
    state: "ready",
    mode: "hosted",
    instanceId: "00000000-0000-4000-8000-000000000003",
    user: { id: sessionUser, email: null },
    instanceRole: "member",
    preferences: {
      language: "en",
      formatLocale: "en-US",
      appearance: "device",
    },
    timezone: "UTC",
    selectedBudgetId: sessionBudget,
    localRecoveryRequired: false,
    welcomeComplete: false,
    scopeRevision: 4,
    budgets: [
      {
        id: sessionBudget,
        name: "Synthetic",
        currency: "USD",
        permission: "view",
        version: 1,
      },
    ],
  });
}

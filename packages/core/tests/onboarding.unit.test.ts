import { describe, expect, it } from "vitest";
import {
  onboardingCommandSchema,
  onboardingReceiptSchema,
  matchesOnboardingReceipt,
} from "../src/onboarding.js";
import { bootstrapSchema } from "../src/bootstrap.js";
const id = "00000000-0000-4000-8000-000000000001";
const request = { command: "onboarding.complete", requestId: id };
const receipt = {
  requestId: id,
  welcomeComplete: true,
  settingsVersion: 2,
  scopeRevision: 1,
};
describe("explicit welcome completion", () => {
  it("accepts only the no-budget action and a correlated committed completion", () => {
    expect(onboardingCommandSchema.parse(request)).toEqual(request);
    expect(onboardingReceiptSchema.parse(receipt)).toEqual(receipt);
    expect(matchesOnboardingReceipt(request, receipt)).toBe(true);
    for (const input of [
      null,
      {},
      { ...request, command: "budget.create" },
      { ...request, actorId: id },
      { ...request, budgetId: id },
      { ...request, input: {} },
      { ...request, welcomeComplete: false },
    ]) {
      expect(onboardingCommandSchema.safeParse(input).success).toBe(false);
      expect(matchesOnboardingReceipt(input, receipt)).toBe(false);
    }
    for (const output of [
      null,
      {},
      { ...receipt, welcomeComplete: false },
      { ...receipt, settingsVersion: 0 },
      { ...receipt, scopeRevision: 0 },
      { ...receipt, requestId: "00000000-0000-4000-8000-000000000002" },
    ])
      expect(matchesOnboardingReceipt(request, output)).toBe(false);
  });
  it("requires hosted welcome state while retaining the deferred local bootstrap protocol", () => {
    const local = {
      state: "ready",
      mode: "local",
      instanceId: id,
      user: { id, email: null },
      instanceRole: "administrator",
      preferences: {
        language: "en",
        formatLocale: "en-US",
        appearance: "device",
      },
      timezone: "UTC",
      selectedBudgetId: null,
      localRecoveryRequired: true,
      scopeRevision: 0,
      budgets: [],
    };
    expect(bootstrapSchema.parse(local)).toEqual({
      ...local,
      welcomeComplete: false,
    });
    expect(
      bootstrapSchema.parse({ ...local, welcomeComplete: true }),
    ).toMatchObject({ welcomeComplete: true });
    const hosted = { ...local, mode: "hosted", localRecoveryRequired: false };
    expect(bootstrapSchema.safeParse(hosted).success).toBe(false);
    for (const welcomeComplete of [false, true])
      expect(
        bootstrapSchema.parse({ ...hosted, welcomeComplete }),
      ).toMatchObject({ welcomeComplete });
    for (const welcomeComplete of [null, 0, "false"])
      expect(
        bootstrapSchema.safeParse({ ...hosted, welcomeComplete }).success,
      ).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { bootstrapSchema, type Bootstrap } from "../src/bootstrap.js";

const instanceId = "00000000-0000-4000-8000-000000000001";
const userId = "00000000-0000-4000-8000-000000000002";
const budgetId = "00000000-0000-4000-8000-000000000003";
const ready: Bootstrap = {
  state: "ready",
  mode: "local",
  instanceId,
  user: { id: userId, email: null },
  instanceRole: "administrator",
  preferences: { language: "en", formatLocale: "en-US", appearance: "device" },
  timezone: "UTC",
  selectedBudgetId: null,
  localRecoveryRequired: true,
  welcomeComplete: false,
  scopeRevision: 0,
  budgets: [],
};
const budget = {
  id: budgetId,
  name: "Synthetic budget",
  currency: "JPY",
  permission: "view",
  version: 1,
};

describe("session bootstrap boundary", () => {
  it("preserves an explicit settings version without inventing one for older payloads", () => {
    expect(bootstrapSchema.parse(ready)).not.toHaveProperty("settingsVersion");
    expect(
      bootstrapSchema.parse({ ...ready, settingsVersion: 7 }),
    ).toMatchObject({ timezone: "UTC", settingsVersion: 7 });
    for (const settingsVersion of [
      0,
      -1,
      1.5,
      Number.MAX_SAFE_INTEGER + 1,
      null,
    ])
      expect(
        bootstrapSchema.safeParse({ ...ready, settingsVersion }).success,
      ).toBe(false);
  });
  it("keeps local setup, hosted membership and ready states distinct", () => {
    expect(
      bootstrapSchema.parse({
        state: "setup-required",
        mode: "local",
        instanceId,
      }).state,
    ).toBe("setup-required");
    expect(
      bootstrapSchema.parse({
        state: "membership-required",
        mode: "hosted",
        instanceId,
        userId,
      }).state,
    ).toBe("membership-required");
    expect(bootstrapSchema.parse(ready)).toEqual(ready);
    const hosted = {
      ...ready,
      mode: "hosted",
      localRecoveryRequired: false,
      welcomeComplete: false,
      selectedBudgetId: budgetId,
      user: { id: userId, email: "member@example.invalid" },
      budgets: [budget],
    };
    expect(bootstrapSchema.parse(hosted)).toEqual(hosted);
    expect(
      bootstrapSchema.safeParse({ ...hosted, localRecoveryRequired: true })
        .success,
    ).toBe(false);
    expect(
      bootstrapSchema.safeParse({
        state: "setup-required",
        mode: "hosted",
        instanceId,
      }).success,
    ).toBe(false);
  });

  it("rejects malformed preferences, unsafe revisions and unauthorized selection shapes", () => {
    for (const input of [
      {
        ...ready,
        preferences: { ...ready.preferences, formatLocale: "bad_locale" },
      },
      { ...ready, timezone: "Synthetic/Invalid" },
      { ...ready, scopeRevision: Number.MAX_SAFE_INTEGER + 1 },
      { ...ready, selectedBudgetId: budgetId },
      { ...ready, budgets: [budget, budget] },
      { ...ready, budgets: [{ ...budget, currency: "ZZZ" }] },
      { ...ready, budgets: [{ ...budget, version: 0 }] },
      { ...ready, credentials: "synthetic-denied-field" },
    ])
      expect(bootstrapSchema.safeParse(input).success).toBe(false);
    expect(
      bootstrapSchema.safeParse({
        ...ready,
        preferences: {
          language: "es",
          formatLocale: "es-ES",
          appearance: "dark",
        },
        timezone: "America/New_York",
      }).success,
    ).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import {
  bootstrapSnapshot,
  bootstrapPreferences,
} from "../src/bootstrap-snapshot.js";
import { readyBootstrap, sessionUser } from "./bootstrap-fixture.js";

describe("shared bootstrap snapshots", () => {
  it("copies and freezes every retained ready object without freezing caller input", () => {
    const input = readyBootstrap();
    const result = bootstrapSnapshot(input);
    expect(result).toEqual(input);
    expect(result).not.toBe(input);
    expect(Object.isFrozen(input)).toBe(false);
    expect(result.state).toBe("ready");
    if (result.state !== "ready" || input.state !== "ready")
      throw new Error("Fixture state");
    for (const value of [
      result,
      result.user,
      result.preferences,
      result.budgets,
      result.budgets[0],
    ])
      expect(Object.isFrozen(value)).toBe(true);
    input.budgets[0]!.name = "Changed outside";
    input.preferences.language = "es";
    expect(result.budgets[0]!.name).toBe("Synthetic");
    expect(result.preferences.language).toBe("en");
    expect(() => {
      result.budgets[0]!.name = "Changed inside";
    }).toThrow(TypeError);
  });

  it.each(["membership-required", "setup-required"] as const)(
    "preserves the required state %s",
    (state) => {
      const input =
        state === "setup-required"
          ? { state, mode: "local", instanceId: sessionUser }
          : {
              state,
              mode: "hosted",
              instanceId: sessionUser,
              userId: sessionUser,
            };
      const result = bootstrapSnapshot(input);
      expect(result).toEqual(input);
      expect(Object.isFrozen(result)).toBe(true);
    },
  );

  it("rejects untrusted additions and missing prerequisites", () => {
    expect(() =>
      bootstrapSnapshot({ ...readyBootstrap(), token: "synthetic" }),
    ).toThrow();
    expect(() => bootstrapSnapshot({ state: "ready" })).toThrow();
  });
});

it("maps hosted appearance preferences without requesting or changing bootstrap", () => {
  const value = readyBootstrap();
  if (value.state !== "ready") throw new Error("Fixture state");
  expect(bootstrapPreferences(value)).toEqual({
    language: "en",
    formatLocale: "en-US",
    theme: "system",
  });
  value.preferences.appearance = "dark";
  expect(bootstrapPreferences(value).theme).toBe("dark");
});

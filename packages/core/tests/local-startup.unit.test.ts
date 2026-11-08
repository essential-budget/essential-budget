import { expect, it } from "vitest";
import {
  localStartupMessage,
  localStartupProgressSchema,
} from "../src/local-startup.js";
import { commonEn, commonEs } from "../src/catalogs.js";

it("accepts only sanitized native stages and maps every stage to both catalogs", () => {
  for (const stage of [
    "waiting",
    "preparing",
    "credentials",
    "initializing",
    "recovering",
    "schema",
    "recovery-required",
    "failed",
  ] as const) {
    expect(localStartupProgressSchema.parse({ stage })).toEqual({ stage });
    const key = localStartupMessage(stage);
    expect(commonEn[key]).toBeTruthy();
    expect(commonEs[key]).toBeTruthy();
  }
  for (const invalid of [
    null,
    {},
    { stage: "ready" },
    { stage: "recovering", output: "private" },
    { stage: 1 },
  ]) {
    expect(localStartupProgressSchema.safeParse(invalid).success).toBe(false);
  }
});

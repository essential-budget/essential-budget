import { describe, expect, it } from "vitest";
import {
  platformCapabilityNameSchema,
  platformCapabilitiesSchema,
  platformInformationSchema,
  platformCapabilityStateSchema,
} from "../src/platform-capabilities.js";
import { platformError } from "../src/errors.js";

const unavailable = Object.fromEntries(
  platformCapabilityNameSchema.options.map((name) => [
    name,
    { state: "unavailable", reason: "not-implemented" },
  ]),
);
describe("explicit platform capability snapshots", () => {
  it("keeps unimplemented, denied, permission and transient failures distinct", () => {
    const values = [
      { state: "available" },
      ...["not-implemented", "unsupported-runtime", "not-configured"].map(
        (reason) => ({ state: "unavailable", reason }),
      ),
      { state: "permission-required" },
      { state: "denied" },
      { state: "error", error: platformError("retry_later") },
    ];
    for (const value of values)
      expect(platformCapabilityStateSchema.parse(value)).toEqual(value);
    expect(platformCapabilitiesSchema.parse(unavailable)).toEqual(unavailable);
    for (const value of [
      true,
      { state: "available", reason: "not-configured" },
      { state: "unavailable" },
      { state: "error" },
      { state: "denied", message: "private" },
      { state: "error", error: platformError("denied") },
    ])
      expect(platformCapabilityStateSchema.safeParse(value).success).toBe(
        false,
      );
    const missing = { ...unavailable };
    delete missing.data;
    expect(platformCapabilitiesSchema.safeParse(missing).success).toBe(false);
    expect(
      platformCapabilitiesSchema.safeParse({
        ...unavailable,
        unknown: { state: "available" },
      }).success,
    ).toBe(false);
  });
  it("restricts local data to desktop and excludes local paths and identity from diagnostics", () => {
    const web = { runtime: "web", mode: "hosted", capabilities: unavailable };
    expect(platformInformationSchema.parse(web)).toEqual(web);
    for (const operatingSystem of ["macos", "windows", "linux"])
      for (const architecture of ["x64", "arm64"])
        for (const mode of ["local", "hosted"])
          expect(
            platformInformationSchema.safeParse({
              runtime: "desktop",
              mode,
              operatingSystem,
              architecture,
              capabilities: unavailable,
            }).success,
          ).toBe(true);
    for (const value of [
      { ...web, mode: "local" },
      { ...web, dataDirectory: "private" },
      { ...web, machineName: "private" },
      { ...web, runtime: "desktop" },
      {
        ...web,
        runtime: "desktop",
        operatingSystem: "android",
        architecture: "arm64",
      },
      {
        ...web,
        runtime: "desktop",
        operatingSystem: "linux",
        architecture: "x86",
      },
    ])
      expect(platformInformationSchema.safeParse(value).success).toBe(false);
  });
});

import { expect, it } from "vitest";
import {
  licenseInventoryIssues,
  licenseInventorySchema,
  licenseKey,
  lockedLicenseInputs,
  npmLicenseMetadata,
  type LicenseInput,
} from "../policy/licenses.js";

const npm: LicenseInput = {
  ecosystem: "npm",
  name: "fixture",
  version: "1.0.0",
  integrity: "sha512-synthetic",
};
const bun = {
  packages: {
    fixture: ["fixture@1.0.0", "", {}, "sha512-synthetic"],
    local: ["@essential-budget/core@workspace:packages/core"],
  },
};
const crate = {
  name: "fixture",
  version: "1.0.0",
  source: "registry+https://github.com/rust-lang/crates.io-index",
  checksum: "synthetic",
};
const cargo = {
  package: [
    crate,
    { name: "essential-budget-desktop", version: "0.0.0" },
    { name: "essential-budget-native", version: "0.0.0" },
  ],
};
it("enumerates all locked ecosystems, skips own workspaces and merges identical Rust versions", () => {
  expect(lockedLicenseInputs(bun, [cargo, cargo])).toEqual([
    {
      ecosystem: "cargo",
      name: "fixture",
      version: "1.0.0",
      integrity: "sha256-synthetic",
    },
    npm,
  ]);
  expect(licenseKey(npm)).toBe("npm:fixture@1.0.0");
  expect(() =>
    lockedLicenseInputs({ packages: { x: ["broken"] } }, []),
  ).toThrow("Invalid locked npm address");
  expect(() =>
    lockedLicenseInputs(bun, [
      { package: [{ ...crate, source: "git+unreviewed" }] },
    ]),
  ).toThrow("Unreviewed Cargo source");
  expect(() =>
    lockedLicenseInputs(bun, [
      { package: [{ ...crate, checksum: undefined }] },
    ]),
  ).toThrow("Unreviewed Cargo source");
  expect(() =>
    lockedLicenseInputs(bun, [
      { package: [{ name: "foreign-path", version: "1" }] },
    ]),
  ).toThrow("Unreviewed Cargo source");
  expect(() =>
    lockedLicenseInputs(bun, [
      cargo,
      { package: [{ ...crate, checksum: "changed" }] },
    ]),
  ).toThrow("Conflicting package integrity");
  expect(() =>
    lockedLicenseInputs({ packages: { x: ["fixture@1", "", {}, "bad"] } }, []),
  ).toThrow();
});
it("rejects inventory drift, duplicate rows, unreviewed declarations and missing entries", () => {
  const entry = {
    ...npm,
    declaredLicense: "MIT",
    source: "package-manifest" as const,
  };
  const inventory = licenseInventorySchema.parse({
    format: 1,
    entries: [entry],
  });
  expect(licenseInventoryIssues([npm], inventory)).toEqual([]);
  expect(
    licenseInventoryIssues([npm], { ...inventory, entries: [entry, entry] }),
  ).toEqual(["duplicate:npm:fixture@1.0.0"]);
  expect(licenseInventoryIssues([], inventory)).toEqual([
    "stale:npm:fixture@1.0.0",
  ]);
  expect(
    licenseInventoryIssues([npm], {
      ...inventory,
      entries: [{ ...entry, integrity: "changed", declaredLicense: "UNKNOWN" }],
    }),
  ).toEqual(["integrity:npm:fixture@1.0.0", "review:npm:fixture@1.0.0"]);
  expect(licenseInventoryIssues([npm], { ...inventory, entries: [] })).toEqual([
    "missing:npm:fixture@1.0.0",
  ]);
  expect(() =>
    licenseInventorySchema.parse({
      format: 1,
      entries: [{ ...entry, declaredLicense: "" }],
    }),
  ).toThrow();
});
it("validates metadata identity and handles supported declaration shapes without guessing missing licenses", () => {
  const identity = { name: "fixture", version: "1.0.0" };
  expect(npmLicenseMetadata({ ...identity, license: "MIT" }, npm)).toBe("MIT");
  expect(
    npmLicenseMetadata({ ...identity, license: { type: "MIT" } }, npm),
  ).toBe("MIT");
  expect(
    npmLicenseMetadata(
      { ...identity, licenses: [{ type: "MIT" }, { type: "Apache-2.0" }] },
      npm,
    ),
  ).toBe("MIT OR Apache-2.0");
  expect(() => npmLicenseMetadata(identity, npm)).toThrow();
  expect(() =>
    npmLicenseMetadata({ ...identity, name: "other", license: "MIT" }, npm),
  ).toThrow("identity mismatch");
  expect(() =>
    npmLicenseMetadata({ ...identity, version: "2", license: "MIT" }, npm),
  ).toThrow("identity mismatch");
});

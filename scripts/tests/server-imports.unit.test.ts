import { describe, expect, it } from "vitest";
import { serverImportAllowed } from "../policy/server-imports.js";

describe("service implementation import boundary", () => {
  it("permits shared contracts while denying service exports to browser consumers", () => {
    expect(
      serverImportAllowed(
        "apps/web/src/App.tsx",
        "@essential-budget/platform",
        null,
      ),
    ).toBe(true);
    expect(
      serverImportAllowed(
        "packages/ui/src/index.ts",
        "./modal.js",
        "packages/ui/src/modal.js",
      ),
    ).toBe(true);
    for (const file of [
      "apps/web/src/App.tsx",
      "apps/desktop/src/main.ts",
      "packages/ui/src/index.ts",
      "packages/platform/src/index.ts",
      "packages/core/src/files.ts",
    ]) {
      expect(
        serverImportAllowed(
          file,
          "@essential-budget/platform/server/image-validation",
          null,
        ),
      ).toBe(false);
      expect(
        serverImportAllowed(
          file,
          "./server/image-validation.js",
          "packages/platform/src/server/image-validation.js",
        ),
      ).toBe(false);
    }
  });
  it("allows explicit service composition and tests without a reusable public re-export", () => {
    for (const file of [
      "packages/platform/src/server/image-operations.ts",
      "packages/platform/tests/images.integration.test.ts",
      "packages/platform/probes/image-validation.ts",
      "packages/feasibility/src/proof.ts",
      "supabase/functions/files/index.ts",
    ]) {
      expect(
        serverImportAllowed(
          file,
          "../server/image-validation.js",
          "packages/platform/src/server/image-validation.js",
        ),
      ).toBe(true);
    }
    expect(
      serverImportAllowed(
        "apps/web/src/App.tsx",
        "@essential-budget/platform/server",
        null,
      ),
    ).toBe(false);
    expect(
      serverImportAllowed(
        "apps/web/src/App.tsx",
        "@essential-budget/platform/serverish",
        null,
      ),
    ).toBe(true);
  });
});

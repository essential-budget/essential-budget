import { readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";
import { z } from "zod";
const inventory = z
  .record(z.string(), z.object({ kind: z.string() }))
  .parse(
    JSON.parse(
      readFileSync(new URL("./source-inventory.json", import.meta.url), "utf8"),
    ),
  );
const pure = Object.entries(inventory)
  .filter(([, entry]) => entry.kind === "pure")
  .map(([file]) => file);
if (!pure.length) throw new Error("Pure coverage inventory must not be empty");
export default defineConfig({
  test: {
    include: [
      "packages/*/tests/**/*.unit.test.ts",
      "scripts/tests/**/*.unit.test.ts",
      "apps/*/tests/**/*.unit.test.ts",
    ],
    coverage: {
      provider: "v8",
      include: pure,
      exclude: [],
      reporter: ["text", "json-summary"],
      thresholds: {
        perFile: true,
        statements: 100,
        branches: 100,
        functions: 100,
        lines: 100,
      },
    },
  },
});

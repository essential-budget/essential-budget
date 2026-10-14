import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.unit.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/disposable-database.ts"],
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

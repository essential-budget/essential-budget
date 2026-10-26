import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

it("rejects incomplete command observations through the real controller boundary", () => {
  const result = spawnSync(
    process.platform === "win32" ? "python" : "python3",
    ["scripts/check-cloud-list-controls.py"],
    {
      cwd: fileURLToPath(new URL("../../../", import.meta.url)),
      encoding: "utf8",
      timeout: 30_000,
    },
  );
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr).toBe(0);
  expect(result.stderr).toContain("Ran 6 tests");
  expect(result.stderr).toMatch(/\nOK\s*$/);
});

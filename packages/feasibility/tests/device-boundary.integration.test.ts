import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

describe("resource probe process boundaries", () => {
  it.each([
    ["device-streaming.py", "--cloud-hosted"],
    ["hosted-resources.py", "--hosted"],
  ])("refuses %s before reading credentials without opt-in", (file, flag) => {
    const input = "synthetic-sensitive-input-must-not-be-echoed";
    const runner = fileURLToPath(new URL(`../probes/${file}`, import.meta.url));
    const result = spawnSync("python3", [runner], {
      input,
      encoding: "utf8",
      timeout: 10000,
    });
    expect(result.status).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain(flag);
    expect(result.stderr).not.toContain(input);
  });
  it("rejects an invalid session observation through the actual guard boundary", () => {
    const guard = fileURLToPath(new URL("../device-guard.ts", import.meta.url));
    const input = "synthetic-sensitive-invalid-input";
    const result = spawnSync("bun", [guard], {
      input,
      encoding: "utf8",
      timeout: 10000,
    });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).not.toContain(input);
    expect(result.stderr).toContain("operation refused");
  });
});

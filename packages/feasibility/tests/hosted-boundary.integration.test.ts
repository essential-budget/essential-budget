import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const guard = fileURLToPath(new URL("../hosted-guard.ts", import.meta.url));
const runner = fileURLToPath(
  new URL("../probes/hosted-provisioning.py", import.meta.url),
);

describe("hosted proof process boundaries", () => {
  it.each([
    [JSON.stringify({ kind: "free", observation: { plan: "free" } }), 0],
    [JSON.stringify({ kind: "free", observation: { plan: "pro" } }), 1],
    [JSON.stringify({ kind: "free", observation: {} }), 1],
    [JSON.stringify({ kind: "unknown" }), 1],
    ["malformed-fixture-input", 1],
  ])("enforces free-plan input through the actual CLI", (input, status) => {
    const result = spawnSync("bun", [guard], {
      input,
      encoding: "utf8",
      timeout: 10000,
    });
    expect(result.status).toBe(status);
    expect(result.stdout + result.stderr).not.toContain(input);
  });

  it("refuses to load credentials or provision without explicit opt-in", () => {
    const input = "synthetic-sensitive-input-must-not-be-echoed";
    const result = spawnSync("python3", [runner], {
      input,
      encoding: "utf8",
      timeout: 10000,
    });
    expect(result.status).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("--allow-hosted-provisioning");
    expect(result.stderr).not.toContain(input);
  });
});

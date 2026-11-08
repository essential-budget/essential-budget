import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const python = process.platform === "win32" ? "python" : "python3";
for (const args of [
  ["scripts/check-windows-ownership-controls.py"],
  ["scripts/check-windows-ownership.py", ...process.argv.slice(2)],
]) {
  const result = spawnSync(python, args, { cwd: root, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

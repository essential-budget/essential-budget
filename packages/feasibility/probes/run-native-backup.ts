import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// The pinned Windows distribution exposes python.exe, without a python3 alias.
const result = spawnSync(
  process.platform === "win32" ? "python" : "python3",
  [fileURLToPath(new URL("./native-backup.py", import.meta.url))],
  { stdio: "inherit", timeout: 600_000 },
);
if (result.error)
  console.error("The physical recovery process could not complete.");
process.exit(result.status ?? 1);

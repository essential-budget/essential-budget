import {
  openSync,
  closeSync,
  readFileSync,
  writeFileSync,
  renameSync,
  unlinkSync,
  mkdirSync,
} from "node:fs";
import { advanceVersion } from "./policy/version.js";
import { z } from "zod";

mkdirSync(".local", { recursive: true });
const lock = openSync(".local/frontend-version.lock", "wx", 0o600);
try {
  const current: unknown = JSON.parse(
    readFileSync("apps/web/version.json", "utf8"),
  );
  const { version } = z.object({ version: z.string() }).parse(current);
  const next = advanceVersion(version);
  writeFileSync(
    "apps/web/version.json.tmp",
    JSON.stringify({ version: next }, null, 2) + "\n",
  );
  renameSync("apps/web/version.json.tmp", "apps/web/version.json");
  console.log("Frontend version:", next);
} finally {
  closeSync(lock);
  unlinkSync(".local/frontend-version.lock");
}

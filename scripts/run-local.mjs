import { spawnSync } from "node:child_process";

const tasks = process.argv.slice(2);
if (!tasks.length) throw new Error("Local task names required");
const preload = new URL("./no-network.mjs", import.meta.url).href;
const result = spawnSync(
  "bun",
  ["x", "--no-install", "turbo", "run", ...tasks, "--cache=local:rw"],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      NODE_OPTIONS: `--import=${JSON.stringify(preload)}`,
      TURBO_TELEMETRY_DISABLED: "1",
      DO_NOT_TRACK: "1",
    },
  },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;

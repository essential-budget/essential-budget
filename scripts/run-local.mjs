import { spawnSync } from "node:child_process";

const argv = process.argv.slice(2);
// Arguments after `--` belong to the tasks, so turbo's own flags go before it.
const split = argv.indexOf("--");
const tasks = split < 0 ? argv : argv.slice(0, split);
const passed = split < 0 ? [] : argv.slice(split);
if (!tasks.length) throw new Error("Local task names required");
const preload = new URL("./no-network.mjs", import.meta.url).href;
const result = spawnSync(
  "bun",
  [
    "x",
    "--no-install",
    "turbo",
    "run",
    ...tasks,
    "--cache=local:rw",
    ...passed,
  ],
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

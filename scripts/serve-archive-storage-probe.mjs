import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const result = spawnSync(
  "bun",
  [
    "build",
    "packages/platform/probes/archive-storage.main.ts",
    "packages/platform/probes/archive-storage.worker.ts",
    "packages/platform/probes/personal-export.worker.ts",
    "packages/platform/probes/budget-export.worker.ts",
    "--target=browser",
    "--outdir=.local/archive-storage-probe",
  ],
  { cwd: root, stdio: "inherit" },
);
if (result.error || result.status !== 0)
  throw new Error("Browser storage fixture build failed");
const files = new Map(
  [
    "archive-storage.main.js",
    "archive-storage.worker.js",
    "personal-export.worker.js",
    "budget-export.worker.js",
  ].map((name) => [
    "/" + name,
    readFileSync(
      new URL("../.local/archive-storage-probe/" + name, import.meta.url),
    ),
  ]),
);
const server = createServer((request, response) => {
  response.setHeader("Cache-Control", "no-store");
  if (request.method !== "GET") {
    response.writeHead(405);
    response.end();
    return;
  }
  if (request.url === "/") {
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    response.end(
      '<!doctype html><title>Archive storage fixture</title><link rel="icon" href="data:,"><script type="module" src="/archive-storage.main.js"></script>',
    );
    return;
  }
  const file = files.get(request.url ?? "");
  response.writeHead(file ? 200 : 404, {
    "Content-Type": "text/javascript; charset=utf-8",
  });
  response.end(file);
});
server.listen(18477, "127.0.0.1");
for (const signal of ["SIGTERM", "SIGINT"])
  process.once(signal, () => server.close());

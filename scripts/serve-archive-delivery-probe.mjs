import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadImageValidatorResource } from "../packages/platform/probes/image-validator-resource.mjs";
const result = spawnSync(
  "bun",
  [
    "build",
    ...["main", "worker", "sw"].map(
      (kind) => `packages/platform/probes/archive-delivery.${kind}.ts`,
    ),
    "packages/platform/probes/portable-recovery.worker.ts",
    "--target=browser",
    "--outdir=.local/archive-delivery-probe",
  ],
  { cwd: fileURLToPath(new URL("../", import.meta.url)), stdio: "inherit" },
);
if (result.error || result.status !== 0)
  throw new Error("Download fixture build failed");
const files = new Map(
  ["main", "worker", "sw"].map((kind) => {
    const name = `archive-delivery.${kind}.js`;
    return [
      "/" + name,
      readFileSync(
        new URL("../.local/archive-delivery-probe/" + name, import.meta.url),
      ),
    ];
  }),
);
files.set("/image-validator.wasm", loadImageValidatorResource());
files.set("/sw.js", files.get("/archive-delivery.sw.js"));
const assets = new URL("../apps/web/dist/assets/", import.meta.url);
const built = readdirSync(assets);
const productionWorkers = built.filter((name) =>
  /^portable-recovery\.worker-[\w-]+\.js$/.test(name),
);
const decoders = built.filter((name) => /^magick-[\w-]+\.wasm$/.test(name));
const reportWorkers = built.filter((name) =>
  /^report-export\.worker-[\w-]+\.js$/.test(name),
);
if (reportWorkers.length !== 1)
  throw new Error("Build the production report runtime before native checks");
files.set(
  "/production-report-export.worker.js",
  readFileSync(new URL(reportWorkers[0], assets)),
);
if (productionWorkers.length !== 1 || decoders.length !== 1)
  throw new Error("Build the production recovery runtime before native checks");
files.set(
  "/production-recovery.worker.js",
  readFileSync(new URL(productionWorkers[0], assets)),
);
files.set("/assets/" + decoders[0], readFileSync(new URL(decoders[0], assets)));
files.set(
  "/portable-recovery.worker.js",
  readFileSync(
    new URL(
      "../.local/archive-delivery-probe/portable-recovery.worker.js",
      import.meta.url,
    ),
  ),
);
const server = createServer((request, response) => {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'",
  );
  if (request.method !== "GET") {
    response.writeHead(405);
    response.end();
    return;
  }
  if (request.url === "/empty") {
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    response.end(
      '<!doctype html><title>Empty isolated origin</title><link rel="icon" href="data:,">',
    );
    return;
  }
  if (request.url === "/") {
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    response.end(
      '<!doctype html><title>Encrypted download fixture</title><link rel="icon" href="data:,"><a id="download">Save fixture</a><input id="saved" type="file"><script type="module" src="/archive-delivery.main.js"></script>',
    );
    return;
  }
  const file = files.get(request.url ?? "");
  response.writeHead(file ? 200 : 404, {
    "Content-Type": request.url?.endsWith(".wasm")
      ? "application/wasm"
      : "text/javascript; charset=utf-8",
  });
  response.end(file);
});
server.listen(18478, "127.0.0.1");
for (const signal of ["SIGTERM", "SIGINT"])
  process.once(signal, () => server.close());

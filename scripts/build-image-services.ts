import { createHostedFunctionRuntimeBuild } from "../packages/core/src/hosted-function-runtime.js";
import {
  readFileSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  readdirSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  hostedFunctionCatalog,
  requireHostedFunctionConfiguration,
  requireHostedFunctionEntrypoints,
} from "../packages/core/src/hosted-function-artifacts.js";
declare const Bun: { TOML: { parse(input: string): unknown } };

const root = fileURLToPath(new URL("..", import.meta.url));
const manifest = z
  .object({ dependencies: z.record(z.string(), z.string()) })
  .parse(
    JSON.parse(
      readFileSync(join(root, "packages/platform/package.json"), "utf8"),
    ),
  );
const versionSchema = z.string().regex(/^\d+\.\d+\.\d+$/);
const version = versionSchema.parse(
  manifest.dependencies["@imagemagick/magick-wasm"],
);
const mailVersion = versionSchema.parse(manifest.dependencies.nodemailer);
requireHostedFunctionConfiguration(
  Bun.TOML.parse(readFileSync(join(root, "supabase/config.toml"), "utf8")),
);
requireHostedFunctionEntrypoints(
  readdirSync(join(root, "packages/platform/src/server/edge")).filter((name) =>
    name.endsWith(".ts"),
  ),
);
const directory = join(root, "packages/platform/edge/dist");
const sources: Record<string, string> = {};
for (const { service: name } of hostedFunctionCatalog) {
  const build = spawnSync(
    "bun",
    [
      "build",
      `packages/platform/src/server/edge/${name}.ts`,
      "--target",
      "browser",
      "--external",
      "@imagemagick/magick-wasm",
      "--external",
      "node:*",
      "--external",
      "nodemailer",
    ],
    { cwd: root, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 },
  );
  if (build.error) throw build.error;
  if (build.status !== 0) throw new Error("Hosted service bundle failed");
  const source = build.stdout
    .replaceAll('"nodemailer"', `"npm:nodemailer@${mailVersion}"`)
    .replaceAll(
      '"@imagemagick/magick-wasm"',
      `"npm:@imagemagick/magick-wasm@${version}"`,
    )
    .replaceAll(
      '"@imagemagick/magick-wasm/magick.wasm"',
      `"npm:@imagemagick/magick-wasm@${version}/magick.wasm"`,
    );
  if (
    (name === "images" ||
      name === "job-dispatch" ||
      name === "restore-image") &&
    !source.includes(`npm:@imagemagick/magick-wasm@${version}/magick.wasm`)
  )
    throw new Error("Missing trusted decoder resource");
  sources[name] = source;
}
const runtime = createHostedFunctionRuntimeBuild(sources, (text) =>
  createHash("sha256").update(text).digest("hex"),
);
const artifacts = runtime.binding.manifest;
rmSync(directory, { recursive: true, force: true });
mkdirSync(directory, { recursive: true });
for (const { service } of artifacts.functions) {
  writeFileSync(join(directory, `${service}.js`), runtime.sources[service]);
  console.log(`Built hosted service: ${service}`);
}
writeFileSync(
  join(directory, "function-artifacts.json"),
  JSON.stringify(artifacts, null, 2) + "\n",
);
writeFileSync(
  join(directory, "function-runtime.json"),
  JSON.stringify(runtime.binding, null, 2) + "\n",
);
console.log(
  `Verified complete hosted function set: ${artifacts.functions.length}`,
);

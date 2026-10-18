import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const manifest = JSON.parse(
  readFileSync("packages/platform/package.json", "utf8"),
);
const version = manifest.dependencies["@imagemagick/magick-wasm"];
if (!/^\d+\.\d+\.\d+$/.test(version))
  throw new Error("Pinned decoder required");
const build = spawnSync(
  "bun",
  [
    "build",
    "packages/platform/probes/image-validation.ts",
    "--target",
    "browser",
    "--external",
    "@imagemagick/magick-wasm",
  ],
  { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 },
);
if (build.error) throw build.error;
if (build.status !== 0) throw new Error("Image probe bundle failed");
const source = build.stdout
  .replaceAll(
    '"@imagemagick/magick-wasm"',
    `"npm:@imagemagick/magick-wasm@${version}"`,
  )
  .replaceAll(
    '"@imagemagick/magick-wasm/magick.wasm"',
    `"npm:@imagemagick/magick-wasm@${version}/magick.wasm"`,
  );
if (!source.includes(`npm:@imagemagick/magick-wasm@${version}/magick.wasm`))
  throw new Error("Missing bundled decoder input");
const directory = "packages/platform/probes/dist";
mkdirSync(directory, { recursive: true });
writeFileSync(`${directory}/image-validation.js`, source);
console.log("Built image runtime probe with pinned decoder imports");

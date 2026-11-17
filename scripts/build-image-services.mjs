import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
const manifest = JSON.parse(
  readFileSync(join(root, "packages/platform/package.json"), "utf8"),
);
const version = manifest.dependencies["@imagemagick/magick-wasm"];
const mailVersion = manifest.dependencies.nodemailer;
if (!/^\d+\.\d+\.\d+$/.test(version) || !/^\d+\.\d+\.\d+$/.test(mailVersion))
  throw new Error("Pinned hosted dependencies required");
const directory = join(root, "packages/platform/edge/dist");
mkdirSync(directory, { recursive: true });
for (const name of [
  "images",
  "image-cleanup",
  "job-dispatch",
  "backup-download",
  "restore-image",
  "instance-admission",
  "instance-invitation-email",
  "instance-email-configuration",
  "instance-member-reset",
  "instance-owner-recovery",
]) {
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
  writeFileSync(join(directory, `${name}.js`), source);
  console.log(`Built hosted service: ${name}`);
}

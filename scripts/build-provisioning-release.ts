import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { hostedFunctionCatalog } from "../packages/core/src/hosted-function-artifacts.js";
import {
  createProvisioningRelease,
  requireProvisioningRelease,
} from "../packages/core/src/hosted-provisioning-release.js";
import { readMigrations } from "./database-inputs.js";

// Runs after the Edge build: packages the sealed function set and the migrations into one
// release-owned record whose build ID is derived from its content, then verifies what it wrote.
const root = fileURLToPath(new URL("..", import.meta.url));
const directory = join(root, "packages/platform/edge/dist");
const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");
const runtime: unknown = JSON.parse(
  readFileSync(join(directory, "function-runtime.json"), "utf8"),
);
const sources = Object.fromEntries(
  hostedFunctionCatalog.map(({ service }) => [
    service,
    readFileSync(join(directory, `${service}.js`), "utf8"),
  ]),
);
const release = createProvisioningRelease(
  { migrations: readMigrations(root), functions: { runtime, sources } },
  sha256,
);
// Written beside its final name and renamed only once the written bytes verify.
const path = join(directory, "provisioning-release.json"),
  pending = `${path}.pending`;
writeFileSync(pending, JSON.stringify(release) + "\n");
const written = requireProvisioningRelease(
  JSON.parse(readFileSync(pending, "utf8")),
  sha256,
);
renameSync(pending, path);
console.log(
  `Verified provisioning release ${written.buildId}: ${written.migrations.manifest.migrations.length} migrations, ${written.functions.manifest.functions.length} functions`,
);

import { readFileSync, readdirSync, existsSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { z } from "zod";
import {
  licenseInventorySchema,
  licenseInventoryIssues,
  licenseKey,
  npmLicenseMetadata,
} from "./policy/licenses.js";
import { readLicenseInputs } from "./license-inputs.js";

const online = process.argv.slice(2).includes("--online");
const expected = readLicenseInputs();
const previous = new Map(
  (existsSync("third-party-licenses.json")
    ? licenseInventorySchema.parse(
        JSON.parse(readFileSync("third-party-licenses.json", "utf8")),
      ).entries
    : []
  ).map((entry) => [licenseKey(entry), entry]),
);
const installed = new Map<string, unknown>();
for (const directory of readdirSync("node_modules/.bun")) {
  const root = `node_modules/.bun/${directory}/node_modules`;
  if (!existsSync(root)) continue;
  for (const child of readdirSync(root)) {
    const paths = child.startsWith("@")
      ? readdirSync(`${root}/${child}`).map(
          (name) => `${root}/${child}/${name}/package.json`,
        )
      : [`${root}/${child}/package.json`];
    for (const path of paths)
      if (existsSync(path)) {
        const value: unknown = JSON.parse(readFileSync(path, "utf8"));
        const identity = z
          .object({ name: z.string(), version: z.string() })
          .parse(value);
        installed.set(`npm:${identity.name}@${identity.version}`, value);
      }
  }
}
const cargo = z
  .array(
    z.object({
      name: z.string(),
      version: z.string(),
      declaredLicense: z.string(),
      checksum: z.string(),
    }),
  )
  .parse(
    JSON.parse(
      execFileSync("python3", ["scripts/read-cargo-licenses.py"], {
        encoding: "utf8",
        maxBuffer: 8 * 1024 * 1024,
      }),
    ),
  );
const entries: z.infer<typeof licenseInventorySchema>["entries"] = [];
for (const input of expected) {
  const key = licenseKey(input);
  if (input.ecosystem === "cargo") {
    const cached = cargo.find(
      (entry) =>
        entry.name === input.name &&
        entry.version === input.version &&
        `sha256-${entry.checksum}` === input.integrity,
    );
    if (cached)
      entries.push({
        ...input,
        declaredLicense: cached.declaredLicense,
        source: "cargo-manifest",
      });
    else {
      if (!online)
        throw new Error(
          `Optional crate metadata requires explicit --online refresh: ${key}`,
        );
      const response = await fetch(
        `https://crates.io/api/v1/crates/${encodeURIComponent(input.name)}/${encodeURIComponent(input.version)}`,
        {
          redirect: "error",
          signal: AbortSignal.timeout(15_000),
          headers: { "User-Agent": "Essential-Budget-license-inventory" },
        },
      );
      if (!response.ok)
        throw new Error(
          `Crate metadata unavailable for ${key}: HTTP ${response.status}`,
        );
      const result = z
        .object({
          version: z.object({
            crate: z.string(),
            num: z.string(),
            checksum: z.string(),
            license: z.string(),
          }),
        })
        .parse(await response.json()).version;
      if (
        result.crate !== input.name ||
        result.num !== input.version ||
        `sha256-${result.checksum}` !== input.integrity
      )
        throw new Error("Crate metadata identity mismatch");
      entries.push({
        ...input,
        declaredLicense: result.license,
        source: "registry-metadata",
      });
    }
    continue;
  }
  let data = installed.get(key);
  let source: "package-manifest" | "registry-metadata" = "package-manifest";
  if (!data) {
    const known = previous.get(key);
    if (known?.integrity === input.integrity) {
      entries.push(known);
      continue;
    }
    if (!online)
      throw new Error(
        `Optional package metadata requires explicit --online refresh: ${key}`,
      );
    const response = await fetch(
      `https://registry.npmjs.org/${encodeURIComponent(input.name)}/${encodeURIComponent(input.version)}`,
      { redirect: "error", signal: AbortSignal.timeout(15_000) },
    );
    if (!response.ok)
      throw new Error(
        `Registry metadata unavailable for ${key}: HTTP ${response.status}`,
      );
    data = await response.json();
    source = "registry-metadata";
  }
  entries.push({
    ...input,
    declaredLicense: npmLicenseMetadata(data, input),
    source,
  });
}
const inventory = licenseInventorySchema.parse({ format: 1, entries });
const issues = licenseInventoryIssues(expected, inventory);
if (issues.length) throw new Error(issues.join("\n"));
writeFileSync(
  "third-party-licenses.json",
  JSON.stringify(inventory, null, 2) + "\n",
);
console.log(
  `Refreshed license declarations for ${entries.length} locked package versions; redistribution review remains separate`,
);

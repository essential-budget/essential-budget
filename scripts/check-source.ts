import { readFileSync } from "node:fs";
import { z } from "zod";
import { sourceFiles } from "./source-files.js";
const entrySchema = z.object({
  kind: z.enum([
    "pure",
    "effect",
    "wiring",
    "component",
    "fixture",
    "test",
    "native-pure",
  ]),
  reason: z.string().min(12),
});
const inventory = z
  .record(z.string(), entrySchema)
  .parse(JSON.parse(readFileSync("source-inventory.json", "utf8")));
const actual = sourceFiles();
const nativePure = new Set<string>();
for (const [root, file] of [
  [
    "packages/native-probe/src-tauri",
    "packages/native-probe/native-source-inventory.json",
  ],
  [
    "apps/desktop/src-tauri/native",
    "apps/desktop/native-source-inventory.json",
  ],
] as const) {
  const native = z
    .object({
      schemaVersion: z.literal(1),
      files: z.record(
        z.string(),
        z.enum(["pure", "unit-test", "fixture", "wiring"]),
      ),
    })
    .parse(JSON.parse(readFileSync(file, "utf8")));
  for (const [name, kind] of Object.entries(native.files)) {
    if (kind !== "pure") continue;
    const path = `${root}/${name}`;
    if (inventory[path]?.kind !== "native-pure")
      throw new Error(`Native pure source classification differs: ${path}`);
    nativePure.add(path);
  }
}
const missing = actual.filter((file) => !(file in inventory));
const stale = Object.keys(inventory).filter((file) => !actual.includes(file));
if (missing.length || stale.length)
  throw new Error(JSON.stringify({ unclassified: missing, stale }));
for (const file of actual) {
  const entry = inventory[file]!;
  if (
    file.startsWith("packages/core/src/") &&
    file !== "packages/core/src/index.ts" &&
    entry.kind !== "pure"
  )
    throw new Error(`Core implementation requires pure coverage: ${file}`);
  if (entry.kind === "native-pure" && !nativePure.has(file))
    throw new Error(`Native coverage owner required: ${file}`);
}
console.log("Classified source files:", actual.length);

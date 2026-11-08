import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, relative } from "node:path";
import { z } from "zod";

const metric = z.object({
  total: z.number(),
  covered: z.number(),
  skipped: z.number(),
  pct: z.number(),
});
const metricsSchema = z.object({
  statements: metric,
  branches: metric,
  functions: metric,
  lines: metric,
});
const summary = z
  .record(z.string(), metricsSchema)
  .parse(JSON.parse(readFileSync("coverage/coverage-summary.json", "utf8")));
const inventory = z
  .record(z.string(), z.object({ kind: z.string() }))
  .parse(JSON.parse(readFileSync("source-inventory.json", "utf8")));
const files: Record<string, z.infer<typeof metricsSchema>> = {};
for (const [name, metrics] of Object.entries(summary)) {
  if (name === "total") continue;
  const portable = relative(process.cwd(), name).replaceAll("\\", "/");
  if (
    isAbsolute(portable) ||
    portable.startsWith("../") ||
    inventory[portable]?.kind !== "pure"
  )
    throw new Error("Coverage contains an unapproved source");
  files[portable] = metrics;
}
if (
  Object.keys(files).length !==
  Object.values(inventory).filter((entry) => entry.kind === "pure").length
)
  throw new Error("Coverage does not match the pure source inventory");
mkdirSync(".reports", { recursive: true });
writeFileSync(
  ".reports/typescript-coverage.json",
  JSON.stringify({ total: summary.total, files }, null, 2) + "\n",
);
console.log(
  "Portable coverage report written for",
  Object.keys(files).length,
  "pure files",
);

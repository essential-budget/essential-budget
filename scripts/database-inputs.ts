import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  migrationManifestSchema,
  verifyMigration,
} from "./policy/migrations.js";

export function readMigrations(root: string) {
  const manifest = migrationManifestSchema.parse(
    JSON.parse(readFileSync(resolve(root, "supabase/migrations.json"), "utf8")),
  );
  const listed = manifest.migrations.map((migration) => migration.file).sort();
  const files = readdirSync(resolve(root, "supabase/migrations"))
    .map((file) => `supabase/migrations/${file}`)
    .sort();
  if (JSON.stringify(listed) !== JSON.stringify(files))
    throw new Error("Unlisted or missing migration file");
  const sources: Record<string, string> = {};
  for (const migration of manifest.migrations) {
    const sql = readFileSync(resolve(root, migration.file), "utf8");
    verifyMigration(migration, sql);
    sources[migration.file] = sql;
  }
  return { manifest, sources };
}

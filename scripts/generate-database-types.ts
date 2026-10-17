import { readFileSync, writeFileSync } from "node:fs";
import { format } from "prettier";
import { DisposableDatabase } from "../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "./database-inputs.js";
import { migrationTransaction } from "./policy/migrations.js";
import { renderDatabaseTypes } from "./policy/database-types.js";

const { manifest, sources } = readMigrations(process.cwd());
const database = await DisposableDatabase.create();
try {
  await database.sql(migrationTransaction(manifest, "local", sources));
  const catalog: unknown = JSON.parse(
    await database.sql(readFileSync("supabase/catalog.sql", "utf8")),
  );
  const output = await format(renderDatabaseTypes(catalog), {
    parser: "typescript",
  });
  writeFileSync("packages/platform/src/database.types.ts", output);
  console.log(
    "Raw database types refreshed from the disposable shared baseline",
  );
} finally {
  await database.dispose();
}

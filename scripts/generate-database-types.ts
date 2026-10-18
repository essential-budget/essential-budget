import { readFileSync, writeFileSync } from "node:fs";
import { format } from "prettier";
import { DisposableDatabase } from "../packages/feasibility/src/disposable-database.js";
import { readMigrations } from "./database-inputs.js";
import { migrationTransaction } from "./policy/migrations.js";
import { renderDatabaseTypes } from "./policy/database-types.js";

const { manifest, sources } = readMigrations(process.cwd());
for (const mode of ["local", "hosted"] as const) {
  const database = await DisposableDatabase.create();
  try {
    if (mode === "hosted")
      await database.sql(
        readFileSync("scripts/tests/hosted-auth-fixture.sql", "utf8"),
      );
    await database.sql(migrationTransaction(manifest, mode, sources));
    const catalog: unknown = JSON.parse(
      await database.sql(readFileSync("supabase/catalog.sql", "utf8")),
    );
    const output = await format(renderDatabaseTypes(catalog), {
      parser: "typescript",
    });
    writeFileSync(
      `packages/platform/src/${mode === "hosted" ? "hosted-" : ""}database.types.ts`,
      output,
    );
    console.log(
      `Raw ${mode} database types refreshed from the disposable catalog`,
    );
  } finally {
    await database.dispose();
  }
}

import { createHash } from "node:crypto";
import {
  type Migration,
  type MigrationTarget,
} from "../../packages/core/src/database-migrations.js";
import {
  migrationStatements,
  verifyMigration as verify,
} from "../../packages/core/src/database-migration-sql.js";
export {
  migrationManifestSchema,
  selectMigrations,
  type Migration,
} from "../../packages/core/src/database-migrations.js";

const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");
export function verifyMigration(migration: Migration, sql: string): void {
  verify(migration, sql, sha256);
}

/** Build-owned SQL and the portable guard implementation serve both migration runtimes. */
export function migrationTransaction(
  input: unknown,
  target: MigrationTarget,
  sources: Readonly<Record<string, string>>,
): string {
  const { prepare, apply } = migrationStatements(
    input,
    target,
    sources,
    sha256,
  );
  return `BEGIN;\n${prepare}${apply}COMMIT;\n`;
}

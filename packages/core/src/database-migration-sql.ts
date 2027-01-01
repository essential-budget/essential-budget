import {
  migrationSchema,
  selectMigrations,
  type Migration,
  type MigrationTarget,
} from "./database-migrations.js";

export const migrationTransactionPreparation = `SET LOCAL standard_conforming_strings = on;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';
SELECT pg_catalog.pg_advisory_xact_lock(736298104171::bigint);
DO $guard$ BEGIN
  IF current_setting('server_version_num')::integer / 10000 <> 17 THEN
    RAISE EXCEPTION 'EB_UNSUPPORTED_DATABASE_MAJOR';
  END IF;
END $guard$;
`;

/**
 * The application tables whose rows block an unbacked migration. The migration guard and the
 * read-only setup diagnosis both select from this one text, so they check the same tables.
 * Seeded currencies and extension-owned tables are not application data.
 */
export const applicationDataTables = `SELECT n.nspname, c.relname FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname <> 'currencies'
        AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.objid = c.oid AND d.classid = 'pg_class'::regclass AND d.deptype = 'e')`;

export function verifyMigration(
  migration: Migration,
  sql: string,
  sha256: (text: string) => string,
): void {
  migrationSchema.parse(migration);
  if (sha256(sql) !== migration.sha256)
    throw new Error("Migration checksum mismatch");
  if (!sql.trim() || sql.includes("\0"))
    throw new Error("Invalid migration text");
}

/** Only checked build-owned SQL enters this transaction; no live connection is opened here. */
export function migrationStatements(
  input: unknown,
  target: MigrationTarget,
  sources: Readonly<Record<string, string>>,
  sha256: (text: string) => string,
) {
  const migrations = selectMigrations(input, target);
  const quote = (value: string) => "'" + value.replaceAll("'", "''") + "'";
  const ids = migrations.map((migration) => quote(migration.id)).join(", ");
  const statements = migrations.map((migration, ordinal) => {
    const sql = sources[migration.file];
    if (sql === undefined) throw new Error("Missing migration source");
    verifyMigration(migration, sql, sha256);
    return `
    SELECT checksum INTO previous_checksum FROM eb_private.schema_migrations WHERE id = ${quote(migration.id)};
    IF FOUND THEN
      IF previous_checksum <> ${quote(migration.sha256)} OR NOT EXISTS (
        SELECT 1 FROM eb_private.schema_migrations WHERE id = ${quote(migration.id)}
        AND ordinal = ${ordinal + 1} AND scope = ${quote(migration.scope)}
      ) THEN RAISE EXCEPTION 'EB_MIGRATION_CHECKSUM_MISMATCH'; END IF;
    ELSE
      FOR application_table IN
        ${applicationDataTables}
      LOOP
        EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I.%I)', application_table.nspname, application_table.relname) INTO has_data;
        IF has_data THEN RAISE EXCEPTION 'EB_MIGRATION_BACKUP_REQUIRED'; END IF;
      END LOOP;
      EXECUTE ${quote(sql)};
      INSERT INTO eb_private.schema_migrations (id, ordinal, scope, checksum)
      VALUES (${quote(migration.id)}, ${ordinal + 1}, ${quote(migration.scope)}, ${quote(migration.sha256)});
    END IF;`;
  });
  const prepare = migrationTransactionPreparation;
  const apply = `CREATE SCHEMA IF NOT EXISTS eb_private;
REVOKE ALL ON SCHEMA eb_private FROM PUBLIC;
CREATE TABLE IF NOT EXISTS eb_private.installation (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  mode text NOT NULL CHECK (mode IN ('local', 'hosted'))
);
CREATE TABLE IF NOT EXISTS eb_private.schema_migrations (
  id text PRIMARY KEY,
  ordinal integer NOT NULL UNIQUE CHECK (ordinal > 0),
  scope text NOT NULL CHECK (scope IN ('shared', 'hosted')),
  checksum text NOT NULL CHECK (checksum ~ '^[a-f0-9]{64}$'),
  applied_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
REVOKE ALL ON ALL TABLES IN SCHEMA eb_private FROM PUBLIC;
INSERT INTO eb_private.installation (mode) VALUES (${quote(target)}) ON CONFLICT DO NOTHING;
DO ${quote(`DECLARE previous_checksum text; has_data boolean; application_table record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM eb_private.installation WHERE mode = ${quote(target)}) THEN
    RAISE EXCEPTION 'EB_MIGRATION_TARGET_MISMATCH';
  END IF;
  IF EXISTS (SELECT 1 FROM eb_private.schema_migrations WHERE id NOT IN (${ids})) THEN
    RAISE EXCEPTION 'EB_MIGRATION_UNKNOWN_HISTORY';
  END IF;
  IF EXISTS (
    SELECT 1 FROM eb_private.schema_migrations
    WHERE id <> (ARRAY[${ids}]::text[])[ordinal]
  ) OR (SELECT count(*) FROM eb_private.schema_migrations) <
    COALESCE((SELECT max(ordinal) FROM eb_private.schema_migrations), 0) THEN
    RAISE EXCEPTION 'EB_MIGRATION_HISTORY_GAP';
  END IF;
  ${statements.join("\n")}
END`)};
`;
  return Object.freeze({ prepare, apply });
}

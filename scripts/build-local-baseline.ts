import { readMigrations } from "./database-inputs.js";
import { migrationTransaction } from "./policy/migrations.js";

// Cargo captures this checked build output. No live database or credential
// source participates, and validation finishes before any SQL is emitted.
const { manifest, sources } = readMigrations(process.cwd());
process.stdout.write(migrationTransaction(manifest, "local", sources));

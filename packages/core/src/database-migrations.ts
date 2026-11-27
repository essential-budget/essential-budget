import { z } from "zod";
import { DomainError } from "./primitives.js";

export const migrationSchema = z.strictObject({
  id: z.string().regex(/^\d{4}_[a-z][a-z0-9_]+$/),
  scope: z.enum(["shared", "hosted"]),
  file: z.string().regex(/^supabase\/migrations\/\d{4}_[a-z][a-z0-9_]+\.sql$/),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
export const migrationManifestSchema = z.strictObject({
  format: z.literal(1),
  postgresMajor: z.literal(17),
  migrations: z.array(migrationSchema).min(1),
});
export type Migration = z.infer<typeof migrationSchema>;
const migrationTargetSchema = z.enum(["local", "hosted"]);
export type MigrationTarget = z.infer<typeof migrationTargetSchema>;

export function selectMigrations(
  input: unknown,
  target: MigrationTarget,
): Migration[] {
  migrationTargetSchema.parse(target);
  const manifest = migrationManifestSchema.parse(input);
  let previous = "";
  for (const migration of manifest.migrations) {
    if (
      migration.id <= previous ||
      migration.file !== `supabase/migrations/${migration.id}.sql`
    )
      throw new Error("Migration identity/order mismatch");
    previous = migration.id;
  }
  const selected = manifest.migrations.filter(
    (migration) => target === "hosted" || migration.scope === "shared",
  );
  if (!selected.some((migration) => migration.scope === "shared"))
    throw new Error("No shared baseline selected");
  return selected;
}

export const migrationLedgerEntrySchema = z.strictObject({
  id: migrationSchema.shape.id,
  ordinal: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  scope: migrationSchema.shape.scope,
  checksum: migrationSchema.shape.sha256,
});
export const migrationLedgerEntriesSchema = z
  .array(migrationLedgerEntrySchema.readonly())
  .readonly();
export type MigrationLedgerEntries = z.infer<
  typeof migrationLedgerEntriesSchema
>;
// The ledger table constrains ordinal, scope and checksum but not the ID text, so a foreign ID must
// be observable as a changed history rather than refused as a malformed reply.
export const observedMigrationLedgerEntriesSchema = z
  .array(
    migrationLedgerEntrySchema.extend({ id: z.string().max(1024) }).readonly(),
  )
  .readonly();
const ledgerSchema = z
  .strictObject({
    postgresMajor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    mode: migrationTargetSchema,
    migrations: migrationLedgerEntriesSchema,
  })
  .readonly();

/**
 * How an applied ledger relates to a build's selection. `prefix` is the only relation this build
 * may continue from. `newer` is this build's complete selection followed by contiguous later
 * entries, the shape a later release leaves; this build cannot verify those entries. Anything else
 * is `changed`: a modified, reordered, gapped or foreign history.
 */
export function compareMigrationLedger(
  selected: readonly Migration[],
  applied: MigrationLedgerEntries,
): "prefix" | "newer" | "changed" {
  let previous = "";
  for (const [index, entry] of applied.entries()) {
    const expected = selected[index];
    if (
      entry.ordinal !== index + 1 ||
      entry.id <= previous ||
      (expected !== undefined &&
        (entry.id !== expected.id ||
          entry.scope !== expected.scope ||
          entry.checksum !== expected.sha256))
    )
      return "changed";
    previous = entry.id;
  }
  return applied.length > selected.length ? "newer" : "prefix";
}

/** Read-only reconciliation is an observation. The write transaction must recheck history and backup requirements. */
export function reconcileMigrationLedger(
  manifestInput: unknown,
  target: MigrationTarget,
  ledgerInput: unknown,
) {
  const selected = selectMigrations(manifestInput, target),
    manifest = migrationManifestSchema.parse(manifestInput),
    ledger = ledgerSchema.safeParse(ledgerInput);
  if (
    !ledger.success ||
    ledger.data.postgresMajor !== manifest.postgresMajor ||
    ledger.data.mode !== target ||
    compareMigrationLedger(selected, ledger.data.migrations) !== "prefix"
  )
    throw new DomainError("capability_unavailable");
  const pending = Object.freeze(
    selected
      .slice(ledger.data.migrations.length)
      .map((migration) => Object.freeze(migration)),
  );
  return Object.freeze({
    status: pending.length === 0 ? ("current" as const) : ("pending" as const),
    appliedCount: ledger.data.migrations.length,
    pending,
  });
}

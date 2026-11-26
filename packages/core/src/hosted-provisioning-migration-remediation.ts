import { z } from "zod";
import { DomainError } from "./primitives.js";
import {
  compareMigrationLedger,
  migrationLedgerEntrySchema,
  migrationManifestSchema,
  selectMigrations,
} from "./database-migrations.js";

// The ledger table constrains ordinal, scope and checksum but not the ID text, so a foreign ID must
// be observable as a changed history rather than refused as a malformed reply.
const observedEntriesSchema = z
  .array(
    migrationLedgerEntrySchema.extend({ id: z.string().max(1024) }).readonly(),
  )
  .readonly();

/**
 * What a read-only diagnosis observed in the selected project: the same state the initial
 * migration guards check. `ledger` is present exactly when both ledger tables exist.
 */
export const provisioningMigrationObservationSchema = z
  .strictObject({
    postgresMajor: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    installationExists: z.boolean(),
    ledgerExists: z.boolean(),
    bridgeExists: z.boolean(),
    applicationData: z.boolean(),
    rowsHidden: z.boolean(),
    ledger: z
      .strictObject({
        installation: z.array(z.enum(["local", "hosted"])).readonly(),
        migrations: observedEntriesSchema,
      })
      .readonly()
      .nullable(),
  })
  .readonly()
  .refine(
    (value) =>
      (value.ledger !== null) ===
      (value.installationExists && value.ledgerExists),
  );
export type ProvisioningMigrationObservation = z.infer<
  typeof provisioningMigrationObservationSchema
>;

/**
 * The one thing a guided setup screen offers. None of them deletes, empties or repairs the
 * project: `choose-another-project` means this project is intact but cannot be set up, and
 * `unavailable` means its setup state was changed by something other than this app.
 */
export const provisioningMigrationRemediationSteps = [
  "continue",
  "retry",
  "update-app",
  "choose-another-project",
  "unavailable",
] as const;
export type ProvisioningMigrationRemediationStep =
  (typeof provisioningMigrationRemediationSteps)[number];

const steps = {
  current: "continue",
  pending: "retry",
  "database-too-new": "update-app",
  "newer-history": "update-app",
  "database-too-old": "choose-another-project",
  "wrong-installation": "choose-another-project",
  "existing-data": "choose-another-project",
  "hidden-data": "choose-another-project",
  "incomplete-installation": "unavailable",
  "changed-history": "unavailable",
  "setup-bridge-missing": "unavailable",
} as const satisfies Record<string, ProvisioningMigrationRemediationStep>;
export type ProvisioningMigrationRemediationReason = keyof typeof steps;

function remediation(reason: ProvisioningMigrationRemediationReason) {
  return Object.freeze({ reason, step: steps[reason] });
}

/**
 * Names the first cause that would refuse this build's initial migration, in the order the
 * coordinator meets it: its preflight reads, then the submitted transaction's guards. `pending` means nothing observed would refuse it: a lock or
 * statement timeout, a lost reply or a failed migration statement leaves no trace to observe, so
 * a screen bounds how often it offers the retry.
 */
export function provisioningMigrationRemediation(
  manifestInput: unknown,
  observationInput: unknown,
) {
  const manifest = migrationManifestSchema.parse(manifestInput),
    selected = selectMigrations(manifest, "hosted"),
    parsed = provisioningMigrationObservationSchema.safeParse(observationInput);
  if (!parsed.success) throw new DomainError("capability_unavailable");
  const observed = parsed.data;
  if (observed.postgresMajor < manifest.postgresMajor)
    return remediation("database-too-old");
  if (observed.postgresMajor > manifest.postgresMajor)
    return remediation("database-too-new");
  if (observed.installationExists !== observed.ledgerExists)
    return remediation("incomplete-installation");
  if (observed.ledger !== null) {
    const [mode, ...others] = observed.ledger.installation;
    if (mode === undefined || others.length > 0)
      return remediation("incomplete-installation");
    if (mode !== "hosted") return remediation("wrong-installation");
    const relation = compareMigrationLedger(
      selected,
      observed.ledger.migrations,
    );
    if (relation === "changed") return remediation("changed-history");
    if (relation === "newer") return remediation("newer-history");
    if (observed.ledger.migrations.length === selected.length)
      return remediation("current");
  }
  if (!observed.bridgeExists) return remediation("setup-bridge-missing");
  if (observed.applicationData) return remediation("existing-data");
  // The submitting role may see rows the diagnosing role cannot, so data cannot be ruled out.
  if (observed.rowsHidden) return remediation("hidden-data");
  return remediation("pending");
}
export type ProvisioningMigrationRemediation = ReturnType<
  typeof provisioningMigrationRemediation
>;

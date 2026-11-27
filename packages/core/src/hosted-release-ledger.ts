import { z } from "zod";
import { DomainError } from "./primitives.js";
import {
  compareMigrationLedger,
  migrationManifestSchema,
  observedMigrationLedgerEntriesSchema,
  selectMigrations,
} from "./database-migrations.js";

const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const countSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const buildSchema = z.strictObject({
  buildId: digestSchema,
  migrations: z.unknown(),
  fingerprint: digestSchema,
});

/** One row of `eb_private.release_ledger`: a release this group ran, in the order it ran them. */
export const hostedReleaseEntrySchema = z
  .strictObject({
    ordinal: countSchema,
    buildId: digestSchema,
    migrationCount: countSchema,
    functionFingerprint: digestSchema,
  })
  .readonly();
export type HostedReleaseEntry = z.infer<typeof hostedReleaseEntrySchema>;

/** The migration that creates the ledger: a history containing it must have the table. */
export const hostedReleaseLedgerMigration = "0203_release_ledger";

/**
 * What a read-only observation saw. `releases` is null when the ledger table does not exist, and
 * `originBuildId` is null when the project has no claimed setup origin. The origin's text is not
 * constrained by its table, so any text is accepted here and refused by the digest check below.
 */
export const hostedReleaseObservationSchema = z
  .strictObject({
    postgresMajor: countSchema,
    installation: z.array(z.enum(["local", "hosted"])).readonly(),
    migrations: observedMigrationLedgerEntriesSchema,
    originBuildId: z.string().nullable(),
    releases: z.array(hostedReleaseEntrySchema).readonly().nullable(),
  })
  .readonly();
export type HostedReleaseObservation = z.infer<
  typeof hostedReleaseObservationSchema
>;

export const hostedReleaseUnknownReasons = [
  "database-major",
  "wrong-installation",
  "incomplete-setup",
  "changed-history",
  "changed-releases",
  "no-release",
  "inconsistent",
  "indistinct-build",
] as const;
export type HostedReleaseUnknownReason =
  (typeof hostedReleaseUnknownReasons)[number];

/** The release a group runs. An inferred one comes from the setup origin and has no fingerprint. */
export type HostedActiveRelease = Readonly<{
  basis: "recorded" | "inferred";
  buildId: string;
  migrationCount: number;
  functionFingerprint: string | null;
}>;

function parseBuild(input: unknown) {
  const build = buildSchema.parse(input),
    manifest = migrationManifestSchema.parse(build.migrations);
  return {
    build,
    manifest,
    selected: selectMigrations(manifest, "hosted"),
  };
}

/** The first ledger row this build records once its setup is proven. */
export function hostedReleaseRecordEntry(buildInput: unknown) {
  const { build, selected } = parseBuild(buildInput);
  return hostedReleaseEntrySchema.parse({
    ordinal: 1,
    buildId: build.buildId,
    migrationCount: selected.length,
    functionFingerprint: build.fingerprint,
  });
}

function result(
  status: "current" | "older" | "newer" | "unknown",
  reason: HostedReleaseUnknownReason | null,
  active: HostedActiveRelease | null,
) {
  return Object.freeze({ status, reason, active });
}
function unknown(
  reason: HostedReleaseUnknownReason,
  active: HostedActiveRelease | null = null,
) {
  return result("unknown", reason, active);
}

/**
 * Classifies an observed group against this build. This is an observation, not authority: a
 * later write must recheck what it relies on under the migration lock.
 *
 * A group without the ledger table is inferred to run its creation build. That holds because a
 * release that predates the ledger cannot migrate or stage for a group it did not create (the
 * creation-build binding), so nothing can have moved such a group off its creation build. A group
 * with the table but no row was set up by a ledger-era build that never reached its last step, so
 * its setup is incomplete, not a known release. The first upgrade (13.1) must create the table and
 * write the inferred row in one transaction to keep that distinction.
 *
 * `older` and `newer` order migration histories only: they do not show that the function set is
 * older or newer, and they authorize nothing. Two different builds with the same migrations cannot
 * be ordered at all without compatibility metadata, so that case is unknown.
 */
export function classifyHostedRelease(
  buildInput: unknown,
  observationInput: unknown,
) {
  const { build, manifest, selected } = parseBuild(buildInput),
    parsed = hostedReleaseObservationSchema.safeParse(observationInput);
  if (!parsed.success) throw new DomainError("capability_unavailable");
  const observed = parsed.data;
  if (observed.postgresMajor !== manifest.postgresMajor)
    return unknown("database-major");
  if (
    observed.installation.length !== 1 ||
    observed.installation[0] !== "hosted"
  )
    return unknown("wrong-installation");
  if (observed.migrations.length === 0) return unknown("incomplete-setup");
  const relation = compareMigrationLedger(selected, observed.migrations);
  if (relation === "changed") return unknown("changed-history");
  const releases = observed.releases ?? [];
  if (
    releases.some(
      (entry, index) =>
        entry.ordinal !== index + 1 ||
        entry.migrationCount < (releases[index - 1]?.migrationCount ?? 0),
    ) ||
    // The first row is the creation build, recorded by setup or inferred from the origin.
    (releases.length > 0 && releases[0]!.buildId !== observed.originBuildId) ||
    (observed.releases === null &&
      observed.migrations.some(
        (entry) => entry.id === hostedReleaseLedgerMigration,
      ))
  )
    return unknown("changed-releases");
  if (observed.releases !== null && releases.length === 0)
    return unknown("incomplete-setup");
  const last = releases.at(-1);
  let active: HostedActiveRelease;
  if (last !== undefined)
    active = Object.freeze({
      basis: "recorded" as const,
      buildId: last.buildId,
      migrationCount: last.migrationCount,
      functionFingerprint: last.functionFingerprint,
    });
  else if (digestSchema.safeParse(observed.originBuildId).success)
    active = Object.freeze({
      basis: "inferred" as const,
      buildId: observed.originBuildId!,
      migrationCount: observed.migrations.length,
      functionFingerprint: null,
    });
  else return unknown("no-release");
  if (active.migrationCount !== observed.migrations.length)
    return unknown("inconsistent", active);
  if (active.buildId === build.buildId) {
    // This build's own release must have exactly this build's migrations and, when recorded,
    // this build's functions.
    if (
      relation === "prefix" &&
      observed.migrations.length === selected.length &&
      (active.functionFingerprint === null ||
        active.functionFingerprint === build.fingerprint)
    )
      return result("current", null, active);
    return unknown("inconsistent", active);
  }
  if (relation === "newer") return result("newer", null, active);
  if (observed.migrations.length < selected.length)
    return result("older", null, active);
  return unknown("indistinct-build", active);
}
export type HostedReleaseClassification = ReturnType<
  typeof classifyHostedRelease
>;

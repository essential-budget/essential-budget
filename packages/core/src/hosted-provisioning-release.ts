import { z } from "zod";
import { DomainError } from "./primitives.js";
import {
  migrationManifestSchema,
  selectMigrations,
} from "./database-migrations.js";
import { verifyMigration } from "./database-migration-sql.js";
import {
  hostedFunctionCatalog,
  hostedFunctionManifestSchema,
  verifyHostedFunctionManifest,
} from "./hosted-function-artifacts.js";
import {
  createHostedFunctionRuntimeBuild,
  hostedFunctionRuntimeBindingSchema,
  hostedFunctionRuntimePlaceholder,
} from "./hosted-function-runtime.js";

const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const sourcesSchema = z.record(z.string(), z.string());
const inputSchema = z.strictObject({
  migrations: z.strictObject({ manifest: z.unknown(), sources: sourcesSchema }),
  functions: z.strictObject({ runtime: z.unknown(), sources: sourcesSchema }),
});
const releaseSchema = z.strictObject({
  format: z.literal(1),
  buildId: digestSchema,
  migrations: z.strictObject({ manifest: z.unknown(), sources: sourcesSchema }),
  functions: z.strictObject({
    manifest: z.unknown(),
    sources: sourcesSchema,
    runtime: z.unknown(),
  }),
});
// Separates this digest from every other SHA-256 the build computes over similar text.
const identityPrefix = "essential-budget provisioning release 1\n";

function sameKeys(sources: Record<string, string>, expected: string[]) {
  const actual = Object.keys(sources).sort();
  return (
    actual.length === expected.length &&
    [...expected].sort().every((key, index) => key === actual[index])
  );
}

function build(input: unknown, sha256: (text: string) => string) {
  const parsed = inputSchema.parse(input),
    manifest = migrationManifestSchema.parse(parsed.migrations.manifest),
    binding = hostedFunctionRuntimeBindingSchema.parse(
      parsed.functions.runtime,
    );
  // Hosted selection includes every migration and checks identity, order and file names.
  selectMigrations(manifest, "hosted");
  const migrationSources = parsed.migrations.sources,
    functionSources = parsed.functions.sources;
  // Function sources are matched to the catalog by verifyHostedFunctionManifest below.
  if (
    !sameKeys(
      migrationSources,
      manifest.migrations.map((migration) => migration.file),
    )
  )
    throw new Error("Release sources do not match their manifest");
  for (const migration of manifest.migrations)
    verifyMigration(migration, migrationSources[migration.file]!, sha256);
  verifyHostedFunctionManifest(binding.manifest, functionSources, sha256);
  // The fingerprint must be the one these sources were sealed with: unseal each source and seal it
  // again with the build's own function. Otherwise deployed code reports a fingerprint the runtime
  // reader never expects.
  const resealed = createHostedFunctionRuntimeBuild(
    Object.fromEntries(
      hostedFunctionCatalog.map(({ service }) => {
        // Exactly once: an unsealed set with a fingerprint computed in advance has none.
        const parts = functionSources[service]!.split(binding.fingerprint);
        if (parts.length !== 2)
          throw new Error("Function source is not sealed");
        return [service, parts.join(hostedFunctionRuntimePlaceholder)];
      }),
    ),
    sha256,
  );
  // The source held the fingerprint once and, since resealing refuses a second placeholder, no
  // placeholder, so a matching fingerprint also means each resealed source is the source given.
  if (resealed.binding.fingerprint !== binding.fingerprint)
    throw new Error("Function sources were not sealed with this fingerprint");
  // Every source byte is bound through these checksums, and each service's deploy settings come
  // from the catalog, so the identity names exactly one release.
  const artifacts = hostedFunctionCatalog.map(
      ({ service, slug, verifyJwt }) => {
        const entry = binding.manifest.functions.find(
          (value) => value.service === service,
        )!;
        return [
          service,
          slug,
          verifyJwt,
          entry.sha256,
          entry.byteSize,
        ] as const;
      },
    ),
    identity = JSON.stringify({
      postgresMajor: manifest.postgresMajor,
      migrations: manifest.migrations.map((migration) => [
        migration.id,
        migration.scope,
        migration.file,
        migration.sha256,
      ]),
      fingerprint: binding.fingerprint,
      functions: artifacts,
    }),
    buildId = digestSchema.parse(sha256(identityPrefix + identity)),
    functionManifest = hostedFunctionManifestSchema.parse({
      format: 1,
      functions: artifacts.map(([service, , , digest, byteSize]) => ({
        service,
        sha256: digest,
        byteSize,
      })),
    }),
    runtime = hostedFunctionRuntimeBindingSchema.parse({
      format: 1,
      fingerprint: binding.fingerprint,
      manifest: functionManifest,
    });
  return Object.freeze({
    format: 1 as const,
    buildId,
    migrations: Object.freeze({
      manifest,
      // Stored in manifest and catalog order, so the written bytes do not depend on input order.
      sources: Object.freeze(
        Object.fromEntries(
          manifest.migrations.map(({ file }) => [
            file,
            migrationSources[file]!,
          ]),
        ),
      ),
    }),
    functions: Object.freeze({
      manifest: functionManifest,
      sources: Object.freeze(
        Object.fromEntries(
          hostedFunctionCatalog.map(({ service }) => [
            service,
            functionSources[service]!,
          ]),
        ),
      ),
      runtime,
    }),
  });
}

/**
 * Builds the release record the provisioning initializer is constructed from. Its build ID is
 * derived from the content, so no composer can name one release while carrying another.
 */
export function createProvisioningRelease(
  input: unknown,
  sha256: (text: string) => string,
) {
  try {
    return build(input, sha256);
  } catch {
    throw new DomainError("invalid_input");
  }
}
export type ProvisioningRelease = ReturnType<typeof createProvisioningRelease>;

/**
 * A loaded release is used only after it is rebuilt from its own contents and matches exactly. This
 * proves the file is consistent, not where it came from: a file re-sealed and re-identified as a
 * whole loads, so its authenticity must come from how it is delivered.
 */
export function requireProvisioningRelease(
  input: unknown,
  sha256: (text: string) => string,
): ProvisioningRelease {
  const parsed = releaseSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  const release = createProvisioningRelease(
    {
      migrations: parsed.data.migrations,
      functions: {
        runtime: parsed.data.functions.runtime,
        sources: parsed.data.functions.sources,
      },
    },
    sha256,
  );
  if (
    release.buildId !== parsed.data.buildId ||
    JSON.stringify(release.functions.manifest) !==
      JSON.stringify(parsed.data.functions.manifest) ||
    JSON.stringify(release.functions.runtime) !==
      JSON.stringify(parsed.data.functions.runtime) ||
    JSON.stringify(release.migrations.manifest) !==
      JSON.stringify(parsed.data.migrations.manifest)
  )
    throw new DomainError("invalid_input");
  return release;
}

import { z } from "zod";
import { DomainError } from "./primitives.js";

/** The complete supported runtime set; gateway authentication follows each existing handler. */
export const hostedFunctionCatalog = Object.freeze(
  (
    [
      { service: "images", slug: "eb-images", verifyJwt: true },
      { service: "image-cleanup", slug: "eb-image-cleanup", verifyJwt: false },
      { service: "job-dispatch", slug: "eb-job-dispatch", verifyJwt: false },
      {
        service: "backup-download",
        slug: "eb-backup-download",
        verifyJwt: true,
      },
      { service: "restore-image", slug: "eb-restore-image", verifyJwt: true },
      {
        service: "instance-admission",
        slug: "instance-admission",
        verifyJwt: false,
      },
      {
        service: "instance-invitation-email",
        slug: "instance-invitation-email",
        verifyJwt: true,
      },
      {
        service: "instance-email-configuration",
        slug: "instance-email-configuration",
        verifyJwt: true,
      },
      {
        service: "instance-member-reset",
        slug: "instance-member-reset",
        verifyJwt: false,
      },
      {
        service: "instance-owner-recovery",
        slug: "instance-owner-recovery",
        verifyJwt: false,
      },
    ] as const
  ).map((value) => Object.freeze(value)),
);
export const hostedFunctionServiceSchema = z.enum(
  hostedFunctionCatalog.map((value) => value.service),
);
export type HostedFunctionService = z.infer<typeof hostedFunctionServiceSchema>;
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const artifactSchema = z
  .strictObject({
    service: hostedFunctionServiceSchema,
    sha256: digestSchema,
    byteSize: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  })
  .readonly();
export const hostedFunctionManifestSchema = z
  .strictObject({
    format: z.literal(1),
    functions: z
      .array(artifactSchema)
      .length(hostedFunctionCatalog.length)
      .readonly(),
  })
  .refine(
    (value) =>
      new Set(value.functions.map((item) => item.service)).size ===
      hostedFunctionCatalog.length,
  )
  .readonly();
export type HostedFunctionManifest = z.infer<
  typeof hostedFunctionManifestSchema
>;
const sourcesSchema = z.record(hostedFunctionServiceSchema, z.string().min(1));

/** New production entry points must join the catalog before any complete-set build can pass. */
export function requireHostedFunctionEntrypoints(input: unknown): void {
  const files = z.array(z.string()).parse(input);
  if (
    files.length !== hostedFunctionCatalog.length ||
    hostedFunctionCatalog.some(
      ({ service }) => !files.includes(`${service}.ts`),
    )
  )
    throw new DomainError("invalid_input");
}

/** Sources are release inputs. This manifest measures local bytes, not the provider's compiled bundle. */
export function createHostedFunctionManifest(
  sourcesInput: unknown,
  sha256: (text: string) => string,
): HostedFunctionManifest {
  const sources = sourcesSchema.parse(sourcesInput);
  const functions = hostedFunctionCatalog.map(({ service }) => {
    const source = sources[service];
    if (!source.trim() || source.includes("\0"))
      throw new DomainError("invalid_input");
    return {
      service,
      sha256: sha256(source),
      byteSize: new TextEncoder().encode(source).byteLength,
    };
  });
  return hostedFunctionManifestSchema.parse({ format: 1, functions });
}

export function verifyHostedFunctionManifest(
  manifestInput: unknown,
  sourcesInput: unknown,
  sha256: (text: string) => string,
): HostedFunctionManifest {
  const manifest = hostedFunctionManifestSchema.parse(manifestInput),
    actual = createHostedFunctionManifest(sourcesInput, sha256);
  for (const entry of manifest.functions) {
    const expected = actual.functions.find(
      (value) => value.service === entry.service,
    )!;
    if (
      entry.sha256 !== expected.sha256 ||
      entry.byteSize !== expected.byteSize
    )
      throw new DomainError("invalid_input");
  }
  return actual;
}

const configurationSchema = z.object({
  project_id: z.literal("essential-budget"),
  functions: z.record(
    z.string(),
    z.strictObject({ verify_jwt: z.boolean(), entrypoint: z.string() }),
  ),
});
export function requireHostedFunctionConfiguration(input: unknown): void {
  const configuration = configurationSchema.parse(input);
  if (
    Object.keys(configuration.functions).length !== hostedFunctionCatalog.length
  )
    throw new DomainError("invalid_input");
  for (const { service, slug, verifyJwt } of hostedFunctionCatalog) {
    const entry = configuration.functions[slug];
    if (
      !entry ||
      entry.verify_jwt !== verifyJwt ||
      entry.entrypoint !== `../packages/platform/edge/dist/${service}.js`
    )
      throw new DomainError("invalid_input");
  }
}

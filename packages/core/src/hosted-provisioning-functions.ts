import { z } from "zod";
import { DomainError } from "./primitives.js";
import { toISO } from "./dates.js";
import { hostedConnectionSchema } from "./hosted-connection.js";
import {
  hostedFunctionCatalog,
  hostedFunctionManifestSchema,
  hostedFunctionServiceSchema,
} from "./hosted-function-artifacts.js";

import {
  parseProvisioningFunctionStageRecord,
  observeProvisioningFunctionStage,
} from "./hosted-provisioning-function-stage.js";

const epochSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const commonMetadataSchema = z.object({
  id: z.string().min(1).max(256),
  slug: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]*$/),
  name: z.string().max(256),
  status: z.enum(["ACTIVE", "REMOVED", "THROTTLED"]),
  version: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  verify_jwt: z.boolean().nullish(),
  entrypoint_path: z.string().min(1).max(2048).nullish(),
  import_map: z.boolean().nullish(),
  import_map_path: z.string().min(1).max(2048).nullish(),
  // The provider's compiled-bundle value is opaque here; local source integrity is separate.
  ezbr_sha256: z.string().min(1).max(256).nullish(),
});
const metadataSchema = commonMetadataSchema
  .extend({ created_at: epochSchema, updated_at: epochSchema })
  .refine((value) => value.updated_at >= value.created_at);
const uploadMetadataSchema = commonMetadataSchema
  .extend({
    created_at: epochSchema.nullish(),
    updated_at: epochSchema.nullish(),
  })
  .refine(
    (value) =>
      value.created_at == null ||
      value.updated_at == null ||
      value.updated_at >= value.created_at,
  );

function functionObservation(row: z.infer<typeof metadataSchema>) {
  return Object.freeze({
    id: row.id,
    slug: row.slug,
    status: row.status,
    version: row.version,
    createdAt: toISO(new Date(row.created_at)),
    updatedAt: toISO(new Date(row.updated_at)),
    verifyJwt: row.verify_jwt ?? null,
    entrypointPath: row.entrypoint_path ?? null,
    importMap: row.import_map ?? null,
    importMapPath: row.import_map_path ?? null,
    bundleSha256: row.ezbr_sha256 ?? null,
  });
}

/** Fixed-scope read observations; absence and ACTIVE metadata do not authorize deployment or prove runtime readiness. */
export function observeProvisioningFunctions(
  projectReferenceInput: string,
  manifestInput: unknown,
  responseInput: unknown,
) {
  const reference = hostedConnectionSchema.shape.projectReference.safeParse(
      projectReferenceInput,
    ),
    manifest = hostedFunctionManifestSchema.parse(manifestInput),
    parsed = z.array(metadataSchema).safeParse(responseInput);
  if (!reference.success) throw new DomainError("invalid_input");
  if (!parsed.success) throw new DomainError("capability_unavailable");
  const ids = new Set<string>(),
    slugs = new Set<string>();
  const observed = new Map<string, ReturnType<typeof functionObservation>>();
  for (const row of parsed.data) {
    if (ids.has(row.id) || slugs.has(row.slug))
      throw new DomainError("capability_unavailable");
    ids.add(row.id);
    slugs.add(row.slug);
    try {
      observed.set(row.slug, functionObservation(row));
    } catch {
      throw new DomainError("capability_unavailable");
    }
  }
  return Object.freeze({
    projectReference: reference.data,
    functions: Object.freeze(
      hostedFunctionCatalog.map((service) =>
        Object.freeze({
          service: service.service,
          slug: service.slug,
          verifyJwt: service.verifyJwt,
          artifact: manifest.functions.find(
            (artifact) => artifact.service === service.service,
          )!,
          observed: observed.get(service.slug) ?? null,
        }),
      ),
    ),
  });
}
export type ProvisioningFunctionObservations = ReturnType<
  typeof observeProvisioningFunctions
>;

/** A stage reply records an original bundle observation; ACTIVE metadata is not runtime or activation proof. */
export function provisioningFunctionUploadReceipt(
  recordInput: unknown,
  serviceInput: unknown,
  responseInput: unknown,
) {
  const record = parseProvisioningFunctionStageRecord(recordInput),
    service = hostedFunctionServiceSchema.parse(serviceInput),
    parsed = uploadMetadataSchema.safeParse(responseInput);
  if (!parsed.success) throw new DomainError("capability_unavailable");
  const row = parsed.data,
    definition = hostedFunctionCatalog.find(
      (value) => value.service === service,
    )!;
  if (
    row.slug !== definition.slug ||
    row.name !== definition.slug ||
    row.status !== "ACTIVE"
  )
    throw new DomainError("capability_unavailable");
  try {
    if (row.updated_at != null) toISO(new Date(row.updated_at));
    const receipt = {
      service,
      id: row.id,
      slug: row.slug,
      version: row.version,
      createdAt:
        row.created_at == null ? null : toISO(new Date(row.created_at)),
      verifyJwt: row.verify_jwt ?? null,
      entrypointPath: row.entrypoint_path ?? null,
      importMap: row.import_map ?? null,
      importMapPath: row.import_map_path ?? null,
      bundleSha256: row.ezbr_sha256 ?? null,
    };
    return observeProvisioningFunctionStage(record, receipt).stages[service]
      .receipt!;
  } catch {
    throw new DomainError("capability_unavailable");
  }
}

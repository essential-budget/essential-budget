import { z } from "zod";
import { DomainError } from "./primitives.js";
import { fromISO, toISO } from "./dates.js";
import { hostedConnectionSchema } from "./hosted-connection.js";
import {
  hostedFunctionCatalog,
  hostedFunctionManifestSchema,
  hostedFunctionServiceSchema,
} from "./hosted-function-artifacts.js";

import {
  parseProvisioningFunctionStageRecord,
  observeProvisioningFunctionStage,
  completeProvisioningFunctionStageReceipts,
  type ProvisioningFunctionStageReceipt,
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

type FunctionObservation = ReturnType<typeof functionObservation>;
function knownMetadataDiffers(
  expected: string | boolean | null,
  actual: string | boolean | null,
) {
  return expected !== null && actual !== null && expected !== actual;
}
function comparePublishedFunction(
  receipt: ProvisioningFunctionStageReceipt,
  observed: FunctionObservation | null,
  baseline: { readonly id: string; readonly version: number } | null,
  verifyJwt: boolean,
) {
  if (observed === null)
    return baseline === null ? ("unpublished" as const) : ("diverged" as const);
  if (
    baseline !== null &&
    observed.id === baseline.id &&
    observed.version === baseline.version
  )
    return "unpublished" as const;
  if (
    observed.id !== receipt.id ||
    observed.version !== receipt.version ||
    observed.status !== "ACTIVE" ||
    knownMetadataDiffers(verifyJwt, observed.verifyJwt) ||
    knownMetadataDiffers(receipt.entrypointPath, observed.entrypointPath) ||
    knownMetadataDiffers(receipt.importMap, observed.importMap) ||
    knownMetadataDiffers(receipt.bundleSha256, observed.bundleSha256) ||
    (receipt.importMap === true &&
      knownMetadataDiffers(receipt.importMapPath, observed.importMapPath))
  )
    return "diverged" as const;
  if (
    observed.verifyJwt === null ||
    receipt.entrypointPath === null ||
    observed.entrypointPath === null ||
    receipt.importMap === null ||
    observed.importMap === null ||
    receipt.bundleSha256 === null ||
    observed.bundleSha256 === null ||
    (receipt.importMap === true &&
      (receipt.importMapPath === null || observed.importMapPath === null))
  )
    return "unknown" as const;
  return "matched" as const;
}

/** Compares a complete original receipt set with current metadata. Matching metadata still requires runtime verification. */
export function reconcileProvisioningFunctionSet(
  recordInput: unknown,
  responseInput: unknown,
) {
  const record = parseProvisioningFunctionStageRecord(recordInput),
    receipts = completeProvisioningFunctionStageReceipts(record),
    current = observeProvisioningFunctions(
      record.intent.project.reference,
      record.intent.manifest,
      responseInput,
    );
  const functions = Object.freeze(
    current.functions.map((entry) => {
      const receipt = receipts.find(
        (value) => value.service === entry.service,
      )!;
      return Object.freeze({
        service: entry.service,
        slug: entry.slug,
        receipt,
        observed: entry.observed,
        status: comparePublishedFunction(
          receipt,
          entry.observed,
          record.intent.baseline[entry.service],
          entry.verifyJwt,
        ),
      });
    }),
  );
  const statuses = new Set(functions.map((entry) => entry.status));
  const status = statuses.has("diverged")
    ? "diverged"
    : statuses.has("unknown")
      ? "unknown"
      : statuses.size === 1
        ? statuses.has("matched")
          ? "matched"
          : "unpublished"
        : "partial";
  return Object.freeze({
    deploymentId: record.intent.deploymentId,
    projectReference: current.projectReference,
    status,
    functions,
  });
}
export type ProvisioningFunctionSetReconciliation = ReturnType<
  typeof reconcileProvisioningFunctionSet
>;

/** Records a current complete-set metadata match, never runtime readiness or future write authority. */
export function observeProvisioningFunctionPublication(
  recordInput: unknown,
  responseInput: unknown,
) {
  const record = parseProvisioningFunctionStageRecord(recordInput);
  if (record.publication === undefined)
    throw new DomainError("duplicate_request_mismatch");
  if (
    reconcileProvisioningFunctionSet(record, responseInput).status !== "matched"
  )
    throw new DomainError("recovery_required");
  return parseProvisioningFunctionStageRecord({
    ...record,
    publication: { dispatched: true, matched: true },
  });
}

/** Exact original versions and bundle metadata; constructing this payload grants no dispatch authority. */
export function provisioningFunctionPublicationMetadata(recordInput: unknown) {
  return Object.freeze(
    completeProvisioningFunctionStageReceipts(recordInput).map(
      (receipt, index) => {
        if (
          receipt.entrypointPath === null ||
          receipt.importMap === null ||
          receipt.bundleSha256 === null ||
          (receipt.importMap && receipt.importMapPath === null)
        )
          throw new DomainError("recovery_required");
        return Object.freeze({
          id: receipt.id,
          slug: receipt.slug,
          name: receipt.slug,
          status: "ACTIVE" as const,
          version: receipt.version,
          verify_jwt: hostedFunctionCatalog[index]!.verifyJwt,
          entrypoint_path: receipt.entrypointPath,
          import_map: receipt.importMap,
          ...(receipt.importMap
            ? { import_map_path: receipt.importMapPath! }
            : {}),
          ezbr_sha256: receipt.bundleSha256,
          ...(receipt.createdAt === null
            ? {}
            : { created_at: fromISO(receipt.createdAt).getTime() }),
        });
      },
    ),
  );
}

/** A valid PUT reply is a metadata observation; orchestration still refreshes current state before committing progress. */
export function provisioningFunctionPublicationResponse(
  recordInput: unknown,
  responseInput: unknown,
) {
  const parsed = z.object({ functions: z.unknown() }).safeParse(responseInput);
  if (!parsed.success) throw new DomainError("capability_unavailable");
  return observeProvisioningFunctionPublication(
    recordInput,
    parsed.data.functions,
  );
}

import { z } from "zod";
import {
  DomainError,
  instantSchema,
  uuidSchema,
  versionSchema,
} from "./primitives.js";
import {
  hostedFunctionCatalog,
  hostedFunctionManifestSchema,
  hostedFunctionServiceSchema,
  type HostedFunctionService,
} from "./hosted-function-artifacts.js";
import {
  matchesProvisioningProject,
  provisioningIntentSchema,
  provisioningProjectIdentitySchema,
} from "./hosted-provisioning-project.js";
import {
  provisioningMigrationOrigin,
  provisioningOriginClaimInput,
  provisioningOriginTarget,
} from "./hosted-provisioning-origin.js";
import { hostedReleaseEntrySchema } from "./hosted-release-ledger.js";

const functionIdSchema = z.string().min(1).max(256);
const publishedSchema = z
  .strictObject({
    id: functionIdSchema,
    version: versionSchema,
  })
  .readonly();
const baselineSchema = z
  .record(hostedFunctionServiceSchema, publishedSchema.nullable())
  .readonly();
// An upgrade replaces a complete published set, so every service has a baseline.
const upgradeBaselineSchema = z
  .record(hostedFunctionServiceSchema, publishedSchema)
  .readonly();
const intentShape = {
  deploymentId: uuidSchema,
  requestedAt: instantSchema,
  originId: uuidSchema,
  originCreatedAt: instantSchema,
  setup: provisioningIntentSchema,
  project: provisioningProjectIdentitySchema,
  manifest: hostedFunctionManifestSchema,
  baseline: baselineSchema,
};
const intentSchema = z
  .strictObject(intentShape)
  .refine((value) => matchesProvisioningProject(value.setup, value.project))
  .readonly();
/** Initial setup's deployment: the creation build stages the group's first function set. */
export type ProvisioningFunctionStageIntent = z.infer<typeof intentSchema>;
const buildIdSchema = provisioningIntentSchema.unwrap().shape.buildId;
// An upgrade names its lease term by epoch only. The holder is never stored: the lease never reads
// it back, and a stored holder would let any reader of this record act in that term.
const upgradeSchema = z
  .strictObject({
    epoch: versionSchema,
    from: hostedReleaseEntrySchema,
    buildId: buildIdSchema,
  })
  .readonly();
const upgradeIntentSchema = z
  .strictObject({
    ...intentShape,
    baseline: upgradeBaselineSchema,
    upgrade: upgradeSchema,
  })
  .refine((value) => matchesProvisioningProject(value.setup, value.project))
  .readonly();
/** An upgrade's deployment: a later build stages a complete set within one upgrade lease term. */
export type ProvisioningFunctionUpgradeIntent = z.infer<
  typeof upgradeIntentSchema
>;
export type ProvisioningFunctionDeploymentIntent =
  ProvisioningFunctionStageIntent | ProvisioningFunctionUpgradeIntent;

export function isProvisioningFunctionUpgradeIntent(
  intent: ProvisioningFunctionDeploymentIntent,
): intent is ProvisioningFunctionUpgradeIntent {
  return "upgrade" in intent;
}
/** The build whose functions this deployment stages: the creation build, or the upgrade's target. */
export function provisioningFunctionStageBuildId(
  intent: ProvisioningFunctionDeploymentIntent,
) {
  return isProvisioningFunctionUpgradeIntent(intent)
    ? intent.upgrade.buildId
    : intent.setup.buildId;
}

/** Public correlation only; the remote origin and deployment lock must be checked before writes. */
export function parseProvisioningFunctionStageIntent(
  input: unknown,
): ProvisioningFunctionDeploymentIntent {
  // Both shapes are strict, so a creation intent can never carry an upgrade and the reverse.
  return typeof input === "object" && input !== null && "upgrade" in input
    ? parseUpgradeIntent(input)
    : parseCreationIntent(input);
}
function parseCreationIntent(input: unknown): ProvisioningFunctionStageIntent {
  const parsed = intentSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return Object.freeze({ ...parsed.data, manifest: canonical(parsed.data) });
}
function parseUpgradeIntent(input: unknown): ProvisioningFunctionUpgradeIntent {
  const parsed = upgradeIntentSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return Object.freeze({ ...parsed.data, manifest: canonical(parsed.data) });
}
/** The checks both kinds share, returning the manifest in canonical order. */
function canonical(intent: ProvisioningFunctionDeploymentIntent) {
  const ids = new Set<string>(),
    upgrade = isProvisioningFunctionUpgradeIntent(intent)
      ? intent.upgrade
      : null;
  for (const { service } of hostedFunctionCatalog) {
    const baseline = intent.baseline[service];
    if (baseline === null) continue;
    if (ids.has(baseline.id)) throw new DomainError("invalid_input");
    ids.add(baseline.id);
  }
  if (upgrade !== null && upgrade.buildId === upgrade.from.buildId)
    throw new DomainError("invalid_input");
  return Object.freeze({
    format: 1 as const,
    functions: Object.freeze(
      hostedFunctionCatalog.map(({ service }) =>
        intent.manifest.functions.find((entry) => entry.service === service)!,
      ),
    ),
  });
}
const creationSchema = z.strictObject({
  deploymentId: uuidSchema,
  requestedAt: instantSchema,
  origin: z.unknown(),
  record: z.unknown(),
  manifest: hostedFunctionManifestSchema,
  baseline: baselineSchema,
});
export function createProvisioningFunctionStageIntent(
  input: unknown,
): ProvisioningFunctionStageIntent {
  const checked = creationSchema.safeParse(input);
  if (!checked.success) throw new DomainError("invalid_input");
  const value = checked.data,
    record = provisioningOriginTarget(value.record),
    origin = provisioningMigrationOrigin(
      value.origin,
      record,
      record.intent.buildId,
    );
  return parseCreationIntent({
    deploymentId: value.deploymentId,
    requestedAt: value.requestedAt,
    originId: origin.originId,
    originCreatedAt: origin.createdAt,
    setup: record.intent,
    project: record.project,
    manifest: value.manifest,
    baseline: value.baseline,
  });
}

const upgradeCreationSchema = creationSchema.extend({
  epoch: z.unknown(),
  from: z.unknown(),
  buildId: z.unknown(),
});
/**
 * An upgrade's intent for one lease term of a group this app created. The origin must be claimed
 * and match the record, but its creation build need not be this build. `from` is the release
 * ledger's last row, and the baseline the complete set published now.
 */
export function createProvisioningFunctionUpgradeIntent(
  input: unknown,
): ProvisioningFunctionUpgradeIntent {
  const checked = upgradeCreationSchema.safeParse(input);
  if (!checked.success) throw new DomainError("invalid_input");
  const value = checked.data,
    { origin, record } = provisioningOriginClaimInput(
      value.origin,
      value.record,
    );
  if (origin.intent === null) throw new DomainError("invalid_input");
  return parseUpgradeIntent({
    deploymentId: value.deploymentId,
    requestedAt: value.requestedAt,
    originId: origin.originId,
    originCreatedAt: origin.createdAt,
    setup: record.intent,
    project: record.project,
    manifest: value.manifest,
    baseline: value.baseline,
    upgrade: { epoch: value.epoch, from: value.from, buildId: value.buildId },
  });
}

type PublishedFunctions = {
  readonly functions: readonly {
    readonly service: HostedFunctionService;
    readonly observed: {
      readonly id: string;
      readonly version: number;
      readonly status: string;
    } | null;
  }[];
};
/** The baseline an upgrade replaces: every service published and ACTIVE, by ID and version. */
export function provisioningFunctionUpgradeBaseline(
  observations: PublishedFunctions,
) {
  return Object.freeze(
    Object.fromEntries(
      observations.functions.map(({ service, observed }) => {
        if (observed === null || observed.status !== "ACTIVE")
          throw new DomainError("recovery_required");
        return [
          service,
          Object.freeze({ id: observed.id, version: observed.version }),
        ];
      }),
    ),
  );
}

/** An upgrade starts only while the complete published set is still exactly its baseline. */
export function requireProvisioningFunctionUpgradeBaseline(
  intentInput: unknown,
  observations: PublishedFunctions,
) {
  const intent = parseProvisioningFunctionStageIntent(intentInput);
  if (!isProvisioningFunctionUpgradeIntent(intent))
    throw new DomainError("invalid_input");
  const current = provisioningFunctionUpgradeBaseline(observations);
  for (const { service } of hostedFunctionCatalog) {
    const expected = intent.baseline[service],
      observed = current[service];
    if (
      observed === undefined ||
      observed.id !== expected.id ||
      observed.version !== expected.version
    )
      throw new DomainError("recovery_required");
  }
}

/** The lease term a deployment belongs to, or undefined for initial setup. */
export function provisioningFunctionStageTerm(
  intent: ProvisioningFunctionDeploymentIntent,
) {
  return isProvisioningFunctionUpgradeIntent(intent)
    ? intent.upgrade.epoch
    : undefined;
}

const receiptSchema = z
  .strictObject({
    service: hostedFunctionServiceSchema,
    id: functionIdSchema,
    version: versionSchema,
    slug: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]*$/),
    createdAt: instantSchema.nullable(),
    verifyJwt: z.boolean().nullable(),
    entrypointPath: z.string().min(1).max(2048).nullable(),
    importMap: z.boolean().nullable(),
    importMapPath: z.string().min(1).max(2048).nullable(),
    bundleSha256: z.string().min(1).max(256).nullable(),
  })
  .readonly();
export type ProvisioningFunctionStageReceipt = z.infer<typeof receiptSchema>;
export function parseProvisioningFunctionStageReceipt(
  input: unknown,
): ProvisioningFunctionStageReceipt {
  const parsed = receiptSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  return parsed.data;
}
const recordSchema = z
  .strictObject({
    format: z.literal(1),
    intent: z.union([intentSchema, upgradeIntentSchema]),
    stages: z
      .record(
        hostedFunctionServiceSchema,
        z
          .strictObject({
            dispatched: z.boolean(),
            receipt: receiptSchema.nullable(),
          })
          .readonly(),
      )
      .readonly(),
    publication: z
      .strictObject({ dispatched: z.literal(true), matched: z.boolean() })
      .readonly()
      .optional(),
  })
  .readonly();
export type ProvisioningFunctionStageRecord = z.infer<typeof recordSchema>;

export function parseProvisioningFunctionStageRecord(
  input: unknown,
  expectedOriginId?: string,
): ProvisioningFunctionStageRecord {
  const parsed = recordSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input");
  const record = parsed.data,
    intent = parseProvisioningFunctionStageIntent(record.intent);
  if (expectedOriginId !== undefined && intent.originId !== expectedOriginId)
    throw new DomainError("invalid_input");
  const ids = new Set<string>();
  for (const { service, slug, verifyJwt } of hostedFunctionCatalog) {
    const { dispatched, receipt } = record.stages[service],
      baseline = intent.baseline[service];
    if (receipt === null) continue;
    if (
      !dispatched ||
      receipt.service !== service ||
      receipt.slug !== slug ||
      (receipt.verifyJwt !== null && receipt.verifyJwt !== verifyJwt) ||
      (baseline !== null &&
        (receipt.id !== baseline.id || receipt.version <= baseline.version)) ||
      ids.has(receipt.id)
    )
      throw new DomainError("invalid_input");
    ids.add(receipt.id);
  }
  if (
    record.publication !== undefined &&
    ids.size !== hostedFunctionCatalog.length
  )
    throw new DomainError("invalid_input");
  return Object.freeze({ ...record, intent });
}

/** One initial deployment per original; no token, source, error text or retry-reset field is persisted. */
/**
 * For a store that keys records by origin alone, such as the browser journal: it holds initial
 * setup's record and refuses an upgrade's, whose terms each need a record of their own.
 */
export function requireProvisioningFunctionCreationStage(
  record: ProvisioningFunctionStageRecord,
) {
  if (isProvisioningFunctionUpgradeIntent(record.intent))
    throw new DomainError("invalid_input");
  return record;
}

export function prepareProvisioningFunctionStage(input: unknown) {
  const intent = parseProvisioningFunctionStageIntent(input);
  return parseProvisioningFunctionStageRecord({
    format: 1,
    intent,
    stages: Object.fromEntries(
      hostedFunctionCatalog.map(({ service }) => [
        service,
        { dispatched: false, receipt: null },
      ]),
    ),
  });
}

/** This transition must commit in an atomic store before its single dispatch permit is returned. */
export function markProvisioningFunctionStageDispatched(
  input: unknown,
  serviceInput: unknown,
) {
  const record = parseProvisioningFunctionStageRecord(input),
    service = hostedFunctionServiceSchema.parse(serviceInput);
  if (record.stages[service].dispatched)
    throw new DomainError("duplicate_request_mismatch");
  return parseProvisioningFunctionStageRecord({
    ...record,
    stages: {
      ...record.stages,
      [service]: { dispatched: true, receipt: null },
    },
  });
}

export function mergeProvisioningFunctionStages(
  leftInput: unknown,
  rightInput: unknown,
) {
  const left = parseProvisioningFunctionStageRecord(leftInput),
    right = parseProvisioningFunctionStageRecord(rightInput);
  if (JSON.stringify(left.intent) !== JSON.stringify(right.intent))
    throw new DomainError("duplicate_request_mismatch");
  const stages = Object.fromEntries(
    hostedFunctionCatalog.map(({ service }) => {
      const a = left.stages[service],
        b = right.stages[service];
      if (
        a.receipt !== null &&
        b.receipt !== null &&
        JSON.stringify(a.receipt) !== JSON.stringify(b.receipt)
      )
        throw new DomainError("duplicate_request_mismatch");
      return [
        service,
        {
          dispatched: a.dispatched || b.dispatched,
          receipt: a.receipt ?? b.receipt,
        },
      ];
    }),
  );
  const publication = left.publication ?? right.publication;
  return parseProvisioningFunctionStageRecord({
    ...left,
    stages,
    ...(publication === undefined
      ? {}
      : {
          publication: {
            dispatched: true,
            matched: publication.matched || right.publication?.matched === true,
          },
        }),
  });
}

/** Only a validated response from the claimed original upload can supply this receipt. */
export function observeProvisioningFunctionStage(
  input: unknown,
  receiptInput: unknown,
) {
  const record = parseProvisioningFunctionStageRecord(input),
    receipt = parseProvisioningFunctionStageReceipt(receiptInput);
  if (!record.stages[receipt.service].dispatched)
    throw new DomainError("duplicate_request_mismatch");
  const observation = parseProvisioningFunctionStageRecord({
    ...record,
    stages: {
      ...record.stages,
      [receipt.service]: { dispatched: true, receipt },
    },
  });
  return mergeProvisioningFunctionStages(record, observation);
}

export function provisioningFunctionStageAction(
  input: unknown,
  serviceInput: unknown,
) {
  const record = parseProvisioningFunctionStageRecord(input),
    service = hostedFunctionServiceSchema.parse(serviceInput);
  const stage = record.stages[service];
  if (stage.receipt !== null) return "verify-staged" as const;
  return stage.dispatched
    ? ("reconcile-original" as const)
    : ("claim-upload" as const);
}

/** Complete receipts are a prerequisite for later remote checks, never proof of activation. */
export function completeProvisioningFunctionStageReceipts(input: unknown) {
  const record = parseProvisioningFunctionStageRecord(input);
  return Object.freeze(
    hostedFunctionCatalog.map(({ service }) => {
      const receipt = record.stages[service].receipt;
      if (receipt === null) throw new DomainError("recovery_required");
      return receipt;
    }),
  );
}

/** Only a fresh remote commit grants publication; a loaded marker never grants another dispatch. */
export function markProvisioningFunctionPublicationDispatched(input: unknown) {
  const record = parseProvisioningFunctionStageRecord(input);
  completeProvisioningFunctionStageReceipts(record);
  if (record.publication !== undefined)
    throw new DomainError("duplicate_request_mismatch");
  return parseProvisioningFunctionStageRecord({
    ...record,
    publication: { dispatched: true, matched: false },
  });
}

export function provisioningFunctionPublicationAction(input: unknown) {
  const record = parseProvisioningFunctionStageRecord(input);
  completeProvisioningFunctionStageReceipts(record);
  if (record.publication === undefined) return "claim-publication" as const;
  return record.publication.matched
    ? ("verify-runtime" as const)
    : ("reconcile-publication" as const);
}

function upgradeOf(intent: ProvisioningFunctionDeploymentIntent) {
  return isProvisioningFunctionUpgradeIntent(intent) ? intent.upgrade : null;
}

/** Use only after a current protected remote read. A competing candidate may yield before any local dispatch. */
export function recoverProvisioningFunctionStage(
  localInput: unknown,
  remoteInput: unknown,
) {
  const remote = parseProvisioningFunctionStageRecord(remoteInput);
  if (localInput === null) return remote;
  const local = parseProvisioningFunctionStageRecord(localInput);
  if (JSON.stringify(local.intent) === JSON.stringify(remote.intent))
    return mergeProvisioningFunctionStages(local, remote);
  if (
    local.intent.originId !== remote.intent.originId ||
    local.intent.originCreatedAt !== remote.intent.originCreatedAt ||
    JSON.stringify(local.intent.setup) !==
      JSON.stringify(remote.intent.setup) ||
    JSON.stringify(local.intent.project) !==
      JSON.stringify(remote.intent.project) ||
    JSON.stringify(local.intent.manifest) !==
      JSON.stringify(remote.intent.manifest) ||
    // A candidate yields only to a deployment of the same kind, and an upgrade only within its term.
    JSON.stringify(upgradeOf(local.intent)) !==
      JSON.stringify(upgradeOf(remote.intent)) ||
    Object.values(local.stages).some((stage) => stage.dispatched)
  )
    throw new DomainError("duplicate_request_mismatch");
  return remote;
}

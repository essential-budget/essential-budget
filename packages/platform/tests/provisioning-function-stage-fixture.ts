import {
  hostedFunctionCatalog,
  type HostedFunctionService,
} from "@essential-budget/core/hosted-function-artifacts";
import {
  createProvisioningFunctionStageIntent,
  createProvisioningFunctionUpgradeIntent,
  prepareProvisioningFunctionStage,
  markProvisioningFunctionStageDispatched,
  observeProvisioningFunctionStage,
} from "@essential-budget/core/hosted-provisioning-function-stage";
import {
  origin,
  record,
  intent,
  migrationBuild,
} from "./provisioning-migration-fixture.js";
export {
  origin,
  record,
  intent,
  credential,
} from "./provisioning-migration-fixture.js";
export function functionManifest() {
  return {
    format: 1,
    functions: hostedFunctionCatalog.map(({ service }) => ({
      service,
      sha256: "b".repeat(64),
      byteSize: 1,
    })),
  };
}
export function stageBuild() {
  return {
    buildId: intent.buildId,
    migrations: migrationBuild().manifest,
    functions: functionManifest(),
  };
}
export function stageIntent(originInput: unknown = origin) {
  return createProvisioningFunctionStageIntent({
    deploymentId: "00000000-0000-4000-8000-000000000003",
    requestedAt: intent.requestedAt,
    origin: originInput,
    record,
    manifest: functionManifest(),
    baseline: Object.fromEntries(
      hostedFunctionCatalog.map(({ service }) => [service, null]),
    ),
  });
}
export function stageReceipt(service: HostedFunctionService = "images") {
  const definition = hostedFunctionCatalog.find(
    (entry) => entry.service === service,
  )!;
  return {
    service,
    id: "synthetic-" + service,
    slug: definition.slug,
    version: 1,
    createdAt: null,
    verifyJwt: definition.verifyJwt,
    entrypointPath: "index.js",
    importMap: false,
    importMapPath: null,
    bundleSha256: "opaque-" + service,
  };
}

export function completeStage(input = stageIntent()) {
  let record = prepareProvisioningFunctionStage(input);
  for (const { service } of hostedFunctionCatalog)
    record = observeProvisioningFunctionStage(
      markProvisioningFunctionStageDispatched(record, service),
      stageReceipt(service),
    );
  return record;
}

export function publishedFunctions() {
  return hostedFunctionCatalog.map(({ service, slug, verifyJwt }) => ({
    id: "synthetic-" + service,
    slug,
    name: slug,
    status: "ACTIVE",
    version: 1,
    created_at: 0,
    updated_at: 1000,
    verify_jwt: verifyJwt,
    entrypoint_path: "index.js",
    import_map: false,
    import_map_path: null,
    ezbr_sha256: "opaque-" + service,
  }));
}

// An upgrade of the fixture group, created by the fixture build and recorded as ledger row 1, to
// a later build. The published baseline is version 1 of each function; the upgrade stages 2.
export const upgradeHolder = "00000000-0000-4000-8000-0000000000a1";
export const upgradeBuildId = "d".repeat(64);
export function upgradeBuild() {
  return { ...stageBuild(), buildId: upgradeBuildId };
}
export function upgradeFrom(migrationCount = 2) {
  return {
    ordinal: 1,
    buildId: intent.buildId,
    migrationCount,
    functionFingerprint: "e".repeat(64),
  };
}
export function upgradeIntent(
  originInput: unknown = origin,
  epoch = 1,
  from: unknown = upgradeFrom(),
) {
  return createProvisioningFunctionUpgradeIntent({
    deploymentId: "00000000-0000-4000-8000-000000000004",
    requestedAt: intent.requestedAt,
    origin: originInput,
    record,
    epoch,
    from,
    buildId: upgradeBuildId,
    manifest: functionManifest(),
    baseline: Object.fromEntries(
      hostedFunctionCatalog.map(({ service }) => [
        service,
        { id: "synthetic-" + service, version: 1 },
      ]),
    ),
  });
}
export function upgradeReceipt(service: HostedFunctionService = "images") {
  return { ...stageReceipt(service), version: 2 };
}
export function completeUpgrade(input = upgradeIntent()) {
  let record = prepareProvisioningFunctionStage(input);
  for (const { service } of hostedFunctionCatalog)
    record = observeProvisioningFunctionStage(
      markProvisioningFunctionStageDispatched(record, service),
      upgradeReceipt(service),
    );
  return record;
}
export function upgradedFunctions(version = 2) {
  return publishedFunctions().map((entry) => ({ ...entry, version }));
}

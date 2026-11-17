import {
  hostedFunctionCatalog,
  type HostedFunctionService,
} from "@essential-budget/core/hosted-function-artifacts";
import { createProvisioningFunctionStageIntent } from "@essential-budget/core/hosted-provisioning-function-stage";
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

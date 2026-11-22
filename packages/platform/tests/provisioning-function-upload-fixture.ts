import { createHash } from "node:crypto";
import { hostedFunctionCatalog } from "@essential-budget/core/hosted-function-artifacts";
import {
  stageBuild,
  stageIntent,
  stageReceipt,
} from "./provisioning-function-stage-fixture.js";
export {
  record,
  origin,
  credential,
  stageReceipt,
} from "./provisioning-function-stage-fixture.js";
export { currentProject } from "./provisioning-migration-fixture.js";
export function uploadBuild() {
  const sources = Object.fromEntries(
    hostedFunctionCatalog.map(({ service }) => [
      service,
      "export const service = " + JSON.stringify(service + " café") + ";\n",
    ]),
  );
  return {
    ...stageBuild(),
    sources,
    functions: {
      format: 1,
      functions: hostedFunctionCatalog.map(({ service }) => ({
        service,
        sha256: createHash("sha256").update(sources[service]!).digest("hex"),
        byteSize: Buffer.byteLength(sources[service]!),
      })),
    },
  };
}
export function uploadIntent() {
  return { ...stageIntent(), manifest: uploadBuild().functions };
}
export function uploadResponse() {
  const receipt = stageReceipt();
  return {
    id: receipt.id,
    slug: receipt.slug,
    name: receipt.slug,
    status: "ACTIVE",
    version: receipt.version,
    verify_jwt: receipt.verifyJwt,
    entrypoint_path: receipt.entrypointPath,
    import_map: receipt.importMap,
    import_map_path: receipt.importMapPath,
    ezbr_sha256: receipt.bundleSha256,
  };
}

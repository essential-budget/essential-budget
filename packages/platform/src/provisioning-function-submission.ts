import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { DomainError } from "@essential-budget/core/primitives";
import { provisioningIntentSchema } from "@essential-budget/core/hosted-provisioning-project";
import {
  parseProvisioningFunctionStageIntent,
  provisioningFunctionStageBuildId,
} from "@essential-budget/core/hosted-provisioning-function-stage";
import {
  hostedFunctionCatalog,
  hostedFunctionServiceSchema,
  verifyHostedFunctionManifest,
} from "@essential-budget/core/hosted-function-artifacts";
import { provisioningManagementCredential } from "./provisioning-management-policy.js";

/** Only composition supplies source artifacts. The uploader owns a fresh remote claim before dispatch. */
export function createProvisioningFunctionSubmission(build: {
  buildId: string;
  functions: unknown;
  sources: Readonly<Record<string, string>>;
}) {
  const buildId = provisioningIntentSchema
      .unwrap()
      .shape.buildId.parse(build.buildId),
    sources = Object.freeze({ ...build.sources }),
    manifest = verifyHostedFunctionManifest(build.functions, sources, (text) =>
      bytesToHex(sha256(new TextEncoder().encode(text))),
    );
  return Object.freeze({
    request(
      intentInput: unknown,
      serviceInput: unknown,
      credentialInput: unknown,
    ) {
      const intent = parseProvisioningFunctionStageIntent(intentInput),
        service = hostedFunctionServiceSchema.parse(serviceInput),
        credential = provisioningManagementCredential(credentialInput);
      if (
        provisioningFunctionStageBuildId(intent) !== buildId ||
        JSON.stringify(intent.manifest) !== JSON.stringify(manifest)
      )
        throw new DomainError("duplicate_request_mismatch");
      const definition = hostedFunctionCatalog.find(
          (value) => value.service === service,
        )!,
        query = new URLSearchParams({ slug: definition.slug, bundleOnly: "1" });
      return Object.freeze({
        url:
          "https://api.supabase.com/v1/projects/" +
          intent.project.reference +
          "/functions/deploy?" +
          query.toString(),
        method: "POST" as const,
        headers: Object.freeze({
          Authorization: "Bearer " + credential.managementToken,
          Accept: "application/json",
          "Cache-Control": "no-store",
        }),
        metadata: JSON.stringify({
          entrypoint_path: "index.js",
          verify_jwt: definition.verifyJwt,
          name: definition.slug,
        }),
        filename: "index.js",
        source: sources[service]!,
        service,
      });
    },
  });
}

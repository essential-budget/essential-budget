import { z } from "zod";
import { DomainError } from "@essential-budget/core/primitives";
import { fileServiceFailure } from "@essential-budget/core/file-service";
import { hostedConnectionSchema } from "@essential-budget/core/hosted-connection";
import {
  hostedFunctionCatalog,
  hostedFunctionServiceSchema,
} from "@essential-budget/core/hosted-function-artifacts";
import { hostedFunctionRuntimeObservation } from "@essential-budget/core/hosted-function-runtime";
import {
  hostedServiceSecretKeySchema,
  requireServiceKey,
} from "./hosted-service-policy.js";

/** Replaced only by the complete-set artifact builder; unsealed source cannot report runtime identity. */
export const hostedFunctionBuildFingerprint =
  "__ESSENTIAL_BUDGET_FUNCTION_RUNTIME_SHA256__";
const secretDictionary = z.object({ default: hostedServiceSecretKeySchema });
const headers = { "Cache-Control": "no-store", Vary: "apikey" };
/** A private, side-effect-free observation installed only after the service's own initialization succeeds. */
export function createHostedFunctionRuntimeHandler(
  input: {
    service: unknown;
    projectReference: unknown;
    fingerprint: unknown;
    deploymentId: unknown;
    secretKeys: unknown;
  },
  handler: (request: Request) => Promise<Response>,
) {
  const service = hostedFunctionServiceSchema.parse(input.service),
    projectReference = hostedConnectionSchema.shape.projectReference.parse(
      input.projectReference,
    ),
    fingerprint =
      typeof input.fingerprint === "string" ? input.fingerprint : undefined,
    deploymentId =
      typeof input.deploymentId === "string" ? input.deploymentId : undefined,
    secretKeys =
      typeof input.secretKeys === "string" ? input.secretKeys : undefined,
    slug = hostedFunctionCatalog.find(
      (entry) => entry.service === service,
    )!.slug,
    path = `/${slug}/__eb_runtime`;
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    if (url.pathname !== path && url.pathname !== "/functions/v1" + path)
      return handler(request);
    try {
      if (request.signal.aborted) throw new DomainError("cancelled");
      const key = request.headers.get("apikey");
      if (key === null) throw new DomainError("unauthenticated");
      let expected: string;
      try {
        expected = secretDictionary.parse(
          JSON.parse(secretKeys ?? "null"),
        ).default;
      } catch {
        throw new DomainError("capability_unavailable");
      }
      requireServiceKey(key, expected);
      if (
        request.method !== "GET" ||
        url.search ||
        url.hash ||
        request.body !== null
      )
        throw new DomainError("invalid_input");
      const observation = hostedFunctionRuntimeObservation(
        { service, projectReference, fingerprint, deploymentId },
        request.headers.get("x-eb-runtime-nonce"),
      );
      return Response.json(observation, { headers });
    } catch (error) {
      const failure = fileServiceFailure(error);
      return Response.json(failure.body, { status: failure.status, headers });
    } finally {
      if (request.body && !request.body.locked)
        void request.body.cancel().catch(() => {});
    }
  };
}

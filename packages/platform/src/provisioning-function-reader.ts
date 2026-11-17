import { hostedFunctionManifestSchema } from "@essential-budget/core/hosted-function-artifacts";
import { observeProvisioningFunctions } from "@essential-budget/core/hosted-provisioning-functions";
import { createProvisioningManagementHttp } from "./provisioning-management-http.js";
import { provisioningFunctionReadRequest } from "./provisioning-function-policy.js";

/** Reads complete current metadata with transient authority; it does not infer remote blob or activation success. */
export function createProvisioningFunctionReader(
  manifestInput: unknown,
  configuration: unknown,
  effects: {
    fetch(
      url: string,
      init: RequestInit & { cache: "no-store" },
    ): Promise<Response>;
  },
) {
  const manifest = hostedFunctionManifestSchema.parse(manifestInput),
    http = createProvisioningManagementHttp(configuration, effects);
  return Object.freeze({
    read(projectReference: string, credential: unknown, signal: AbortSignal) {
      return http.perform(credential, signal, async (captured, owned) => {
        const result = await http.send(
          provisioningFunctionReadRequest(projectReference, captured),
          owned,
        );
        owned.throwIfAborted();
        return observeProvisioningFunctions(projectReference, manifest, result);
      });
    },
  });
}
export type ProvisioningFunctionReader = ReturnType<
  typeof createProvisioningFunctionReader
>;

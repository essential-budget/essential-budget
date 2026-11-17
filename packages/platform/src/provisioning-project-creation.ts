import { bytesToHex } from "@noble/hashes/utils.js";
import { DomainError } from "@essential-budget/core/primitives";
import { createProvisioningManagementHttp } from "./provisioning-management-http.js";
import {
  provisioningCreationRequest,
  provisioningCreationResult,
} from "./provisioning-creation-policy.js";

/** Internal single-attempt transport. The owning coordinator obtains the durable claim first. */
export function createProvisioningProjectCreation(
  configuration: unknown,
  effects: {
    fetch(
      url: string,
      init: RequestInit & { cache: "no-store" },
    ): Promise<Response>;
    random: Pick<typeof globalThis.crypto, "getRandomValues">;
  },
) {
  const http = createProvisioningManagementHttp(configuration, effects);
  let randomize: (typeof globalThis.crypto)["getRandomValues"];
  try {
    randomize = effects.random.getRandomValues.bind(effects.random);
  } catch {
    throw new DomainError("capability_unavailable");
  }
  return {
    create(claim: unknown, credential: unknown, signal: AbortSignal) {
      return http.perform(credential, signal, async (captured, owned) => {
        if (owned.aborted) throw new DomainError("cancelled");
        const bytes = new Uint8Array(32);
        try {
          randomize(bytes);
          const descriptor = provisioningCreationRequest(
            claim,
            captured,
            bytesToHex(bytes),
          );
          return provisioningCreationResult(
            claim,
            await http.send(descriptor, owned, 201),
          );
        } finally {
          bytes.fill(0);
        }
      });
    },
  };
}

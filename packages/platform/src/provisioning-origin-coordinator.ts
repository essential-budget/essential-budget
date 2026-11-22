import {
  parseProvisioningOrigin,
  provisioningOriginTarget,
  provisioningOriginClaimInput,
} from "@essential-budget/core/hosted-provisioning-origin";
import { observeProvisioningProject } from "@essential-budget/core/hosted-provisioning-recovery";
import { createProvisioningManagementHttp } from "./provisioning-management-http.js";
import { createProvisioningManagementReader } from "./provisioning-management-reader.js";
import {
  provisioningOriginReadRequest,
  provisioningOriginClaimRequest,
  provisioningOriginClaimResult,
} from "./provisioning-origin-policy.js";

/** Current Management authority, exact project identity and the remote initializer precede setup ownership. */
export function createProvisioningOriginCoordinator(
  configuration: unknown,
  effects: {
    fetch(
      url: string,
      init: RequestInit & { cache: "no-store" },
    ): Promise<Response>;
  },
  lifetime: AbortSignal,
) {
  const http = createProvisioningManagementHttp(configuration, effects),
    reader = createProvisioningManagementReader(configuration, effects);
  async function current(
    record: ReturnType<typeof provisioningOriginTarget>,
    credential: unknown,
    signal: AbortSignal,
  ) {
    const [project, raw] = await Promise.all([
      reader.project(record.project.reference, credential, signal),
      http.send(provisioningOriginReadRequest(record, credential), signal, 201),
    ]);
    signal.throwIfAborted();
    observeProvisioningProject(record, project.identity);
    return provisioningOriginClaimInput(parseProvisioningOrigin(raw), record)
      .origin;
  }
  return Object.freeze({
    read(recordInput: unknown, credential: unknown, caller: AbortSignal) {
      const record = provisioningOriginTarget(recordInput),
        signal = AbortSignal.any([caller, lifetime]);
      return http.perform(credential, signal, (captured, owned) =>
        current(record, captured, owned),
      );
    },
    claim(recordInput: unknown, credential: unknown, caller: AbortSignal) {
      const record = provisioningOriginTarget(recordInput),
        signal = AbortSignal.any([caller, lifetime]);
      return http.perform(credential, signal, async (captured, owned) => {
        const origin = await current(record, captured, owned);
        if (origin.intent !== null) return origin;
        owned.throwIfAborted();
        return provisioningOriginClaimResult(
          origin,
          record,
          await http.send(
            provisioningOriginClaimRequest(origin, record, captured),
            owned,
            201,
          ),
        );
      });
    },
  });
}
export type ProvisioningOriginCoordinator = ReturnType<
  typeof createProvisioningOriginCoordinator
>;

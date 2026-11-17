import { DomainError } from "@essential-budget/core/primitives";
import { provisioningIntentSchema } from "@essential-budget/core/hosted-provisioning-project";
import {
  provisioningOriginTarget,
  provisioningMigrationOrigin,
} from "@essential-budget/core/hosted-provisioning-origin";
import { requireProvisioningServiceOriginal } from "@essential-budget/core/hosted-provisioning-services";
import { provisioningDefaultProjectKeys } from "@essential-budget/core/hosted-provisioning-keys";
import { createProvisioningOriginCoordinator } from "../provisioning-origin-coordinator.js";
import { createProvisioningManagementHttp } from "../provisioning-management-http.js";
import { ownerManagementRead } from "./instance-owner-recovery-policy.js";

/** Privileged setup use only: keys remain transient and never enter browser connection results. */
export function createProvisioningKeyReader(
  buildIdInput: string,
  configuration: unknown,
  effects: {
    fetch(
      url: string,
      init: RequestInit & { cache: "no-store" },
    ): Promise<Response>;
  },
  lifetime: AbortSignal,
) {
  const buildId = provisioningIntentSchema
      .unwrap()
      .shape.buildId.parse(buildIdInput),
    origins = createProvisioningOriginCoordinator(
      configuration,
      effects,
      lifetime,
    ),
    http = createProvisioningManagementHttp(configuration, effects);
  return Object.freeze({
    async read(
      originInput: unknown,
      recordInput: unknown,
      credential: unknown,
      caller: AbortSignal,
    ) {
      const record = provisioningOriginTarget(recordInput),
        expected = provisioningMigrationOrigin(originInput, record, buildId),
        signal = AbortSignal.any([caller, lifetime]);
      const result = await http.perform(
        credential,
        signal,
        async (captured, owned) => {
          const [current, response] = await Promise.all([
            origins.read(record, captured, owned),
            http.send(
              ownerManagementRead(
                {
                  projectReference: record.project.reference,
                  managementToken: captured.managementToken,
                },
                "keys",
              ),
              owned,
            ),
          ]);
          owned.throwIfAborted();
          const origin = requireProvisioningServiceOriginal(
              expected,
              current,
              record,
              buildId,
            ),
            keys = provisioningDefaultProjectKeys(response);
          return Object.freeze({ origin, keys });
        },
      );
      if (signal.aborted) throw new DomainError("cancelled");
      return result;
    },
  });
}
export type ProvisioningKeyReader = ReturnType<
  typeof createProvisioningKeyReader
>;

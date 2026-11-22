import { DomainError } from "@essential-budget/core/primitives";
import {
  provisioningOriginTarget,
  provisioningMigrationOrigin,
} from "@essential-budget/core/hosted-provisioning-origin";
import { provisioningIntentSchema } from "@essential-budget/core/hosted-provisioning-project";
import { createProvisioningManagementHttp } from "../provisioning-management-http.js";
import { createProvisioningKeyReader } from "./provisioning-key-reader.js";
import {
  createProvisioningVaultPolicy,
  requireProvisioningVaultPreflight,
  requireProvisioningVaultCommit,
} from "./provisioning-vault-policy.js";

/** One privileged initial configuration attempt with transaction-verified readback and exact replay. */
export function createProvisioningVaultCoordinator(
  build: { buildId: string; migrations: unknown },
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
      .shape.buildId.parse(build.buildId),
    policy = createProvisioningVaultPolicy(build),
    keys = createProvisioningKeyReader(
      buildId,
      configuration,
      effects,
      lifetime,
    ),
    http = createProvisioningManagementHttp(configuration, effects);
  return Object.freeze({
    async configure(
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
          const [material] = await Promise.all([
            keys.read(expected, record, captured, owned),
            http
              .send(
                policy.preflightRequest(expected, record, captured),
                owned,
                201,
              )
              .then((response) => requireProvisioningVaultPreflight(response)),
          ]);
          owned.throwIfAborted();
          requireProvisioningVaultCommit(
            await http.send(
              policy.configureRequest(
                material.origin,
                record,
                material.keys,
                captured,
              ),
              owned,
              201,
            ),
          );
          owned.throwIfAborted();
          return Object.freeze({
            origin: material.origin,
            publishableKey: material.keys.publishableKey,
            configured: true as const,
          });
        },
      );
      if (signal.aborted) throw new DomainError("cancelled");
      return result;
    },
  });
}
export type ProvisioningVaultCoordinator = ReturnType<
  typeof createProvisioningVaultCoordinator
>;

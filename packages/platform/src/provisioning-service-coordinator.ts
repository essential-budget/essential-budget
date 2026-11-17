import { DomainError } from "@essential-budget/core/primitives";
import { provisioningIntentSchema } from "@essential-budget/core/hosted-provisioning-project";
import {
  provisioningMigrationOrigin,
  provisioningOriginTarget,
} from "@essential-budget/core/hosted-provisioning-origin";
import {
  provisioningServiceConfiguration,
  requireProvisioningServiceOriginal,
  type ProvisioningService,
} from "@essential-budget/core/hosted-provisioning-services";
import { createProvisioningOriginCoordinator } from "./provisioning-origin-coordinator.js";
import { createProvisioningManagementHttp } from "./provisioning-management-http.js";
import {
  provisioningServiceReadRequest,
  provisioningServicePatchRequest,
} from "./provisioning-service-policy.js";

/** Reconciles fixed desired settings against current service state; no secret-bearing response or readiness flag is persisted. */
export function createProvisioningServiceCoordinator(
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
  async function perform(
    originInput: unknown,
    recordInput: unknown,
    credential: unknown,
    caller: AbortSignal,
    configure: boolean,
  ) {
    const record = provisioningOriginTarget(recordInput),
      expected = provisioningMigrationOrigin(originInput, record, buildId),
      signal = AbortSignal.any([caller, lifetime]);
    const result = await http.perform(
      credential,
      signal,
      async (captured, owned) => {
        async function currentOriginal() {
          const current = await origins.read(record, captured, owned);
          owned.throwIfAborted();
          return requireProvisioningServiceOriginal(
            expected,
            current,
            record,
            buildId,
          );
        }
        async function read(service: ProvisioningService) {
          const response = await http.send(
            provisioningServiceReadRequest(
              record.project.reference,
              service,
              captured,
            ),
            owned,
          );
          owned.throwIfAborted();
          return provisioningServiceConfiguration(service, response);
        }
        const [origin, auth, realtime] = await Promise.all([
          currentOriginal(),
          read("auth"),
          read("realtime"),
        ]);
        owned.throwIfAborted();
        if (!configure || (auth.configured && realtime.configured))
          return Object.freeze({ origin, auth, realtime });
        await Promise.all(
          [auth, realtime].map(async (current) => {
            if (current.configured) return;
            await currentOriginal();
            owned.throwIfAborted();
            const response = await http.send(
              provisioningServicePatchRequest(
                record.project.reference,
                current.service,
                captured,
              ),
              owned,
              current.service === "auth" ? 200 : 204,
            );
            owned.throwIfAborted();
            if (current.service === "auth")
              provisioningServiceConfiguration("auth", response);
          }),
        );
        owned.throwIfAborted();
        const [verifiedOrigin, verifiedAuth, verifiedRealtime] =
          await Promise.all([
            currentOriginal(),
            read("auth"),
            read("realtime"),
          ]);
        owned.throwIfAborted();
        if (!verifiedAuth.configured || !verifiedRealtime.configured)
          throw new DomainError("recovery_required");
        return Object.freeze({
          origin: verifiedOrigin,
          auth: verifiedAuth,
          realtime: verifiedRealtime,
        });
      },
    );
    if (signal.aborted) throw new DomainError("cancelled");
    return result;
  }
  return Object.freeze({
    read(
      origin: unknown,
      record: unknown,
      credential: unknown,
      caller: AbortSignal,
    ) {
      return perform(origin, record, credential, caller, false);
    },
    configure(
      origin: unknown,
      record: unknown,
      credential: unknown,
      caller: AbortSignal,
    ) {
      return perform(origin, record, credential, caller, true);
    },
  });
}
export type ProvisioningServiceCoordinator = ReturnType<
  typeof createProvisioningServiceCoordinator
>;

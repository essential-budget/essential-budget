import { DomainError } from "@essential-budget/core/primitives";
import { provisioningOriginTarget } from "@essential-budget/core/hosted-provisioning-origin";
import {
  prepareProvisioningFunctionStage,
  mergeProvisioningFunctionStages,
  provisioningFunctionStageTerm,
} from "@essential-budget/core/hosted-provisioning-function-stage";
import {
  provisioningFunctionPublicationMetadata,
  provisioningFunctionPublicationResponse,
} from "@essential-budget/core/hosted-provisioning-functions";
import { provisioningFunctionStagePolicyFor } from "./provisioning-function-stage-policy.js";
import { createProvisioningFunctionStageCoordinator } from "./provisioning-function-stage-coordinator.js";
import { createProvisioningManagementHttp } from "./provisioning-management-http.js";
import { provisioningFunctionPublicationRequest } from "./provisioning-function-policy.js";
import type { ProvisioningFunctionStageStore } from "./provisioning-function-stage-store.js";

/**
 * Publishes one complete original set after a fresh claim, then verifies current metadata. Runtime
 * checks remain separate. With a holder it publishes an upgrade term's staged set.
 */
export function createProvisioningFunctionPublisher(
  build: { buildId: string; migrations: unknown; functions: unknown },
  configuration: unknown,
  effects: {
    fetch(
      url: string,
      init: RequestInit & { cache: "no-store" },
    ): Promise<Response>;
  },
  store: Pick<ProvisioningFunctionStageStore, "recover" | "signal">,
  lifetime: AbortSignal,
  holder?: unknown,
) {
  const owner = AbortSignal.any([lifetime, store.signal]),
    policy = provisioningFunctionStagePolicyFor(build, holder),
    coordinator = createProvisioningFunctionStageCoordinator(
      build,
      configuration,
      effects,
      owner,
      holder,
    ),
    http = createProvisioningManagementHttp(configuration, effects),
    recover = store.recover.bind(store);
  return Object.freeze({
    async publish(
      intentInput: unknown,
      credential: unknown,
      caller: AbortSignal,
    ) {
      const expected = prepareProvisioningFunctionStage(intentInput),
        target = provisioningOriginTarget({
          format: 1,
          intent: expected.intent.setup,
          dispatched: true,
          project: expected.intent.project,
        }),
        signal = AbortSignal.any([caller, owner]);
      const result = await http.perform(
        credential,
        signal,
        async (captured, owned) => {
          const original = await coordinator.read(
            target,
            captured,
            owned,
            provisioningFunctionStageTerm(expected.intent),
          );
          policy.requireOriginal(original.origin, target, expected);
          if (original.stage === null) throw new DomainError("not_found");
          const remote = mergeProvisioningFunctionStages(
            expected,
            original.stage,
          );
          const local = await recover(remote, owned);
          owned.throwIfAborted();
          if (local.publication === undefined) {
            provisioningFunctionPublicationMetadata(remote);
            const claimed = await coordinator.claimPublication(
              expected.intent,
              captured,
              owned,
            );
            if (claimed !== null) {
              const descriptor = provisioningFunctionPublicationRequest(
                claimed,
                captured,
              );
              await recover(claimed, owned);
              owned.throwIfAborted();
              const response = await http.send(descriptor, owned);
              owned.throwIfAborted();
              provisioningFunctionPublicationResponse(claimed, response);
            }
          }
          const observed = await coordinator.observePublication(
            expected.intent,
            captured,
            owned,
          );
          await recover(observed, owned);
          owned.throwIfAborted();
          return observed;
        },
      );
      if (signal.aborted) throw new DomainError("cancelled");
      return result;
    },
  });
}
export type ProvisioningFunctionPublisher = ReturnType<
  typeof createProvisioningFunctionPublisher
>;

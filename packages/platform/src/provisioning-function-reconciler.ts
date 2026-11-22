import { DomainError } from "@essential-budget/core/primitives";
import { provisioningOriginTarget } from "@essential-budget/core/hosted-provisioning-origin";
import {
  prepareProvisioningFunctionStage,
  mergeProvisioningFunctionStages,
} from "@essential-budget/core/hosted-provisioning-function-stage";
import { reconcileProvisioningFunctionSet } from "@essential-budget/core/hosted-provisioning-functions";
import { createProvisioningManagementHttp } from "./provisioning-management-http.js";
import { createProvisioningFunctionStageCoordinator } from "./provisioning-function-stage-coordinator.js";
import { createProvisioningFunctionStagePolicy } from "./provisioning-function-stage-policy.js";
import { provisioningFunctionReadRequest } from "./provisioning-function-policy.js";

/** Current original-bound observations only. Neither matching metadata nor this read authorizes activation. */
export function createProvisioningFunctionReconciler(
  build: { buildId: string; migrations: unknown; functions: unknown },
  configuration: unknown,
  effects: {
    fetch(
      url: string,
      init: RequestInit & { cache: "no-store" },
    ): Promise<Response>;
  },
  lifetime: AbortSignal,
) {
  const policy = createProvisioningFunctionStagePolicy(build),
    coordinator = createProvisioningFunctionStageCoordinator(
      build,
      configuration,
      effects,
      lifetime,
    ),
    http = createProvisioningManagementHttp(configuration, effects);
  return Object.freeze({
    async read(intentInput: unknown, credential: unknown, caller: AbortSignal) {
      const expected = prepareProvisioningFunctionStage(intentInput),
        target = provisioningOriginTarget({
          format: 1,
          intent: expected.intent.setup,
          dispatched: true,
          project: expected.intent.project,
        }),
        signal = AbortSignal.any([caller, lifetime]);
      const captured = await http.perform(
        credential,
        signal,
        async (token, owned) => {
          const [original, response] = await Promise.all([
            coordinator.read(target, token, owned),
            http.send(
              provisioningFunctionReadRequest(target.project.reference, token),
              owned,
            ),
          ]);
          owned.throwIfAborted();
          policy.requireOriginal(original.origin, target, expected);
          if (original.stage === null) throw new DomainError("not_found");
          return {
            origin: original.origin,
            stage: mergeProvisioningFunctionStages(expected, original.stage),
            response,
          };
        },
      );
      if (signal.aborted) throw new DomainError("cancelled");
      return Object.freeze({
        origin: captured.origin,
        stage: captured.stage,
        comparison: reconcileProvisioningFunctionSet(
          captured.stage,
          captured.response,
        ),
      });
    },
  });
}
export type ProvisioningFunctionReconciler = ReturnType<
  typeof createProvisioningFunctionReconciler
>;

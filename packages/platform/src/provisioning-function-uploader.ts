import { DomainError } from "@essential-budget/core/primitives";
import { provisioningOriginTarget } from "@essential-budget/core/hosted-provisioning-origin";
import {
  prepareProvisioningFunctionStage,
  mergeProvisioningFunctionStages,
  provisioningFunctionStageTerm,
} from "@essential-budget/core/hosted-provisioning-function-stage";
import { provisioningFunctionUploadReceipt } from "@essential-budget/core/hosted-provisioning-functions";
import { createProvisioningFunctionSubmission } from "./provisioning-function-submission.js";
import { createProvisioningFunctionStageCoordinator } from "./provisioning-function-stage-coordinator.js";
import { createProvisioningManagementHttp } from "./provisioning-management-http.js";
import type { ProvisioningFunctionStageStore } from "./provisioning-function-stage-store.js";

/**
 * One application dispatch per committed remote claim. Public recovery records never grant
 * dispatch. With a holder it stages upgrades in that holder's lease terms, and the store must keep
 * each term's record apart from initial setup's.
 */
export function createProvisioningFunctionUploader(
  build: {
    buildId: string;
    migrations: unknown;
    functions: unknown;
    sources: Readonly<Record<string, string>>;
  },
  configuration: unknown,
  effects: {
    fetch(
      url: string,
      init: RequestInit & { cache: "no-store" },
    ): Promise<Response>;
  },
  store: Pick<ProvisioningFunctionStageStore, "recover" | "observe" | "signal">,
  lifetime: AbortSignal,
  holder?: unknown,
) {
  const submission = createProvisioningFunctionSubmission(build),
    owner = AbortSignal.any([lifetime, store.signal]),
    coordinator = createProvisioningFunctionStageCoordinator(
      build,
      configuration,
      effects,
      owner,
      holder,
    ),
    http = createProvisioningManagementHttp(configuration, effects),
    recover = store.recover.bind(store),
    observe = store.observe.bind(store);
  return Object.freeze({
    async stage(
      intentInput: unknown,
      serviceInput: unknown,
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
      return http.perform(credential, signal, async (captured, owned) => {
        owned.throwIfAborted();
        const descriptor = submission.request(
            expected.intent,
            serviceInput,
            captured,
          ),
          service = descriptor.service;
        async function current() {
          const result = await coordinator.read(
            target,
            captured,
            owned,
            provisioningFunctionStageTerm(expected.intent),
          );
          if (result.stage === null) throw new DomainError("not_found");
          const remote = mergeProvisioningFunctionStages(
              expected,
              result.stage,
            ),
            local = await recover(remote, owned),
            receipt = local.stages[service].receipt;
          owned.throwIfAborted();
          if (receipt !== null && remote.stages[service].receipt === null) {
            const saved = await coordinator.observe(
              expected.intent,
              receipt,
              captured,
              owned,
            );
            return recover(saved, owned);
          }
          return local;
        }
        const original = await current();
        if (original.stages[service].dispatched) return original;
        const body = new FormData();
        body.append("metadata", descriptor.metadata);
        body.append(
          "file",
          new Blob([descriptor.source], { type: "application/javascript" }),
          descriptor.filename,
        );
        const claimed = await coordinator.claim(
          expected.intent,
          service,
          captured,
          owned,
        );
        if (claimed === null) return current();
        await recover(claimed, owned);
        owned.throwIfAborted();
        const response = await http.send(
          {
            url: descriptor.url,
            method: descriptor.method,
            headers: descriptor.headers,
            body,
          },
          owned,
          201,
        );
        owned.throwIfAborted();
        const receipt = provisioningFunctionUploadReceipt(
          claimed,
          service,
          response,
        );
        await observe(expected.intent, receipt, owned);
        owned.throwIfAborted();
        const saved = await coordinator.observe(
          expected.intent,
          receipt,
          captured,
          owned,
        );
        return recover(saved, owned);
      });
    },
  });
}
export type ProvisioningFunctionUploader = ReturnType<
  typeof createProvisioningFunctionUploader
>;

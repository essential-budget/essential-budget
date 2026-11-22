import { DomainError } from "@essential-budget/core/primitives";
import { hostedFileOrigin } from "@essential-budget/core/file-access";
import { hostedFunctionCatalog } from "@essential-budget/core/hosted-function-artifacts";
import {
  requireHostedFunctionRuntimeBinding,
  hostedFunctionRuntimePath,
} from "@essential-budget/core/hosted-function-runtime";
import {
  provisioningFunctionRuntimeExpectations,
  provisioningFunctionRuntimeResponse,
} from "@essential-budget/core/hosted-provisioning-runtime";
import { provisioningIntentSchema } from "@essential-budget/core/hosted-provisioning-project";
import {
  provisioningOriginTarget,
  provisioningMigrationOrigin,
} from "@essential-budget/core/hosted-provisioning-origin";
import { requireProvisioningServiceOriginal } from "@essential-budget/core/hosted-provisioning-services";
import {
  parseProvisioningFunctionStageRecord,
  mergeProvisioningFunctionStages,
} from "@essential-budget/core/hosted-provisioning-function-stage";
import { provisioningManagementConfiguration } from "../provisioning-management-policy.js";
import { createProvisioningManagementHttp } from "../provisioning-management-http.js";
import { createProvisioningFunctionReconciler } from "../provisioning-function-reconciler.js";
import { createProvisioningKeyReader } from "./provisioning-key-reader.js";
import { createHostedServiceExchange } from "./hosted-service-exchange.js";

/** Fresh complete-set observations only; neither returned data nor stored progress authorizes mutation. */
export function createProvisioningRuntimeReader(
  build: {
    buildId: string;
    migrations: unknown;
    functions: unknown;
    runtime: unknown;
  },
  configurationInput: unknown,
  effects: {
    fetch(
      url: string,
      init: RequestInit & { cache: "no-store" },
    ): Promise<Response>;
    randomUUID(): string;
  },
  lifetime: AbortSignal,
) {
  const buildId = provisioningIntentSchema
      .unwrap()
      .shape.buildId.parse(build.buildId),
    binding = requireHostedFunctionRuntimeBinding(
      build.runtime,
      build.functions,
    ),
    configuration = provisioningManagementConfiguration(configurationInput),
    fetch = effects.fetch.bind(effects),
    randomUUID = effects.randomUUID.bind(effects),
    capturedEffects = { fetch },
    http = createProvisioningManagementHttp(configuration, capturedEffects),
    reconciler = createProvisioningFunctionReconciler(
      { buildId, migrations: build.migrations, functions: binding.manifest },
      configuration,
      capturedEffects,
      lifetime,
    ),
    keys = createProvisioningKeyReader(
      buildId,
      configuration,
      capturedEffects,
      lifetime,
    );
  return Object.freeze({
    async read(stageInput: unknown, credential: unknown, caller: AbortSignal) {
      const expected = parseProvisioningFunctionStageRecord(stageInput),
        target = provisioningOriginTarget({
          format: 1,
          intent: expected.intent.setup,
          dispatched: true,
          project: expected.intent.project,
        }),
        origin = provisioningMigrationOrigin(
          {
            format: 1,
            originId: expected.intent.originId,
            createdAt: expected.intent.originCreatedAt,
            intent: expected.intent.setup,
            project: expected.intent.project,
          },
          target,
          buildId,
        ),
        signal = AbortSignal.any([caller, lifetime]);
      requireHostedFunctionRuntimeBinding(binding, expected.intent.manifest);
      const result = await http.perform(
        credential,
        signal,
        async (captured, owned) => {
          async function current() {
            const [observed, material] = await Promise.all([
              reconciler.read(expected.intent, captured, owned),
              keys.read(origin, target, captured, owned),
            ]);
            owned.throwIfAborted();
            requireProvisioningServiceOriginal(
              origin,
              observed.origin,
              target,
              buildId,
            );
            requireProvisioningServiceOriginal(
              observed.origin,
              material.origin,
              target,
              buildId,
            );
            const stage = mergeProvisioningFunctionStages(
              expected,
              observed.stage,
            );
            if (observed.comparison.status !== "matched")
              throw new DomainError("recovery_required");
            return { origin: observed.origin, stage, keys: material.keys };
          }
          const before = await current(),
            expectations = provisioningFunctionRuntimeExpectations(
              before.stage,
              binding,
              hostedFunctionCatalog.map(() => randomUUID()),
            ),
            exchange = createHostedServiceExchange(
              {
                projectReference: target.project.reference,
                ...before.keys,
                timeoutMs: Math.min(configuration.timeoutMs, 10000),
              },
              {
                fetch: (url, init) =>
                  fetch(url, {
                    ...init,
                    cache: "no-store",
                    credentials: "omit",
                    referrerPolicy: "no-referrer",
                  }),
                now: Date.now,
              },
              owned,
            ),
            functions = await Promise.all(
              expectations.map(async (value) => {
                const response = await exchange.send({
                  url:
                    hostedFileOrigin(value.projectReference) +
                    hostedFunctionRuntimePath(value.service),
                  method: "GET",
                  response: {
                    kind: "function-runtime",
                    service: value.service,
                    nonce: value.nonce,
                  },
                });
                owned.throwIfAborted();
                return provisioningFunctionRuntimeResponse(
                  value,
                  response.status,
                  response.body,
                );
              }),
            );
          owned.throwIfAborted();
          const after = await current();
          if (
            before.keys.secretKey !== after.keys.secretKey ||
            before.keys.publishableKey !== after.keys.publishableKey
          )
            throw new DomainError("recovery_required");
          return Object.freeze({
            origin: after.origin,
            stage: mergeProvisioningFunctionStages(before.stage, after.stage),
            functions: Object.freeze(functions),
          });
        },
      );
      if (signal.aborted) throw new DomainError("cancelled");
      return result;
    },
  });
}
export type ProvisioningRuntimeReader = ReturnType<
  typeof createProvisioningRuntimeReader
>;

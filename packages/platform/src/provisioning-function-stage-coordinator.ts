import { DomainError } from "@essential-budget/core/primitives";
import { hostedFunctionServiceSchema } from "@essential-budget/core/hosted-function-artifacts";
import { provisioningOriginTarget } from "@essential-budget/core/hosted-provisioning-origin";
import {
  prepareProvisioningFunctionStage,
  markProvisioningFunctionStageDispatched,
  observeProvisioningFunctionStage,
  parseProvisioningFunctionStageReceipt,
  mergeProvisioningFunctionStages,
  provisioningFunctionStageAction,
  markProvisioningFunctionPublicationDispatched,
  provisioningFunctionPublicationAction,
  provisioningFunctionStageTerm,
  isProvisioningFunctionUpgradeIntent,
  requireProvisioningFunctionUpgradeBaseline,
  type ProvisioningFunctionStageRecord,
} from "@essential-budget/core/hosted-provisioning-function-stage";
import {
  reconcileProvisioningFunctionSet,
  observeProvisioningFunctionPublication,
  observeProvisioningFunctions,
} from "@essential-budget/core/hosted-provisioning-functions";
import { provisioningFunctionReadRequest } from "./provisioning-function-policy.js";
import { createProvisioningManagementHttp } from "./provisioning-management-http.js";
import { createProvisioningOriginCoordinator } from "./provisioning-origin-coordinator.js";
import { provisioningFunctionStagePolicyFor } from "./provisioning-function-stage-policy.js";
import { requireProvisioningMigrationCommit } from "./provisioning-migration-submission.js";

/**
 * A loaded dispatch is recovery evidence. Only this call's exact commit acknowledgment can return a
 * new claim. Without a holder it stages initial setup; with one, it stages upgrades in that
 * holder's lease terms, and each write is fenced by the term its record names.
 */
export function createProvisioningFunctionStageCoordinator(
  build: { buildId: string; migrations: unknown; functions: unknown },
  configuration: unknown,
  effects: {
    fetch(
      url: string,
      init: RequestInit & { cache: "no-store" },
    ): Promise<Response>;
  },
  lifetime: AbortSignal,
  holder?: unknown,
) {
  const policy = provisioningFunctionStagePolicyFor(build, holder),
    http = createProvisioningManagementHttp(configuration, effects),
    origins = createProvisioningOriginCoordinator(
      configuration,
      effects,
      lifetime,
    );
  async function current(
    target: ReturnType<typeof provisioningOriginTarget>,
    term: number | undefined,
    credential: unknown,
    signal: AbortSignal,
  ) {
    const origin = await origins.read(target, credential, signal);
    signal.throwIfAborted();
    const result = await http.send(
      policy.readRequest(origin, target, credential, term),
      signal,
      201,
    );
    signal.throwIfAborted();
    return Object.freeze({
      origin,
      stage: policy.readResult(origin, target, result, term),
    });
  }
  async function commit(
    request: ReturnType<typeof policy.prepareRequest>,
    signal: AbortSignal,
  ) {
    requireProvisioningMigrationCommit(await http.send(request, signal, 201));
    signal.throwIfAborted();
  }
  async function perform<T>(
    intentInput: unknown,
    credential: unknown,
    caller: AbortSignal,
    work: (
      expected: ProvisioningFunctionStageRecord,
      current: ProvisioningFunctionStageRecord | null,
      credential: unknown,
      signal: AbortSignal,
    ) => Promise<T>,
  ) {
    const expected = prepareProvisioningFunctionStage(intentInput),
      target = provisioningOriginTarget({
        format: 1,
        intent: expected.intent.setup,
        dispatched: true,
        project: expected.intent.project,
      }),
      signal = AbortSignal.any([caller, lifetime]);
    const result = await http.perform(
      credential,
      signal,
      async (captured, owned) => {
        const observed = await current(
          target,
          provisioningFunctionStageTerm(expected.intent),
          captured,
          owned,
        );
        policy.requireOriginal(observed.origin, target, expected);
        const record =
          observed.stage === null
            ? null
            : mergeProvisioningFunctionStages(expected, observed.stage);
        owned.throwIfAborted();
        return work(expected, record, captured, owned);
      },
    );
    if (signal.aborted) throw new DomainError("cancelled");
    return result;
  }
  return Object.freeze({
    /** An upgrade read names its term; an initial-setup read names none. */
    read(
      recordInput: unknown,
      credential: unknown,
      caller: AbortSignal,
      term?: number,
    ) {
      const target = provisioningOriginTarget(recordInput),
        signal = AbortSignal.any([caller, lifetime]);
      return http.perform(credential, signal, (captured, owned) =>
        current(target, term, captured, owned),
      );
    },
    prepare(intent: unknown, credential: unknown, caller: AbortSignal) {
      return perform(
        intent,
        credential,
        caller,
        async (expected, record, captured, owned) => {
          if (record !== null) return record;
          // An upgrade starts only while the published set is still exactly its baseline.
          if (isProvisioningFunctionUpgradeIntent(expected.intent)) {
            const reference = expected.intent.project.reference,
              response = await http.send(
                provisioningFunctionReadRequest(reference, captured),
                owned,
              );
            owned.throwIfAborted();
            requireProvisioningFunctionUpgradeBaseline(
              expected.intent,
              observeProvisioningFunctions(
                reference,
                expected.intent.manifest,
                response,
              ),
            );
          }
          await commit(policy.prepareRequest(expected.intent, captured), owned);
          return expected;
        },
      );
    },
    async claim(
      intent: unknown,
      serviceInput: unknown,
      credential: unknown,
      caller: AbortSignal,
    ) {
      const parsed = hostedFunctionServiceSchema.safeParse(serviceInput);
      if (!parsed.success) throw new DomainError("invalid_input");
      const service = parsed.data;
      return perform(
        intent,
        credential,
        caller,
        async (_expected, record, captured, owned) => {
          if (record === null) throw new DomainError("not_found");
          if (
            provisioningFunctionStageAction(record, service) !== "claim-upload"
          )
            return null;
          const claimed = markProvisioningFunctionStageDispatched(
            record,
            service,
          );
          await commit(policy.claimRequest(record, service, captured), owned);
          return claimed;
        },
      );
    },
    async observe(
      intent: unknown,
      receiptInput: unknown,
      credential: unknown,
      caller: AbortSignal,
    ) {
      const receipt = parseProvisioningFunctionStageReceipt(receiptInput);
      return perform(
        intent,
        credential,
        caller,
        async (_expected, record, captured, owned) => {
          if (record === null) throw new DomainError("not_found");
          const observed = observeProvisioningFunctionStage(record, receipt);
          if (record.stages[receipt.service].receipt !== null) return observed;
          await commit(policy.observeRequest(record, receipt, captured), owned);
          return observed;
        },
      );
    },
    claimPublication(
      intent: unknown,
      credential: unknown,
      caller: AbortSignal,
    ) {
      return perform(
        intent,
        credential,
        caller,
        async (_expected, record, captured, owned) => {
          if (record === null) throw new DomainError("not_found");
          if (
            provisioningFunctionPublicationAction(record) !==
            "claim-publication"
          )
            return null;
          const response = await http.send(
            provisioningFunctionReadRequest(
              record.intent.project.reference,
              captured,
            ),
            owned,
          );
          owned.throwIfAborted();
          if (
            reconcileProvisioningFunctionSet(record, response).status !==
            "unpublished"
          )
            throw new DomainError("recovery_required");
          const claimed = markProvisioningFunctionPublicationDispatched(record);
          await commit(policy.claimPublicationRequest(record, captured), owned);
          return claimed;
        },
      );
    },
    observePublication(
      intent: unknown,
      credential: unknown,
      caller: AbortSignal,
    ) {
      return perform(
        intent,
        credential,
        caller,
        async (_expected, record, captured, owned) => {
          if (record === null) throw new DomainError("not_found");
          const response = await http.send(
            provisioningFunctionReadRequest(
              record.intent.project.reference,
              captured,
            ),
            owned,
          );
          owned.throwIfAborted();
          const observed = observeProvisioningFunctionPublication(
            record,
            response,
          );
          if (record.publication!.matched) return observed;
          await commit(
            policy.observePublicationRequest(record, response, captured),
            owned,
          );
          return observed;
        },
      );
    },
  });
}
export type ProvisioningFunctionStageCoordinator = ReturnType<
  typeof createProvisioningFunctionStageCoordinator
>;

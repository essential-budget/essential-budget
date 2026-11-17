import {
  parseProvisioningFirstOwnerHistoryCursor,
  provisioningFirstOwnerHistoryPage,
} from "@essential-budget/core/hosted-provisioning-first-owner-history";
import {
  requireProvisioningFirstOwnerReplacement,
  requireRetiredProvisioningFirstOwner,
  requireProvisioningFirstOwnerReplacementResult,
  requireExactRetiredProvisioningFirstOwner,
  requireProvisioningFirstOwnerSelection,
  requireProvisioningFirstOwnerSelectionResult,
} from "@essential-budget/core/hosted-provisioning-first-owner-recovery";
import { DomainError, uuidSchema } from "@essential-budget/core/primitives";
import { provisioningIntentSchema } from "@essential-budget/core/hosted-provisioning-project";
import {
  provisioningOriginTarget,
  provisioningMigrationOrigin,
} from "@essential-budget/core/hosted-provisioning-origin";
import { requireProvisioningServiceOriginal } from "@essential-budget/core/hosted-provisioning-services";
import {
  parseProvisioningFirstOwnerIntent,
  parseProvisioningFirstOwnerRecord,
  requireProvisioningFirstOwnerIntent,
  mergeProvisioningFirstOwnerRecords,
  provisioningFirstOwnerAction,
} from "@essential-budget/core/hosted-provisioning-first-owner";
import { createProvisioningOriginCoordinator } from "../provisioning-origin-coordinator.js";
import { createProvisioningManagementHttp } from "../provisioning-management-http.js";
import { createProvisioningFirstOwnerPolicy } from "./provisioning-first-owner-policy.js";

/** Protected recovery evidence; only claim's fresh committed result permits an Auth creation attempt. */
export function createProvisioningFirstOwnerJournal(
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
    policy = createProvisioningFirstOwnerPolicy(build),
    origins = createProvisioningOriginCoordinator(
      configuration,
      effects,
      lifetime,
    ),
    http = createProvisioningManagementHttp(configuration, effects);
  async function current(
    expected: ReturnType<typeof provisioningMigrationOrigin>,
    target: ReturnType<typeof provisioningOriginTarget>,
    credential: unknown,
    signal: AbortSignal,
  ) {
    const origin = requireProvisioningServiceOriginal(
      expected,
      await origins.read(target, credential, signal),
      target,
      buildId,
    );
    signal.throwIfAborted();
    const exists = policy.catalogResult(
      await http.send(
        policy.catalogRequest(origin, target, credential),
        signal,
        201,
      ),
    );
    signal.throwIfAborted();
    const owner = exists
      ? policy.readResult(
          origin,
          target,
          await http.send(
            policy.readRequest(origin, target, credential),
            signal,
            201,
          ),
        )
      : null;
    signal.throwIfAborted();
    return Object.freeze({ origin, owner });
  }
  async function readRetired(
    origin: ReturnType<typeof provisioningMigrationOrigin>,
    target: ReturnType<typeof provisioningOriginTarget>,
    requestId: string,
    credential: unknown,
    signal: AbortSignal,
  ) {
    const exists = policy.catalogResult(
      await http.send(
        policy.historyCatalogRequest(origin, target, credential),
        signal,
        201,
      ),
    );
    signal.throwIfAborted();
    if (!exists) return null;
    const value = await http.send(
      policy.historyRequest(origin, target, requestId, credential),
      signal,
      201,
    );
    signal.throwIfAborted();
    return policy.historyResult(origin, target, requestId, value);
  }
  async function perform<T>(
    originInput: unknown,
    recordInput: unknown,
    credential: unknown,
    caller: AbortSignal,
    work: (
      observed: Awaited<ReturnType<typeof current>>,
      target: ReturnType<typeof provisioningOriginTarget>,
      credential: unknown,
      signal: AbortSignal,
    ) => Promise<T>,
  ) {
    const target = provisioningOriginTarget(recordInput),
      expected = provisioningMigrationOrigin(originInput, target, buildId),
      signal = AbortSignal.any([caller, lifetime]);
    const result = await http.perform(
      credential,
      signal,
      async (captured, owned) =>
        work(
          await current(expected, target, captured, owned),
          target,
          captured,
          owned,
        ),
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
      return perform(
        origin,
        record,
        credential,
        caller,
        async (observed) => observed,
      );
    },
    prepare(
      origin: unknown,
      record: unknown,
      intentInput: unknown,
      credential: unknown,
      caller: AbortSignal,
    ) {
      const intent = parseProvisioningFirstOwnerIntent(intentInput);
      policy.requireOriginal(origin, record, intent);
      return perform(
        origin,
        record,
        credential,
        caller,
        async (observed, target, captured, owned) => {
          if (observed.owner !== null)
            requireProvisioningFirstOwnerIntent(observed.owner, intent);
          const response = await http.send(
            policy.prepareRequest(observed.origin, target, intent, captured),
            owned,
            201,
          );
          owned.throwIfAborted();
          const prepared = policy.prepareResult(
            observed.origin,
            target,
            intent,
            response,
          );
          return observed.owner === null
            ? prepared
            : mergeProvisioningFirstOwnerRecords(observed.owner, prepared);
        },
      );
    },
    history(
      origin: unknown,
      record: unknown,
      cursorInput: unknown,
      credential: unknown,
      caller: AbortSignal,
    ) {
      const cursor = parseProvisioningFirstOwnerHistoryCursor(cursorInput);
      return perform(
        origin,
        record,
        credential,
        caller,
        async (observed, target, captured, owned) => {
          const exists = policy.catalogResult(
            await http.send(
              policy.historyCatalogRequest(observed.origin, target, captured),
              owned,
              201,
            ),
          );
          owned.throwIfAborted();
          if (!exists) {
            if (cursor !== null) throw new DomainError("recovery_required");
            return provisioningFirstOwnerHistoryPage([], null);
          }
          const response = await http.send(
            policy.historyPageRequest(
              observed.origin,
              target,
              cursor,
              captured,
            ),
            owned,
            201,
          );
          owned.throwIfAborted();
          return policy.historyPageResult(
            observed.origin,
            target,
            cursor,
            response,
          );
        },
      );
    },
    readAttempt(
      origin: unknown,
      record: unknown,
      requestIdInput: unknown,
      credential: unknown,
      caller: AbortSignal,
    ) {
      const parsed = uuidSchema.safeParse(requestIdInput);
      if (!parsed.success) throw new DomainError("invalid_input");
      return perform(
        origin,
        record,
        credential,
        caller,
        async (observed, target, captured, owned) =>
          readRetired(observed.origin, target, parsed.data, captured, owned),
      );
    },
    replace(
      origin: unknown,
      record: unknown,
      previousInput: unknown,
      intentInput: unknown,
      credential: unknown,
      caller: AbortSignal,
    ) {
      const expected = parseProvisioningFirstOwnerRecord(previousInput),
        intent = requireProvisioningFirstOwnerReplacement(
          expected,
          intentInput,
        );
      policy.requireOriginal(origin, record, expected.intent);
      return perform(
        origin,
        record,
        credential,
        caller,
        async (observed, target, captured, owned) => {
          if (observed.owner === null) throw new DomainError("not_found");
          let previous: ReturnType<typeof parseProvisioningFirstOwnerRecord>;
          if (observed.owner.intent.requestId === expected.intent.requestId) {
            previous = mergeProvisioningFirstOwnerRecords(
              expected,
              observed.owner,
            );
          } else {
            requireProvisioningFirstOwnerIntent(observed.owner, intent);
            const retired = await readRetired(
              observed.origin,
              target,
              expected.intent.requestId,
              captured,
              owned,
            );
            if (retired === null) throw new DomainError("recovery_required");
            previous = requireRetiredProvisioningFirstOwner(
              expected,
              retired,
            ).owner;
          }
          const response = await http.send(
            policy.replacementRequest(
              observed.origin,
              target,
              previous,
              intent,
              captured,
            ),
            owned,
            201,
          );
          owned.throwIfAborted();
          const replacement = policy.replacementResult(
            previous,
            intent,
            response,
          );
          return observed.owner.intent.requestId === intent.requestId
            ? requireProvisioningFirstOwnerReplacementResult(
                previous,
                intent,
                replacement.retired,
                mergeProvisioningFirstOwnerRecords(
                  observed.owner,
                  replacement.current,
                ),
              )
            : replacement;
        },
      );
    },
    completeAttempt(
      origin: unknown,
      record: unknown,
      previousInput: unknown,
      selectedInput: unknown,
      credential: unknown,
      caller: AbortSignal,
    ) {
      const expected = parseProvisioningFirstOwnerRecord(previousInput),
        selected = requireProvisioningFirstOwnerSelection(
          expected,
          selectedInput,
        );
      policy.requireOriginal(origin, record, expected.intent);
      return perform(
        origin,
        record,
        credential,
        caller,
        async (observed, target, captured, owned) => {
          if (observed.owner === null) throw new DomainError("not_found");
          const archived = await readRetired(
            observed.origin,
            target,
            selected.owner.intent.requestId,
            captured,
            owned,
          );
          if (archived === null) throw new DomainError("recovery_required");
          requireExactRetiredProvisioningFirstOwner(selected, archived);
          let previous: ReturnType<typeof parseProvisioningFirstOwnerRecord>;
          if (observed.owner.intent.requestId === expected.intent.requestId) {
            previous = mergeProvisioningFirstOwnerRecords(
              expected,
              observed.owner,
            );
          } else {
            mergeProvisioningFirstOwnerRecords(selected.owner, observed.owner);
            if (observed.owner.provisionedAt === null)
              throw new DomainError("recovery_required");
            const retired = await readRetired(
              observed.origin,
              target,
              expected.intent.requestId,
              captured,
              owned,
            );
            if (retired === null) throw new DomainError("recovery_required");
            previous = requireRetiredProvisioningFirstOwner(
              expected,
              retired,
            ).owner;
          }
          const response = await http.send(
            policy.selectionRequest(
              observed.origin,
              target,
              previous,
              selected,
              captured,
            ),
            owned,
            201,
          );
          owned.throwIfAborted();
          const result = policy.selectionResult(previous, selected, response);
          return observed.owner.intent.requestId ===
            selected.owner.intent.requestId
            ? requireProvisioningFirstOwnerSelectionResult(
                previous,
                selected,
                result.retired,
                result.selected,
                mergeProvisioningFirstOwnerRecords(
                  observed.owner,
                  result.current,
                ),
              )
            : result;
        },
      );
    },
    finalize(
      origin: unknown,
      record: unknown,
      ownerInput: unknown,
      credential: unknown,
      caller: AbortSignal,
    ) {
      const expected = parseProvisioningFirstOwnerRecord(ownerInput);
      policy.requireOriginal(origin, record, expected.intent);
      if (!expected.dispatched) throw new DomainError("invalid_input");
      return perform(
        origin,
        record,
        credential,
        caller,
        async (observed, target, captured, owned) => {
          if (observed.owner === null) throw new DomainError("not_found");
          const previous = mergeProvisioningFirstOwnerRecords(
              expected,
              observed.owner,
            ),
            response = await http.send(
              policy.finalizeRequest(
                observed.origin,
                target,
                previous,
                captured,
              ),
              owned,
              201,
            );
          owned.throwIfAborted();
          return policy.finalizeResult(previous, response);
        },
      );
    },
    claim(
      origin: unknown,
      record: unknown,
      ownerInput: unknown,
      credential: unknown,
      caller: AbortSignal,
    ) {
      const expected = parseProvisioningFirstOwnerRecord(ownerInput);
      policy.requireOriginal(origin, record, expected.intent);
      return perform(
        origin,
        record,
        credential,
        caller,
        async (observed, target, captured, owned) => {
          if (observed.owner === null) throw new DomainError("not_found");
          const previous = mergeProvisioningFirstOwnerRecords(
            expected,
            observed.owner,
          );
          if (provisioningFirstOwnerAction(previous) !== "claim-auth")
            return null;
          const response = await http.send(
            policy.claimRequest(observed.origin, target, previous, captured),
            owned,
            201,
          );
          owned.throwIfAborted();
          return policy.claimResult(previous, response);
        },
      );
    },
  });
}
export type ProvisioningFirstOwnerJournal = ReturnType<
  typeof createProvisioningFirstOwnerJournal
>;

import { DomainError } from "@essential-budget/core/primitives";
import { parseProvisioningIntent } from "@essential-budget/core/hosted-provisioning-project";
import {
  parseProvisioningProjectRecord,
  mergeProvisioningProjectRecords,
  observeProvisioningProject,
  provisioningStorageFailure,
} from "@essential-budget/core/hosted-provisioning-recovery";
import { findProvisioningProjectCandidate } from "@essential-budget/core/hosted-provisioning-discovery";
import {
  provisioningCreationReview,
  parseProvisioningCreationApproval,
  requireProvisioningCreationApproval,
} from "@essential-budget/core/hosted-provisioning-review";
import {
  provisioningManagementCredential,
  provisioningManagementConfiguration,
} from "./provisioning-management-policy.js";
import { createProvisioningManagementReader } from "./provisioning-management-reader.js";
import { createProvisioningProjectCreation } from "./provisioning-project-creation.js";
import { interruptible } from "./async-request.js";
import type { ProvisioningProjectStore } from "./provisioning-project-store.js";

/** Owns creation dispatch, public observations and read-only recovery; it performs no bootstrap writes. */
export function createProvisioningProjectCoordinator(
  configurationInput: unknown,
  effects: {
    store: Pick<
      ProvisioningProjectStore,
      "signal" | "prepare" | "read" | "claim" | "observe"
    >;
    fetch(
      url: string,
      init: RequestInit & { cache: "no-store" },
    ): Promise<Response>;
    random: Pick<typeof globalThis.crypto, "getRandomValues">;
  },
  lifetime: AbortSignal,
) {
  const configuration = provisioningManagementConfiguration(configurationInput),
    reader = createProvisioningManagementReader(configuration, effects),
    creator = createProvisioningProjectCreation(configuration, effects),
    store = effects.store,
    prepare = store.prepare.bind(store),
    read = store.read.bind(store),
    claim = store.claim.bind(store),
    observe = store.observe.bind(store),
    owner = AbortSignal.any([lifetime, store.signal]);

  async function perform<T>(
    credentialInput: unknown,
    caller: AbortSignal,
    work: (
      credential: ReturnType<typeof provisioningManagementCredential>,
      signal: AbortSignal,
    ) => Promise<T>,
  ): Promise<T> {
    const credential = provisioningManagementCredential(credentialInput),
      cleanup = new AbortController(),
      timeout = AbortSignal.timeout(configuration.timeoutMs),
      signal = AbortSignal.any([owner, caller, timeout, cleanup.signal]);
    try {
      signal.throwIfAborted();
      const result = await interruptible(work(credential, signal), signal);
      signal.throwIfAborted();
      return result;
    } catch (error) {
      if (owner.aborted || caller.aborted) throw new DomainError("cancelled");
      if (timeout.aborted) throw new DomainError("retry_later");
      if (error instanceof DomainError && error.code === "denied")
        throw new DomainError("denied");
      throw provisioningStorageFailure(error);
    } finally {
      cleanup.abort();
    }
  }

  async function currentReview(
    intent: ReturnType<typeof parseProvisioningIntent>,
    credential: unknown,
    signal: AbortSignal,
  ) {
    const [organization, regions] = await Promise.all([
      reader.organization(intent.organizationSlug, credential, signal),
      reader.regions(intent.organizationSlug, credential, signal),
    ]);
    signal.throwIfAborted();
    return provisioningCreationReview(intent, organization, regions);
  }

  return Object.freeze({
    review(intentInput: unknown, credential: unknown, signal: AbortSignal) {
      const intent = parseProvisioningIntent(intentInput);
      return perform(credential, signal, (captured, owned) =>
        currentReview(intent, captured, owned),
      );
    },
    create(approvalInput: unknown, credential: unknown, signal: AbortSignal) {
      const approval = parseProvisioningCreationApproval(approvalInput);
      return perform(credential, signal, async (captured, owned) => {
        const current = await currentReview(
          approval.review.intent,
          captured,
          owned,
        );
        const { intent } = requireProvisioningCreationApproval(
          approval,
          current,
        );
        await prepare(intent, owned);
        owned.throwIfAborted();
        const committed = await claim(intent, owned);
        owned.throwIfAborted();
        if (committed === null)
          throw new DomainError("duplicate_request_mismatch");
        const project = await creator.create(committed, captured, owned);
        owned.throwIfAborted();
        return observe(intent, project.identity, owned);
      });
    },
    reconcile(intentInput: unknown, credential: unknown, signal: AbortSignal) {
      const intent = parseProvisioningIntent(intentInput);
      return perform(credential, signal, async (captured, owned) => {
        const stored = await read(intent.runId, owned);
        owned.throwIfAborted();
        if (stored === null) throw new DomainError("not_found");
        const record = mergeProvisioningProjectRecords(
          parseProvisioningProjectRecord({
            format: 1,
            intent,
            dispatched: false,
            project: null,
          }),
          stored,
        );
        if (!record.dispatched)
          return Object.freeze({ status: "prepared" as const, record });
        let reference = record.project?.reference;
        if (reference === undefined) {
          const discovery = await reader.projects(
            intent.organizationSlug,
            captured,
            owned,
          );
          const candidate = findProvisioningProjectCandidate(intent, discovery);
          if (candidate.status !== "candidate")
            return Object.freeze({ status: candidate.status, record });
          reference = candidate.reference;
        }
        const project = await reader.project(reference, captured, owned);
        // Direct identity correlation is still only an observation, never creation ownership.
        const observation = observeProvisioningProject(
          record,
          project.identity,
        );
        owned.throwIfAborted();
        const observed = await observe(intent, observation.project, owned);
        owned.throwIfAborted();
        const health = await reader.health(reference, captured, owned);
        return Object.freeze({
          status: "observed" as const,
          record: observed,
          projectStatus: project.status,
          health,
        });
      });
    },
  });
}
export type ProvisioningProjectCoordinator = ReturnType<
  typeof createProvisioningProjectCoordinator
>;

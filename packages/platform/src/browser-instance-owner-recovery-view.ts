import { instanceOwnerRecoveryScopeSchema } from "@essential-budget/core/instance-owner-recovery-state";
import { platformError } from "@essential-budget/core/errors";
import { createInstanceOwnerRecoveryLookupSession } from "./instance-owner-recovery-lookup-session.js";
import { createInstanceOwnerRecoverySession } from "./instance-owner-recovery-session.js";
import { createBrowserInstanceOwnerRecoveryJournal } from "./instance-owner-recovery-journal.js";
import { createBrowserInstanceInvitationTokens } from "./browser-instance-invitation-tokens.js";
import type { InstanceOwnerRecoveryTransport } from "./hosted-instance-owner-recovery.js";
import type { ReadBatches } from "./read-batches.js";

/** Current eligible selection and private grant material share one selected-connection view. */
export function createBrowserInstanceOwnerRecoveryView(input: {
  scope: unknown;
  lifetime: AbortSignal;
  storage: Storage;
  transport: InstanceOwnerRecoveryTransport;
  readBatches?: ReadBatches;
  tokens?: { generate(signal: AbortSignal): unknown };
}) {
  const parsed = instanceOwnerRecoveryScopeSchema.safeParse(input.scope);
  if (!parsed.success) throw platformError("invalid_input");
  const scope = parsed.data,
    parent = input.lifetime,
    lifetime = new AbortController();
  if (parent.aborted) lifetime.abort();
  let closed = false,
    retiring = false;
  const grants = createInstanceOwnerRecoverySession({
    scope,
    lifetime: lifetime.signal,
    transport: input.transport,
    journal: createBrowserInstanceOwnerRecoveryJournal(input.storage, scope),
    tokens: input.tokens ?? createBrowserInstanceInvitationTokens(),
    ...(input.readBatches ? { readBatches: input.readBatches } : {}),
  });
  const lookup = createInstanceOwnerRecoveryLookupSession({
    projectReference: scope.projectReference,
    lifetime: lifetime.signal,
    transport: input.transport,
    ...(input.readBatches ? { readBatches: input.readBatches } : {}),
  });
  function active() {
    if (closed || retiring || parent.aborted) throw platformError("cancelled");
  }
  function close() {
    if (closed || retiring) return;
    retiring = true;
    try {
      try {
        grants.close();
      } finally {
        lookup.close();
      }
    } finally {
      retiring = false;
    }
  }
  function dispose() {
    if (closed) return;
    closed = true;
    parent.removeEventListener("abort", dispose);
    lifetime.abort();
    try {
      grants.dispose();
    } finally {
      lookup.dispose();
    }
  }
  parent.addEventListener("abort", dispose, { once: true });
  if (parent.aborted) dispose();
  return Object.freeze({
    getSnapshot: grants.getSnapshot,
    subscribe: grants.subscribe,
    ownerLookup: Object.freeze({
      getSnapshot: lookup.getSnapshot,
      subscribe: lookup.subscribe,
      lookup(request: unknown, options: { signal?: AbortSignal } = {}) {
        try {
          active();
          retiring = true;
          try {
            grants.close();
          } finally {
            retiring = false;
          }
          active();
          return lookup.lookup(request, options);
        } catch (failure) {
          return Promise.reject(failure);
        }
      },
    }),
    issue(
      requestId: unknown,
      credential: unknown,
      options: { signal?: AbortSignal } = {},
    ) {
      try {
        active();
        const selection = lookup.getSnapshot();
        if (selection.status !== "ready" || selection.result === null)
          throw platformError("retry_later");
        return grants.issue(requestId, selection.result, credential, options);
      } catch (failure) {
        return Promise.reject(failure);
      }
    },
    recover() {
      active();
      return grants.recover();
    },
    checkOriginal(
      instanceId: unknown,
      requestId: unknown,
      credential: unknown,
      options: { signal?: AbortSignal } = {},
    ) {
      try {
        active();
        return grants.checkOriginal(instanceId, requestId, credential, options);
      } catch (failure) {
        return Promise.reject(failure);
      }
    },
    repairReceipt(
      instanceId: unknown,
      requestId: unknown,
      options: { signal?: AbortSignal } = {},
    ) {
      try {
        active();
        return grants.repairReceipt(instanceId, requestId, options);
      } catch (failure) {
        return Promise.reject(failure);
      }
    },
    issuedMaterial(instanceId: unknown, requestId: unknown, now: unknown) {
      active();
      return grants.issuedMaterial(instanceId, requestId, now);
    },
    close,
    dispose,
  });
}
export type BrowserInstanceOwnerRecoveryView = ReturnType<
  typeof createBrowserInstanceOwnerRecoveryView
>;

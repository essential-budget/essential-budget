import {
  sessionContextSchema,
  type SessionContext,
} from "@essential-budget/core";
import {
  platformError,
  type PlatformError,
} from "@essential-budget/core/errors";
import { createInstanceMemberLookupSession } from "./instance-member-lookup-session.js";
import { createInstanceMemberResetIssueSession } from "./instance-member-reset-issue-session.js";
import { createBrowserInstanceMemberResetIssueJournal } from "./instance-member-reset-issue-journal.js";
import { createBrowserInstanceInvitationTokens } from "./browser-instance-invitation-tokens.js";
import type { DataAdapter } from "./data-adapter.js";
import type { ReadBatches } from "./read-batches.js";

/** Current selection and grant material share one administrator view and session lifetime. */
export function createBrowserInstanceMemberReset(input: {
  context: SessionContext;
  projectReference: string;
  lifetime: AbortSignal;
  storage: Storage;
  data: Pick<
    DataAdapter,
    | "lookupInstanceMember"
    | "issueInstanceMemberReset"
    | "readInstanceMemberResetIssue"
  >;
  readBatches: ReadBatches;
  tokens?: { generate(signal: AbortSignal): unknown };
  invalidated(error: PlatformError): void;
}) {
  const parsed = sessionContextSchema.safeParse(input.context);
  if (!parsed.success) throw platformError("invalid_input");
  const context = Object.freeze(parsed.data);
  if (context.mode !== "hosted") throw platformError("capability_unavailable");
  const parent = input.lifetime,
    lifetime = new AbortController(),
    invalidated = input.invalidated.bind(input);
  if (parent.aborted) lifetime.abort();
  let closed = false,
    retiring = false;
  const journal = createBrowserInstanceMemberResetIssueJournal(input.storage, {
    projectReference: input.projectReference,
    instanceId: context.instanceId,
    actorId: context.userId,
  });
  const grants = createInstanceMemberResetIssueSession({
    context,
    projectReference: input.projectReference,
    lifetime: lifetime.signal,
    data: input.data,
    journal,
    readBatches: input.readBatches,
    // Both protocols use the existing captured 32-byte CSPRNG and canonical digest primitive.
    tokens: input.tokens ?? createBrowserInstanceInvitationTokens(),
    invalidated: retire,
  });
  const lookup = createInstanceMemberLookupSession({
    context,
    lifetime: lifetime.signal,
    data: input.data,
    readBatches: input.readBatches,
  });
  const stopLookup = lookup.subscribe(() => {
    if (closed || retiring) return;
    const state = lookup.getSnapshot();
    if (state.status === "denied")
      retire(state.error ?? platformError("denied"));
  });
  function active() {
    if (closed || retiring || parent.aborted) throw platformError("cancelled");
  }
  function retire(error: PlatformError) {
    if (closed) return;
    dispose();
    try {
      invalidated(error);
    } catch {
      /* Retirement remains final. */
    }
  }
  function close() {
    if (closed || retiring) return;
    retiring = true;
    try {
      grants.close();
      lookup.close();
    } finally {
      retiring = false;
    }
  }
  function dispose() {
    if (closed) return;
    closed = true;
    stopLookup();
    parent.removeEventListener("abort", dispose);
    lifetime.abort();
    grants.dispose();
    lookup.dispose();
  }
  parent.addEventListener("abort", dispose, { once: true });
  if (parent.aborted) dispose();
  return Object.freeze({
    getSnapshot: grants.getSnapshot,
    subscribe: grants.subscribe,
    memberLookup: Object.freeze({
      getSnapshot: lookup.getSnapshot,
      subscribe: lookup.subscribe,
      lookup(request: unknown) {
        try {
          active();
          retiring = true;
          try {
            grants.close();
          } finally {
            retiring = false;
          }
          active();
          return lookup.lookup(request);
        } catch (failure) {
          return Promise.reject(failure);
        }
      },
    }),
    issue(requestId: unknown, options: { signal?: AbortSignal } = {}) {
      try {
        active();
        const selected = lookup.getSnapshot();
        if (selected.status !== "ready" || selected.result === null)
          throw platformError("retry_later");
        return grants.issue(requestId, selected.result, options);
      } catch (failure) {
        return Promise.reject(failure);
      }
    },
    recover() {
      active();
      return grants.recover();
    },
    checkOriginal(requestId: unknown, options: { signal?: AbortSignal } = {}) {
      try {
        active();
        return grants.checkOriginal(requestId, options);
      } catch (failure) {
        return Promise.reject(failure);
      }
    },
    issuedMaterial(requestId: unknown, now: unknown) {
      active();
      return grants.issuedMaterial(requestId, now);
    },
    close,
    dispose,
  });
}
export type BrowserInstanceMemberReset = ReturnType<
  typeof createBrowserInstanceMemberReset
>;

import {
  countSchema,
  sessionContextSchema,
  type SessionContext,
} from "@essential-budget/core";
import {
  platformError,
  type PlatformError,
} from "@essential-budget/core/errors";
import type { DataAdapter } from "./data-adapter.js";
import type { ReadBatches } from "./read-batches.js";
import { createInstanceInvitationSession } from "./instance-invitation-session.js";
import { createBrowserInstanceInvitationJournal } from "./instance-invitation-journal.js";
import { createBrowserInstanceInvitationTokens } from "./browser-instance-invitation-tokens.js";

/** Lazy administration belongs to one authenticated administrator lifetime. */
export function createBrowserInstanceInvitationSession(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  projectReference: string;
  storage: Storage;
  data: Pick<
    DataAdapter,
    "readInstanceInvitations" | "mutateInstanceInvitation"
  >;
  readBatches: ReadBatches;
  tokens?: { generate(signal: AbortSignal): unknown };
  invalidated(error: PlatformError): void;
}) {
  const context = Object.freeze(sessionContextSchema.parse(input.context));
  if (context.mode !== "hosted") throw platformError("capability_unavailable");
  const parent = input.lifetime,
    lifetime = new AbortController(),
    invalidated = input.invalidated.bind(input);
  if (parent.aborted) lifetime.abort();
  const owner = createInstanceInvitationSession({
    context,
    lifetime: lifetime.signal,
    data: input.data,
    readBatches: input.readBatches,
    journal: createBrowserInstanceInvitationJournal(
      input.storage,
      input.projectReference,
      context,
    ),
    tokens: input.tokens ?? createBrowserInstanceInvitationTokens(),
  });
  let closed = false,
    observed = false;
  const stop = owner.subscribe(() => {
    const state = owner.getSnapshot();
    if (closed) return;
    // Explicit recovery also reconciles a current view without an initial refresh.
    if (state.status === "ready") observed = true;
    if (state.status !== "denied") return;
    const failure = state.readError ?? platformError("denied");
    dispose();
    invalidated(failure);
  });
  function dispose() {
    if (closed) return;
    closed = true;
    observed = false;
    parent.removeEventListener("abort", dispose);
    stop();
    lifetime.abort();
    owner.dispose();
  }
  parent.addEventListener("abort", dispose, { once: true });
  if (parent.aborted) dispose();
  return Object.freeze({
    getSnapshot: owner.getSnapshot,
    subscribe: owner.subscribe,
    recover: owner.recover,
    issue: owner.issue,
    revoke: owner.revoke,
    retry: owner.retry,
    linkMaterial: owner.linkMaterial,
    loadMore: owner.loadMore,
    refresh(revision = 0) {
      if (closed) return Promise.reject(platformError("cancelled"));
      const parsed = countSchema.safeParse(revision);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      observed = true;
      return owner.refresh(parsed.data);
    },
    refreshObserved(revision = 0) {
      if (closed) return Promise.reject(platformError("cancelled"));
      const parsed = countSchema.safeParse(revision);
      if (!parsed.success)
        return Promise.reject(platformError("invalid_input"));
      return observed
        ? owner.refresh(parsed.data).then(() => {})
        : Promise.resolve();
    },
    close() {
      if (closed) return;
      observed = false;
      owner.close();
    },
    dispose,
  });
}
export type BrowserInstanceInvitationSession = ReturnType<
  typeof createBrowserInstanceInvitationSession
>;

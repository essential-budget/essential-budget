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
import { createNotificationReadSession } from "./notification-read-session.js";
import { createBrowserNotificationReadJournal } from "./notification-read-journal.js";

/** Browser-owned history and recovery are independent of budget navigation and invitation consent. */
export function createPersonalNotificationsSession(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  projectReference: string;
  storage: Storage;
  data: Pick<DataAdapter, "readNotificationInbox" | "markNotificationsRead">;
  readBatches: ReadBatches;
  invalidated(error: PlatformError): void;
}) {
  const context = Object.freeze(sessionContextSchema.parse(input.context));
  if (context.mode !== "hosted") throw platformError("capability_unavailable");
  const parent = input.lifetime,
    lifetime = new AbortController(),
    invalidated = input.invalidated.bind(input);
  const owner = createNotificationReadSession({
    context,
    lifetime: lifetime.signal,
    data: input.data,
    readBatches: input.readBatches,
    journal: createBrowserNotificationReadJournal(
      input.storage,
      input.projectReference,
      context,
    ),
  });
  let closed = false,
    observed = false;
  const stop = owner.subscribe(() => {
    const state = owner.getSnapshot();
    if (closed || state.status !== "denied") return;
    const failure = state.refreshError ?? platformError("denied");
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
    dismissConflict: owner.dismissConflict,
    markRead: owner.markRead,
    markMany: owner.markMany,
    retry: owner.retry,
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
      observed = false;
      owner.close();
    },
    dispose,
  });
}
export type PersonalNotificationsSession = ReturnType<
  typeof createPersonalNotificationsSession
>;

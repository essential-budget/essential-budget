import {
  assembleNotificationInboxPages,
  countSchema,
  notificationInboxPageSchema,
  sessionContextSchema,
  type NotificationInboxPage,
  type NotificationInboxRequest,
  type NotificationInboxSnapshot,
  type SessionContext,
} from "@essential-budget/core";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import { interruptible } from "./async-request.js";
import type { DataAdapter } from "./data-adapter.js";
import type { ReadBatches } from "./read-batches.js";

type State = Readonly<{
  status: "idle" | "loading" | "ready" | "denied" | "error" | "closed";
  inbox: NotificationInboxSnapshot | null;
  error: PlatformError | null;
}>;
type Reading = {
  kind: "refresh" | "more";
  controller: AbortController;
  promise: Promise<NotificationInboxSnapshot>;
};

/** One private paginated history per instance and person; current authority stays in SQL. */
export function createNotificationInboxSession(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  data: Pick<DataAdapter, "readNotificationInbox">;
  readBatches?: ReadBatches;
}) {
  const context = Object.freeze(sessionContextSchema.parse(input.context));
  if (context.mode !== "hosted") throw platformError("capability_unavailable");
  const parent = input.lifetime;
  const read = input.data.readNotificationInbox.bind(input.data);
  const schedule = input.readBatches?.run.bind(input.readBatches);
  const events = new EventTarget();
  const listeners = new Set<() => void>();
  let state: State = Object.freeze({
    status: "idle",
    inbox: null,
    error: null,
  });
  let pages: NotificationInboxPage[] = [];
  let reading: Reading | undefined;
  let minimumRevision = 0;
  let closed = false;

  function publish(next: State) {
    state = Object.freeze(next);
    events.dispatchEvent(new Event("change"));
  }
  const current = (operation: Reading) =>
    !closed && reading === operation && !operation.controller.signal.aborted;

  function begin(
    kind: Reading["kind"],
    previous: NotificationInboxSnapshot | null,
  ) {
    const prior = reading;
    const base = kind === "refresh" ? [] : pages;
    const request: NotificationInboxRequest = Object.freeze({
      after: previous?.nextAfter ?? null,
      expectedScopeRevision: previous?.scopeRevision ?? null,
    });
    if (kind === "refresh") pages = [];
    async function load() {
      if (!current(operation)) throw platformError("cancelled");
      const raw = await interruptible(
        read(context, request, { signal: operation.controller.signal }),
        operation.controller.signal,
      );
      if (!current(operation)) throw platformError("cancelled");
      const page = notificationInboxPageSchema.parse(raw);
      const nextPages = [...base, page];
      const inbox = assembleNotificationInboxPages(nextPages, context.userId);
      if (inbox.scopeRevision < minimumRevision)
        throw platformError("retry_later");
      minimumRevision = inbox.scopeRevision;
      pages = nextPages;
      publish({ status: "ready", inbox, error: null });
      if (!current(operation)) throw platformError("cancelled");
      if (inbox.scopeRevision < minimumRevision)
        throw platformError("retry_later");
      return inbox;
    }
    const promise: Promise<NotificationInboxSnapshot> = Promise.resolve()
      .then(async () => {
        if (prior) await prior.promise.catch(() => {});
        if (!current(operation)) throw platformError("cancelled");
        return schedule ? schedule(load, operation.controller.signal) : load();
      })
      .catch((failure: unknown) => {
        if (!current(operation)) throw platformError("cancelled");
        const parsed = platformErrorSchema.safeParse(failure);
        const error = parsed.success
          ? parsed.data
          : platformError("retry_later");
        pages = [];
        publish({
          status: ["denied", "unauthenticated", "membership_required"].includes(
            error.code,
          )
            ? "denied"
            : "error",
          inbox: null,
          error,
        });
        throw error;
      })
      .finally(() => {
        operation.controller.abort();
        if (reading === operation) reading = undefined;
      });
    const operation: Reading = {
      kind,
      controller: new AbortController(),
      promise,
    };
    reading = operation;
    prior?.controller.abort();
    if (current(operation))
      publish({ status: "loading", inbox: previous, error: null });
    return promise;
  }
  function refresh(revision = 0): Promise<NotificationInboxSnapshot> {
    if (closed) return Promise.reject(platformError("cancelled"));
    const parsed = countSchema.safeParse(revision);
    if (!parsed.success) return Promise.reject(platformError("invalid_input"));
    minimumRevision = Math.max(minimumRevision, parsed.data);
    const active = reading;
    if (active?.kind === "refresh" && !active.controller.signal.aborted) {
      if (state.inbox && state.inbox.scopeRevision < minimumRevision)
        publish({ status: "loading", inbox: null, error: null });
      return active.promise;
    }
    return begin("refresh", null);
  }
  function loadMore(): Promise<NotificationInboxSnapshot> {
    if (closed) return Promise.reject(platformError("cancelled"));
    if (reading && !reading.controller.signal.aborted) return reading.promise;
    if (!state.inbox) return Promise.reject(platformError("invalid_input"));
    if (state.inbox.nextAfter === null) return Promise.resolve(state.inbox);
    return begin("more", state.inbox);
  }
  function close() {
    if (closed) return;
    const previous = state;
    reading?.controller.abort();
    if (closed || state !== previous) return;
    pages = [];
    publish({ status: "idle", inbox: null, error: null });
  }
  function invalidate(failure: unknown) {
    if (closed) return;
    const previous = state;
    reading?.controller.abort();
    if (closed || state !== previous) return;
    pages = [];
    const parsed = platformErrorSchema.safeParse(failure);
    const error = parsed.success ? parsed.data : platformError("retry_later");
    publish({
      status: ["denied", "unauthenticated", "membership_required"].includes(
        error.code,
      )
        ? "denied"
        : "error",
      inbox: null,
      error,
    });
  }
  function dispose() {
    if (closed) return;
    closed = true;
    reading?.controller.abort();
    pages = [];
    parent.removeEventListener("abort", dispose);
    publish({ status: "closed", inbox: null, error: null });
    for (const listener of listeners)
      events.removeEventListener("change", listener);
    listeners.clear();
  }
  parent.addEventListener("abort", dispose, { once: true });
  if (parent.aborted) dispose();
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      if (closed) return () => {};
      listeners.add(listener);
      events.addEventListener("change", listener);
      return () => {
        listeners.delete(listener);
        events.removeEventListener("change", listener);
      };
    },
    refresh,
    loadMore,
    close,
    invalidate,
    dispose,
  };
}
export type NotificationInboxSession = ReturnType<
  typeof createNotificationInboxSession
>;

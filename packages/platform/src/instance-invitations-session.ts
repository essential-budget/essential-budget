import {
  assembleInstanceInvitationsPages,
  countSchema,
  instanceInvitationsPageSchema,
  sessionContextSchema,
  type InstanceInvitationsPage,
  type InstanceInvitationsRequest,
  type InstanceInvitationsSnapshot,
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
  invitations: InstanceInvitationsSnapshot | null;
  error: PlatformError | null;
}>;
type Reading = {
  kind: "refresh" | "more";
  controller: AbortController;
  promise: Promise<InstanceInvitationsSnapshot>;
};

/** One private administrator lifecycle view per instance and person; authority stays in SQL. */
export function createInstanceInvitationsSession(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  data: Pick<DataAdapter, "readInstanceInvitations">;
  readBatches?: ReadBatches;
}) {
  const context = Object.freeze(sessionContextSchema.parse(input.context));
  if (context.mode !== "hosted") throw platformError("capability_unavailable");
  const parent = input.lifetime;
  const read = input.data.readInstanceInvitations.bind(input.data);
  const schedule = input.readBatches?.run.bind(input.readBatches);
  const events = new EventTarget();
  const listeners = new Set<() => void>();
  let state: State = Object.freeze({
    status: "idle",
    invitations: null,
    error: null,
  });
  let pages: InstanceInvitationsPage[] = [];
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
    previous: InstanceInvitationsSnapshot | null,
  ) {
    const prior = reading;
    const base = kind === "refresh" ? [] : pages;
    const request: InstanceInvitationsRequest = Object.freeze({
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
      const page = instanceInvitationsPageSchema.parse(raw);
      const nextPages = [...base, page];
      const invitations = assembleInstanceInvitationsPages(
        nextPages,
        context.userId,
        context.instanceId,
      );
      if (invitations.scopeRevision < minimumRevision)
        throw platformError("retry_later");
      minimumRevision = invitations.scopeRevision;
      pages = nextPages;
      publish({ status: "ready", invitations, error: null });
      if (!current(operation)) throw platformError("cancelled");
      if (invitations.scopeRevision < minimumRevision)
        throw platformError("retry_later");
      return invitations;
    }
    const promise: Promise<InstanceInvitationsSnapshot> = Promise.resolve()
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
          invitations: null,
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
      publish({ status: "loading", invitations: previous, error: null });
    return promise;
  }
  function refresh(revision = 0): Promise<InstanceInvitationsSnapshot> {
    if (closed) return Promise.reject(platformError("cancelled"));
    const parsed = countSchema.safeParse(revision);
    if (!parsed.success) return Promise.reject(platformError("invalid_input"));
    minimumRevision = Math.max(minimumRevision, parsed.data);
    const active = reading;
    if (active?.kind === "refresh" && !active.controller.signal.aborted) {
      if (
        state.invitations &&
        state.invitations.scopeRevision < minimumRevision
      )
        publish({ status: "loading", invitations: null, error: null });
      return active.promise;
    }
    return begin("refresh", null);
  }
  function loadMore(): Promise<InstanceInvitationsSnapshot> {
    if (closed) return Promise.reject(platformError("cancelled"));
    if (reading && !reading.controller.signal.aborted) return reading.promise;
    if (!state.invitations)
      return Promise.reject(platformError("invalid_input"));
    if (state.invitations.nextAfter === null)
      return Promise.resolve(state.invitations);
    return begin("more", state.invitations);
  }
  function close() {
    if (closed) return;
    const previous = state;
    reading?.controller.abort();
    if (closed || state !== previous) return;
    pages = [];
    publish({ status: "idle", invitations: null, error: null });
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
      invitations: null,
      error,
    });
  }
  function dispose() {
    if (closed) return;
    closed = true;
    reading?.controller.abort();
    pages = [];
    parent.removeEventListener("abort", dispose);
    publish({ status: "closed", invitations: null, error: null });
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
export type InstanceInvitationsSession = ReturnType<
  typeof createInstanceInvitationsSession
>;

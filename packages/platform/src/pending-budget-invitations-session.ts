import {
  pendingBudgetInvitationsRequestSchema,
  pendingBudgetInvitationsSnapshot,
  matchesPendingBudgetInvitationsRequest,
  countSchema,
  sessionContextSchema,
  type PendingBudgetInvitationsResult,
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
  inbox: Readonly<PendingBudgetInvitationsResult> | null;
  error: PlatformError | null;
}>;
type Reading = {
  controller: AbortController;
  promise: Promise<Readonly<PendingBudgetInvitationsResult>>;
};

/** One recipient invitation inbox lifetime per instance and person. */
export function createPendingBudgetInvitationsSession(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  data: Pick<DataAdapter, "readPendingBudgetInvitations">;
  readBatches?: ReadBatches;
}) {
  const context = Object.freeze(sessionContextSchema.parse(input.context));
  if (context.mode !== "hosted") throw platformError("capability_unavailable");
  const request = Object.freeze(
    pendingBudgetInvitationsRequestSchema.parse({}),
  );
  const events = new EventTarget(),
    listeners = new Set<() => void>();
  let state: State = Object.freeze({
    status: "idle",
    inbox: null,
    error: null,
  });
  let reading: Reading | undefined;
  let closed = false;
  let minimumRevision = 0;
  function publish(next: State) {
    state = Object.freeze(next);
    events.dispatchEvent(new Event("change"));
  }
  const current = (operation: Reading) =>
    !closed && reading === operation && !operation.controller.signal.aborted;
  async function load(
    operation: Reading,
  ): Promise<Readonly<PendingBudgetInvitationsResult>> {
    if (!current(operation)) throw platformError("cancelled");
    const result = await interruptible(
      input.data.readPendingBudgetInvitations(context, request, {
        signal: operation.controller.signal,
      }),
      operation.controller.signal,
    );
    if (!current(operation)) throw platformError("cancelled");
    if (
      !matchesPendingBudgetInvitationsRequest(request, result, context.userId)
    )
      throw platformError("retry_later");
    const inbox = pendingBudgetInvitationsSnapshot(result);
    if (inbox.scopeRevision < minimumRevision)
      throw platformError("retry_later");
    minimumRevision = inbox.scopeRevision;
    publish({ status: "ready", inbox, error: null });
    if (!current(operation)) throw platformError("cancelled");
    if (inbox.scopeRevision < minimumRevision)
      throw platformError("retry_later");
    return inbox;
  }

  function refresh(
    revision = 0,
  ): Promise<Readonly<PendingBudgetInvitationsResult>> {
    if (closed) return Promise.reject(platformError("cancelled"));
    const parsed = countSchema.safeParse(revision);
    if (!parsed.success) return Promise.reject(platformError("invalid_input"));
    minimumRevision = Math.max(minimumRevision, parsed.data);
    const active = reading;
    if (active && !active.controller.signal.aborted) {
      // A publication subscriber may learn a newer revision before this read settles.
      if (state.inbox && state.inbox.scopeRevision < minimumRevision)
        publish({ status: "loading", inbox: null, error: null });
      return active.promise;
    }
    const previous = reading;
    const promise: Promise<Readonly<PendingBudgetInvitationsResult>> =
      Promise.resolve()
        .then(async () => {
          if (previous) await previous.promise.catch(() => {});
          if (!current(operation)) throw platformError("cancelled");
          return input.readBatches
            ? input.readBatches.run(
                () => load(operation),
                operation.controller.signal,
              )
            : load(operation);
        })
        .catch((failure: unknown) => {
          if (!current(operation)) throw platformError("cancelled");
          const parsed = platformErrorSchema.safeParse(failure);
          const error = parsed.success
            ? parsed.data
            : platformError("retry_later");
          publish({
            status: [
              "denied",
              "unauthenticated",
              "membership_required",
            ].includes(error.code)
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
    const operation: Reading = { controller: new AbortController(), promise };
    reading = operation;
    publish({ status: "loading", inbox: null, error: null });
    return promise;
  }
  function close() {
    if (closed) return;
    reading?.controller.abort();
    publish({ status: "idle", inbox: null, error: null });
  }
  function invalidate(failure: unknown) {
    if (closed) return;
    reading?.controller.abort();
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
    input.lifetime.removeEventListener("abort", dispose);
    publish({ status: "closed", inbox: null, error: null });
    for (const listener of listeners)
      events.removeEventListener("change", listener);
    listeners.clear();
  }
  input.lifetime.addEventListener("abort", dispose, { once: true });
  if (input.lifetime.aborted) dispose();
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
    close,
    invalidate,
    dispose,
  };
}
export type PendingBudgetInvitationsSession = ReturnType<
  typeof createPendingBudgetInvitationsSession
>;

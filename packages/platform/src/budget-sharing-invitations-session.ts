import {
  budgetSharingInvitationsRequestSchema,
  budgetSharingInvitationsSnapshot,
  matchesBudgetSharingInvitationsRequest,
  countSchema,
  sessionContextSchema,
  type BudgetSharingInvitationsResult,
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
  sharing: Readonly<BudgetSharingInvitationsResult> | null;
  error: PlatformError | null;
}>;
type Reading = {
  controller: AbortController;
  promise: Promise<Readonly<BudgetSharingInvitationsResult>>;
};

/** One pending sharing-list lifetime per instance, person and budget. */
export function createBudgetSharingInvitationsSession(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  data: Pick<DataAdapter, "readBudgetSharingInvitations">;
  request: unknown;
  readBatches?: ReadBatches;
}) {
  const context = Object.freeze(sessionContextSchema.parse(input.context));
  if (context.mode !== "hosted") throw platformError("capability_unavailable");
  const request = Object.freeze(
    budgetSharingInvitationsRequestSchema.parse(input.request),
  );
  const events = new EventTarget(),
    listeners = new Set<() => void>();
  let state: State = Object.freeze({
    status: "idle",
    sharing: null,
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
  ): Promise<Readonly<BudgetSharingInvitationsResult>> {
    if (!current(operation)) throw platformError("cancelled");
    const result = await interruptible(
      input.data.readBudgetSharingInvitations(context, request, {
        signal: operation.controller.signal,
      }),
      operation.controller.signal,
    );
    if (!current(operation)) throw platformError("cancelled");
    if (
      !matchesBudgetSharingInvitationsRequest(request, result, context.userId)
    )
      throw platformError("retry_later");
    const sharing = budgetSharingInvitationsSnapshot(result);
    if (sharing.scopeRevision < minimumRevision)
      throw platformError("retry_later");
    minimumRevision = sharing.scopeRevision;
    publish({ status: "ready", sharing, error: null });
    if (!current(operation)) throw platformError("cancelled");
    if (sharing.scopeRevision < minimumRevision)
      throw platformError("retry_later");
    return sharing;
  }

  function refresh(
    revision = 0,
  ): Promise<Readonly<BudgetSharingInvitationsResult>> {
    if (closed) return Promise.reject(platformError("cancelled"));
    const parsed = countSchema.safeParse(revision);
    if (!parsed.success) return Promise.reject(platformError("invalid_input"));
    minimumRevision = Math.max(minimumRevision, parsed.data);
    const active = reading;
    if (active && !active.controller.signal.aborted) {
      // A publication subscriber may learn a newer revision before this read settles.
      if (state.sharing && state.sharing.scopeRevision < minimumRevision)
        publish({ status: "loading", sharing: null, error: null });
      return active.promise;
    }
    const previous = reading;
    const promise: Promise<Readonly<BudgetSharingInvitationsResult>> =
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
            sharing: null,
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
    publish({ status: "loading", sharing: null, error: null });
    return promise;
  }
  function close() {
    if (closed) return;
    reading?.controller.abort();
    publish({ status: "idle", sharing: null, error: null });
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
      sharing: null,
      error,
    });
  }
  function dispose() {
    if (closed) return;
    closed = true;
    reading?.controller.abort();
    input.lifetime.removeEventListener("abort", dispose);
    publish({ status: "closed", sharing: null, error: null });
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
export type BudgetSharingInvitationsSession = ReturnType<
  typeof createBudgetSharingInvitationsSession
>;

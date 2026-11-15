import {
  countSchema,
  instanceInvitationCommandSchema,
  instanceInvitationIntentSummary,
  instanceInvitationIssueStatus,
  instanceInvitationReceiptSchema,
  instanceInvitationRevokeCommandSchema,
  instanceInvitationTokenMaterialSchema,
  matchesInstanceInvitationReceipt,
  sameInstanceInvitationCommand,
  sessionContextSchema,
  uuidSchema,
  type InstanceInvitationCommand,
  type InstanceInvitationReceipt,
  type InstanceInvitationTokenMaterial,
  type SessionContext,
} from "@essential-budget/core";
import {
  platformError,
  platformErrorSchema,
  type PlatformError,
} from "@essential-budget/core/errors";
import type { DataAdapter } from "./data-adapter.js";
import type { InstanceInvitationJournal } from "./instance-invitation-journal.js";
import { instanceInvitationTokenDigest } from "./instance-invitation-digest.js";
import { createInstanceInvitationsSession } from "./instance-invitations-session.js";
import { createMutationPipeline } from "./mutation-pipeline.js";
import type { ReadBatches } from "./read-batches.js";

type Pending = {
  command: Readonly<InstanceInvitationCommand>;
  status: "prepared" | "saving" | "uncertain";
  error: PlatformError | null;
  promise?: Promise<InstanceInvitationReceipt>;
};
type Outcome = {
  command: Readonly<InstanceInvitationCommand>;
  receipt: Readonly<InstanceInvitationReceipt> | null;
  error: PlatformError | null;
};
type Writing = { requestId: string; controller: AbortController };

/** Own exact original commands and transient link material for one authenticated lifetime. */
export function createInstanceInvitationSession(input: {
  context: SessionContext;
  lifetime: AbortSignal;
  data: Pick<
    DataAdapter,
    "readInstanceInvitations" | "mutateInstanceInvitation"
  >;
  journal: InstanceInvitationJournal;
  tokens: { generate(signal: AbortSignal): unknown };
  readBatches?: ReadBatches;
}) {
  const context = Object.freeze(sessionContextSchema.parse(input.context));
  if (context.mode !== "hosted") throw platformError("capability_unavailable");
  const parent = input.lifetime;
  const mutate = input.data.mutateInstanceInvitation.bind(input.data);
  const readJournal = input.journal.read.bind(input.journal);
  const putJournal = input.journal.put.bind(input.journal);
  const removeJournal = input.journal.remove.bind(input.journal);
  const generate = input.tokens.generate.bind(input.tokens);
  const lifetime = new AbortController();
  const pipeline = createMutationPipeline(lifetime.signal);
  const reader = createInstanceInvitationsSession({
    context,
    lifetime: lifetime.signal,
    data: input.data,
    ...(input.readBatches ? { readBatches: input.readBatches } : {}),
  });
  const pending = new Map<string, Pending>();
  const outcomes = new Map<string, Outcome>();
  const material = new Map<string, Readonly<InstanceInvitationTokenMaterial>>();
  const cleanup = new Set<string>();
  const events = new EventTarget(),
    listeners = new Set<() => void>();
  let closed = false,
    recovering = false,
    preparing = false,
    recoveryError = false;
  let writing: Writing | undefined;
  let epoch = Symbol();
  let minimumRevision = 0;
  let error: PlatformError | null = null;

  function snapshot() {
    const current = reader.getSnapshot();
    return Object.freeze({
      status: closed ? ("closed" as const) : current.status,
      invitations: closed ? null : current.invitations,
      readError: current.error,
      pending: Object.freeze(
        [...pending.values()].map((entry) =>
          Object.freeze({
            ...instanceInvitationIntentSummary(entry.command),
            status: entry.status,
            error: entry.error,
          }),
        ),
      ),
      outcomes: Object.freeze(
        [...outcomes.values()].map((entry) =>
          Object.freeze({
            ...instanceInvitationIntentSummary(entry.command),
            receipt: entry.receipt,
            error: entry.error,
            hasToken: material.has(entry.command.requestId),
          }),
        ),
      ),
      busy: preparing || writing !== undefined,
      recoveryError,
      error,
    });
  }
  let state = snapshot();
  function publish() {
    state = snapshot();
    events.dispatchEvent(new Event("change"));
  }
  function active() {
    if (closed) throw platformError("cancelled");
  }
  function requireEpoch(captured: symbol) {
    active();
    if (epoch !== captured) throw platformError("cancelled");
  }
  function idle() {
    active();
    if (recovering || preparing || writing) throw platformError("retry_later");
  }
  function recover() {
    idle();
    recovering = true;
    const captured = epoch;
    const before = {
      pending: pending.size,
      cleanup: cleanup.size,
      error: recoveryError,
    };
    try {
      const commands = new Map<string, Readonly<InstanceInvitationCommand>>();
      for (const raw of readJournal()) {
        requireEpoch(captured);
        const parsed = instanceInvitationCommandSchema.safeParse(raw);
        if (!parsed.success) throw platformError("invalid_input");
        const command = Object.freeze(parsed.data);
        const existing =
          commands.get(command.requestId) ??
          pending.get(command.requestId)?.command ??
          outcomes.get(command.requestId)?.command;
        if (existing && !sameInstanceInvitationCommand(existing, command))
          throw platformError("invalid_input");
        commands.set(command.requestId, command);
      }
      requireEpoch(captured);
      for (const requestId of cleanup) {
        removeJournal(requestId);
        requireEpoch(captured);
        cleanup.delete(requestId);
        commands.delete(requestId);
      }
      for (const [requestId, command] of commands) {
        if (outcomes.has(requestId)) {
          removeJournal(requestId);
          requireEpoch(captured);
        } else if (!pending.has(requestId))
          pending.set(requestId, { command, status: "uncertain", error: null });
      }
      recoveryError = false;
    } catch {
      if (!closed && epoch === captured) recoveryError = true;
    } finally {
      recovering = false;
      if (
        !closed &&
        (before.pending !== pending.size ||
          before.cleanup !== cleanup.size ||
          before.error !== recoveryError)
      )
        publish();
    }
  }
  function prepareAction() {
    idle();
    const captured = epoch;
    recover();
    requireEpoch(captured);
    idle();
    if (recoveryError) throw platformError("retry_later");
    return captured;
  }
  function authorized() {
    const current = reader.getSnapshot();
    if (current.status === "denied") throw platformError("denied");
    if (
      current.status !== "ready" ||
      !current.invitations ||
      current.invitations.scopeRevision < minimumRevision
    )
      throw platformError("retry_later");
    return current.invitations;
  }
  function retire(command: Readonly<InstanceInvitationCommand>) {
    pending.delete(command.requestId);
    cleanup.add(command.requestId);
    try {
      removeJournal(command.requestId);
      cleanup.delete(command.requestId);
    } catch {
      if (!closed) recoveryError = true;
    }
  }
  function persist(entry: Pending, captured: symbol) {
    preparing = true;
    let failure: PlatformError | undefined;
    try {
      putJournal(entry.command);
      requireEpoch(captured);
    } catch {
      if (closed || epoch !== captured) failure = platformError("cancelled");
      else {
        recoveryError = true;
        failure = platformError("retry_later");
      }
    } finally {
      preparing = false;
    }
    if (failure) {
      if (!closed) publish();
      throw failure;
    }
  }
  function prior(
    requestId: string,
    command?: Readonly<InstanceInvitationCommand>,
  ) {
    const known = pending.get(requestId) ?? outcomes.get(requestId);
    if (!known) return undefined;
    if (command && !sameInstanceInvitationCommand(known.command, command))
      throw platformError("invalid_input");
    if ("receipt" in known)
      return known.receipt
        ? Promise.resolve(known.receipt)
        : Promise.reject(known.error!);
    return (
      known.promise ??
      Promise.reject(platformError("transport_outcome_unknown", requestId))
    );
  }
  function dispatch(entry: Pending): Promise<InstanceInvitationReceipt> {
    active();
    const command = entry.command,
      wasUncertain = entry.status === "uncertain";
    const captured = epoch;
    const operation: Writing = {
      requestId: command.requestId,
      controller: new AbortController(),
    };
    writing = operation;
    entry.status = "saving";
    entry.error = null;
    const current = () =>
      !closed &&
      epoch === captured &&
      writing === operation &&
      !operation.controller.signal.aborted;
    const promise = Promise.resolve()
      .then(() => {
        if (!current()) throw platformError("cancelled");
        return pipeline.executeMutation<InstanceInvitationReceipt>(
          "instance-invitation",
          command.requestId,
          {
            operation: command.command,
            signal: operation.controller.signal,
            optimisticUpdate: () => {},
            rollback: () => {},
            apiCall: ({ signal }) => mutate(context, command, { signal }),
          },
        );
      })
      .then(async (raw) => {
        if (!current())
          throw platformError("transport_outcome_unknown", command.requestId);
        if (
          !matchesInstanceInvitationReceipt(
            command,
            raw,
            context.userId,
            context.instanceId,
          )
        )
          throw platformError("transport_outcome_unknown", command.requestId);
        const receipt = Object.freeze(
          instanceInvitationReceiptSchema.parse(raw),
        );
        outcomes.set(command.requestId, { command, receipt, error: null });
        minimumRevision = Math.max(minimumRevision, receipt.scopeRevision);
        retire(command);
        if (!current()) throw platformError("cancelled");
        error = null;
        publish();
        if (!current()) throw platformError("cancelled");
        await reader.refresh(minimumRevision).catch(() => {});
        if (!current()) throw platformError("cancelled");
        return receipt;
      })
      .catch((failure: unknown) => {
        const parsed = platformErrorSchema.safeParse(failure);
        const safe = Object.freeze(
          platformError(
            parsed.success ? parsed.data.code : "transport_outcome_unknown",
            command.requestId,
          ),
        );
        const outcome = wasUncertain
          ? Object.freeze(
              platformError("transport_outcome_unknown", command.requestId),
            )
          : safe;
        if (closed) throw outcome;
        // A known receipt stays historical even when reconciliation or its observer retires the view.
        if (outcomes.get(command.requestId)?.receipt) throw safe;
        if (
          !current() ||
          wasUncertain ||
          safe.code === "transport_outcome_unknown"
        ) {
          entry.status = "uncertain";
          entry.error = safe;
          if (current())
            error = Object.freeze(
              platformError("transport_outcome_unknown", command.requestId),
            );
        } else {
          material.delete(command.requestId);
          outcomes.set(command.requestId, {
            command,
            receipt: null,
            error: safe,
          });
          retire(command);
          error = safe;
        }
        if (current()) reader.invalidate(safe);
        if (!closed) publish();
        throw outcome;
      })
      .finally(() => {
        operation.controller.abort();
        if (entry.promise === promise) delete entry.promise;
        if (writing === operation) writing = undefined;
        if (!closed) publish();
      });
    entry.promise = promise;
    reader.close();
    if (!closed) publish();
    return promise;
  }
  const unsubscribeReader = reader.subscribe(() => {
    const current = reader.getSnapshot();
    if (current.status === "denied") material.clear();
    if (!closed) publish();
  });
  function withdraw(failure?: unknown) {
    active();
    epoch = Symbol();
    material.clear();
    writing?.controller.abort();
    if (closed) return;
    if (failure === undefined) reader.close();
    else reader.invalidate(failure);
    if (!closed) publish();
  }
  function dispose() {
    if (closed) return;
    closed = true;
    epoch = Symbol();
    material.clear();
    lifetime.abort();
    writing?.controller.abort();
    unsubscribeReader();
    reader.dispose();
    pending.clear();
    outcomes.clear();
    cleanup.clear();
    preparing = false;
    recoveryError = false;
    writing = undefined;
    error = null;
    parent.removeEventListener("abort", dispose);
    publish();
    for (const listener of listeners)
      events.removeEventListener("change", listener);
    listeners.clear();
  }
  parent.addEventListener("abort", dispose, { once: true });
  if (parent.aborted) dispose();
  else recover();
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
    refresh(revision = 0) {
      try {
        idle();
        const parsed = countSchema.safeParse(revision);
        if (!parsed.success) throw platformError("invalid_input");
        minimumRevision = Math.max(minimumRevision, parsed.data);
        return reader.refresh(minimumRevision);
      } catch (failure) {
        return Promise.reject(failure);
      }
    },
    loadMore() {
      try {
        idle();
        return reader.loadMore();
      } catch (failure) {
        return Promise.reject(failure);
      }
    },
    recover,
    issue(requestInput: unknown): Promise<InstanceInvitationReceipt> {
      try {
        active();
        const parsed = uuidSchema.safeParse(requestInput);
        if (!parsed.success) throw platformError("invalid_input");
        const existing = pending.get(parsed.data) ?? outcomes.get(parsed.data);
        if (existing?.command.command === "instance-invitation.revoke")
          throw platformError("invalid_input");
        const previous = prior(parsed.data);
        if (previous) return previous;
        const captured = prepareAction();
        const recovered = pending.get(parsed.data) ?? outcomes.get(parsed.data);
        if (recovered?.command.command === "instance-invitation.revoke")
          throw platformError("invalid_input");
        const recoveredResult = prior(parsed.data);
        if (recoveredResult) return recoveredResult;
        authorized();
        // Reserve before calling the generator, which may synchronously call other ports.
        preparing = true;
        let generated: Readonly<InstanceInvitationTokenMaterial>;
        try {
          const value = instanceInvitationTokenMaterialSchema.safeParse(
            generate(lifetime.signal),
          );
          requireEpoch(captured);
          if (
            !value.success ||
            instanceInvitationTokenDigest(value.data.token) !==
              value.data.tokenDigest
          )
            throw platformError("capability_unavailable");
          generated = Object.freeze(value.data);
        } catch {
          throw platformError(
            closed || epoch !== captured
              ? "cancelled"
              : "capability_unavailable",
          );
        } finally {
          preparing = false;
          if (!closed && epoch !== captured) publish();
        }
        requireEpoch(captured);
        const command = Object.freeze(
          instanceInvitationCommandSchema.parse({
            command: "instance-invitation.issue",
            requestId: parsed.data,
            tokenDigest: generated.tokenDigest,
          }),
        );
        const entry: Pending = { command, status: "prepared", error: null };
        pending.set(command.requestId, entry);
        material.set(command.requestId, generated);
        persist(entry, captured);
        requireEpoch(captured);
        return dispatch(entry);
      } catch (failure) {
        return Promise.reject(failure);
      }
    },
    revoke(commandInput: unknown): Promise<InstanceInvitationReceipt> {
      try {
        active();
        const parsed =
          instanceInvitationRevokeCommandSchema.safeParse(commandInput);
        if (!parsed.success) throw platformError("invalid_input");
        const command = Object.freeze(parsed.data);
        const previous = prior(command.requestId, command);
        if (previous) return previous;
        const captured = prepareAction();
        const recoveredResult = prior(command.requestId, command);
        if (recoveredResult) return recoveredResult;
        const current = authorized();
        const row = current.items.find(
          (value) => value.id === command.invitationId,
        );
        if (
          !row ||
          row.acceptedAt !== null ||
          row.revokedAt !== null ||
          row.declinedAt !== null
        )
          throw platformError("denied");
        if (row.version !== command.expectedVersion)
          throw platformError("version_conflict");
        if (
          [...pending.values()].some(
            (value) =>
              value.command.command === "instance-invitation.revoke" &&
              value.command.invitationId === command.invitationId,
          )
        )
          throw platformError("retry_later");
        const entry: Pending = { command, status: "prepared", error: null };
        pending.set(command.requestId, entry);
        persist(entry, captured);
        requireEpoch(captured);
        return dispatch(entry);
      } catch (failure) {
        return Promise.reject(failure);
      }
    },
    retry(requestInput: unknown): Promise<InstanceInvitationReceipt> {
      try {
        active();
        const parsed = uuidSchema.safeParse(requestInput);
        if (!parsed.success) throw platformError("invalid_input");
        const activeEntry = pending.get(parsed.data);
        if (activeEntry?.promise) return activeEntry.promise;
        const known = outcomes.get(parsed.data);
        if (known) return prior(parsed.data)!;
        const captured = prepareAction();
        const entry = pending.get(parsed.data);
        if (!entry) throw platformError("invalid_input");
        persist(entry, captured);
        requireEpoch(captured);
        return dispatch(entry);
      } catch (failure) {
        return Promise.reject(failure);
      }
    },
    linkMaterial(requestInput: unknown, now: unknown) {
      active();
      const parsed = uuidSchema.safeParse(requestInput);
      if (!parsed.success) throw platformError("invalid_input");
      const receipt = outcomes.get(parsed.data)?.receipt;
      const value = material.get(parsed.data);
      if (!receipt || receipt.command !== "instance-invitation.issue" || !value)
        throw platformError("not_found");
      const current = authorized();
      const status = instanceInvitationIssueStatus({
        receipt,
        row:
          current.items.find((row) => row.id === receipt.invitationId) ?? null,
        complete: current.nextAfter === null,
        now,
      });
      if (status !== "pending") throw platformError("denied");
      return Object.freeze({
        invitationId: receipt.invitationId,
        token: value.token,
      });
    },
    close: () => withdraw(),
    invalidate: (failure: unknown) => withdraw(failure),
    dispose,
  };
}
export type InstanceInvitationSession = ReturnType<
  typeof createInstanceInvitationSession
>;
